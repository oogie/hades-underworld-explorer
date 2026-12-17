(function initTomoPipelineJobContract(root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(
      require("./defaults.js"),
      require("./normalizer.js"),
      require("./presentation.js"),
      require("../tomo_virtual_paths.js"),
    );

    return;
  }
  root.TomoPipelineJobContract = factory(
    root.TomoPipelineJobDefaults,
    root.TomoPipelineJobNormalizer,
    root.TomoPipelinePresentation,
    root.TomoVirtualPaths,
  );
}
  (typeof self !== "undefined" ? self : this, function createContract(Defaults, Normalizer, Presentation, VirtualPaths) {
    "use strict";

    // this facade is the authoritative v2 normalize/resolve/validate boundary.
    if (!Defaults)
      throw new Error("TomoPipelineJobDefaults is required");
    if (!Normalizer)
      throw new Error("TomoPipelineJobNormalizer is required");
    if (!Presentation)
      throw new Error("TomoPipelinePresentation is required");
    if (!VirtualPaths)
      throw new Error("TomoVirtualPaths is required");

    const { CONTRACT_VERSION, DEFAULT_JOB, DEFAULT_RUNTIME_CONFIG, MAP_PROJECTION_CODES, SUPPORTED_PRODUCT_TYPES } = Defaults;
    const { normalizeJob } = Normalizer;
    const { panelSpacing, presentationInitFile } = Presentation;

    function fmt(value, decimals) {
      return Number(value).toFixed(decimals);
    }

    function d3intCoordinateLine(slice) {
      return `${fmt(slice.x1, 2).padStart(8)} ${fmt(slice.y1, 2).padStart(8)} ` +
        `${fmt(slice.azimuth, 2).padStart(8)} ${fmt(slice.distance, 2).padStart(8)}    ` +
        "2:(x1,y1)(az,dis)conv. geo-coord.";
    }

    function assertPositive(value, label) {
      if (!Number.isFinite(value) || value <= 0) {
        throw new Error(`${label} must be positive`);
      }
    }

    function assertFinite(value, label) {
      if (!Number.isFinite(value)) {
        throw new Error(`${label} must be finite`);
      }
    }

    function validateRuntimeConfig(config) {
      // P reads these names directly; allowing redirects would weaken the MEMFS sandbox.
      for (const [key, expected] of Object.entries(DEFAULT_RUNTIME_CONFIG)) {
        if (config[key] !== expected) {
          throw new Error(`runtimeConfig.${key} is fixed by the browser runtime`);
        }
      }

      const extra = Object.keys(config).find((key) => !(key in DEFAULT_RUNTIME_CONFIG));

      if (extra)
        throw new Error(`runtimeConfig.${extra} is not supported`);
    }

    function firstModelDepth(d3intHeader) {
      if (!Array.isArray(d3intHeader) || d3intHeader.length !== 2) {
        throw new Error("model.d3intHeader must contain two lines");
      }

      const values = String(d3intHeader[1]).trim().split(/\s+/).map(Number);
      const first = values[0];

      if (!Number.isFinite(first) || first < 0)
        throw new Error("model.d3intHeader has no valid first depth");

      return first;
    }

    function resolveModelDependentJob(job, d3intHeader) {
      if (!job || job.mode !== "slice" || !job.depth || job.depth.mode !== "modelTopTo")
        return job;

      const minKm = firstModelDepth(d3intHeader || job.model.d3intHeader);
      const maxKm = job.depth.maxKm;

      if (!Number.isFinite(maxKm) || maxKm <= minKm) {
        throw new Error("slice model-top maximum depth must be greater than the model first depth");
      }
      return {
        ...job,
        slice: { ...job.slice, zMin: minKm, zMax: maxKm },
        resolvedDepth: { mode: "range", source: "modelTop", minKm, maxKm },
      };
    }

    const AUTO_COLOR_LIMITS = [[0, 3.5], [30, 3.5], [50, 3], [100, 2.5], [200, 2], [300, 1.5], [400, 1.5], [660, 1.5], [800, 1], [900, 0.9], [1200, 0.8], [2000, 0.5], [2700, 0.5], [2891, 0.7], [2892, 0.5], [6371, 0.5]];

    function resolveAutomaticColorScale(job) {
      if (job.plot.colorScale.mode === "explicit")
        return job;

      if (job.mode !== "layer")
        throw new Error("automatic color scales are currently supported for layer jobs only");

      let flavor = job.plot.colorScale.mode;
      if (flavor === "auto")
        flavor = job.product.wave === "S" ? "autoS" : job.product.wave === "P" ? "autoP" : null;

      if (!flavor)
        throw new Error("plot.colorScale auto mode requires product.wave P or S");

      const depth = job.layer.depth;

      if (depth < AUTO_COLOR_LIMITS[0][0] || depth > AUTO_COLOR_LIMITS[AUTO_COLOR_LIMITS.length - 1][0])
        throw new Error("layer depth is outside automatic color-scale bounds");

      let base = AUTO_COLOR_LIMITS[AUTO_COLOR_LIMITS.length - 1][1];

      for (let index = 1; index < AUTO_COLOR_LIMITS.length; index += 1) {
        const [leftDepth, left] = AUTO_COLOR_LIMITS[index - 1];
        const [rightDepth, right] = AUTO_COLOR_LIMITS[index];

        if (depth >= leftDepth && depth <= rightDepth) {
          base = left + (depth - leftDepth) * (right - left) / (rightDepth - leftDepth);
          break;
        }
      }

      const limit = flavor === "autoS" ? base * 2 : base;

      return {
        ...job, plot: {
          ...job.plot, contourMin: -limit, contourMax: limit,
          colorScale: { ...job.plot.colorScale, resolvedMode: flavor, min: -limit, max: limit }
        }
      };
    }

    function layerFootprint(layer) {
      const radians = Math.PI / 180;
      const degrees = 180 / Math.PI;
      const longitude = layer.xazp * radians;
      const latitude = layer.yazp * radians;
      const azimuth = layer.azp * radians;
      const east = [-Math.sin(longitude), Math.cos(longitude), 0];
      const north = [-Math.sin(latitude) * Math.cos(longitude), -Math.sin(latitude) * Math.sin(longitude), Math.cos(latitude)];
      const ex = [Math.cos(latitude) * Math.cos(longitude), Math.cos(latitude) * Math.sin(longitude), Math.sin(latitude)];
      const ey = [0, 1, 2].map((index) => Math.sin(azimuth) * east[index] + Math.cos(azimuth) * north[index]);

      const ez = [
        ex[1] * ey[2] - ex[2] * ey[1],
        ex[2] * ey[0] - ex[0] * ey[2],
        ex[0] * ey[1] - ex[1] * ey[0],
      ];

      const point = (x, y) => {
        const localX = x * radians;
        const localY = y * radians;
        const vector = [0, 1, 2].map((index) =>
          Math.cos(localY) * Math.cos(localX) * ex[index] +
          Math.cos(localY) * Math.sin(localX) * ey[index] + Math.sin(localY) * ez[index]);

        return {
          x: Math.atan2(vector[1], vector[0]) * degrees,
          y: Math.asin(Math.max(-1, Math.min(1, vector[2]))) * degrees,
        };
      };

      const points = [];
      const steps = 16;

      for (let index = 0; index <= steps; index += 1) {
        const fraction = index / steps;
        const x = layer.x1 + (layer.x2 - layer.x1) * fraction;
        const y = layer.y1 + (layer.y2 - layer.y1) * fraction;

        points.push(point(x, layer.y1), point(x, layer.y2), point(layer.x1, y), point(layer.x2, y));
      }
      return points;
    }

    function validateJob(job, options) {
      const opts = options || {};

      if (!job || typeof job !== "object") {
        throw new Error("job must be an object");
      }

      if (!job.model || typeof job.model !== "object") {
        throw new Error("model is required");
      }

      if (job.contractVersion !== undefined && job.contractVersion !== CONTRACT_VERSION) {
        throw new Error(`unsupported contractVersion: ${job.contractVersion}`);
      }

      if (!job.product || typeof job.product !== "object" || Array.isArray(job.product)) {
        throw new Error("product is required");
      }

      if (!SUPPORTED_PRODUCT_TYPES.includes(job.product.type)) {
        throw new Error(`unsupported product.type: ${job.product.type}`);
      }

      if (job.product.wave !== null && !["P", "S"].includes(job.product.wave)) {
        throw new Error("product.wave must be P, S, or null");
      }

      if (job.product.type === "temperature" && !["P", "S"].includes(job.product.wave)) {
        throw new Error("temperature product.wave must be P or S");
      }

      if (job.product.diagnostic !== null) {
        throw new Error("diagnostic products are not implemented yet");
      }

      if (!["slice", "layer"].includes(job.mode)) {
        throw new Error(`unsupported mode: ${job.mode}`);
      }

      if (job.mode === "slice" && (!job.topography || typeof job.topography !== "object")) {
        throw new Error("topography is required");
      }

      if (typeof job.model.id !== "string" || job.model.id.length === 0) {
        throw new Error("model.id is required");
      }

      if (opts.requireUrls !== false) {
        if (typeof job.model.url !== "string" || job.model.url.length === 0) {
          throw new Error("model.url is required");
        }

        if (
          job.mode === "slice"
          &&
          (typeof job.topography.url !== "string" || job.topography.url.length === 0)
        ) {
          throw new Error("topography.url is required");
        }
      }

      if (!["data", "Ptemp", "Stemp", "votemap"].includes(job.model.dataType)) {
        throw new Error(`unsupported model.dataType: ${job.model.dataType}`);
      }

      if (job.model.dataType !== (job.product.legacyType || job.product.type)) {
        throw new Error("model.dataType must match product.type");
      }

      if (job.mode === "slice" && !["map", "no_map"].includes(job.model.mapMode)) {
        throw new Error(`unsupported model.mapMode: ${job.model.mapMode}`);
      }

      VirtualPaths.assertUnder(job.model.virtualPath, "/models/", "model.virtualPath");

      if (job.mode === "slice") {
        if (!job.geometry || typeof job.geometry !== "object") {
          throw new Error("geometry is required for slice jobs");
        }

        if (!job.depth || !["range", "modelTopTo"].includes(job.depth.mode)) {
          throw new Error("slice depth.mode must be range or modelTopTo");
        }

        if (job.geometry.type === "greatCircle" || job.geometry.type === "pointToPoint") {
          if (!Array.isArray(job.geometry.start) || job.geometry.start.length !== 2) {
            throw new Error("geometry.start must contain longitude and latitude");
          }

          assertFinite(job.geometry.start[0], "geometry.start[0]");
          assertFinite(job.geometry.start[1], "geometry.start[1]");

          if (job.geometry.type === "greatCircle")
            assertFinite(job.geometry.azimuth, "geometry.azimuth");

          if (job.geometry.type === "pointToPoint") {
            if (!Array.isArray(job.geometry.end) || job.geometry.end.length !== 2) {
              throw new Error("geometry.end must contain longitude and latitude");
            }

            assertFinite(job.geometry.end[0], "geometry.end[0]");
            assertFinite(job.geometry.end[1], "geometry.end[1]");
          }
        } else if (job.geometry.type !== "arc") {
          throw new Error(`unsupported geometry.type: ${job.geometry.type}`);
        }

        VirtualPaths.assertUnder(job.topography.virtualPath, "/models/", "topography.virtualPath");
      }

      VirtualPaths.assertUnder(
        job.model.metadataVirtualPath,
        "/work/Tomo_plot/F.files_Web/f.",
        "model.metadataVirtualPath",
      );

      if (!Array.isArray(job.model.d3intHeader) || job.model.d3intHeader.length !== 2) {
        throw new Error("model.d3intHeader must contain two lines");
      }

      for (const [index, line] of job.model.d3intHeader.entries()) {
        if (typeof line !== "string" || line.length === 0) {
          throw new Error(`model.d3intHeader[${index}] must be a non-empty string`);
        }
      }

      if (job.model.depthRangeKm != null) {
        const range = job.model.depthRangeKm;

        if (!range || typeof range !== "object")
          throw new Error("model.depthRangeKm must be an object or null");

        assertFinite(range.min, "model.depthRangeKm.min");
        assertFinite(range.max, "model.depthRangeKm.max");

        if (range.min < 0 || range.max <= range.min)
          throw new Error("model.depthRangeKm must define a positive depth range");
      }

      if (job.mode === "slice") {
        for (const [key, value] of Object.entries(job.slice || {})) {
          if (job.depth.mode === "modelTopTo" && key === "zMin" && value === null)
            continue;

          assertFinite(value, `slice.${key}`);
        }

        for (const key of ["x1", "y1", "azimuth", "distance", "zMin", "zMax"]) {
          if (job.depth.mode === "modelTopTo" && key === "zMin" && job.slice && job.slice[key] === null)
            continue;

          assertFinite(job.slice && job.slice[key], `slice.${key}`);
        }

        assertPositive(job.slice.distance, "slice.distance");

        if (job.depth.mode === "modelTopTo" && job.slice.zMin === null) {
          // model resolution supplies the actual top depth before a runner is invoked.
        }
        else if (job.slice.zMin < 0) {
          throw new Error("slice.zMin must be >= 0");
        }

        if (job.depth.mode !== "modelTopTo" && job.slice.zMax <= job.slice.zMin) {
          throw new Error("slice.zMax must be greater than slice.zMin");
        }

        if (
          job.model.depthRangeKm != null && job.depth.mode !== "modelTopTo"
          &&
          (job.slice.zMin < job.model.depthRangeKm.min || job.slice.zMax > job.model.depthRangeKm.max)
        ) {
          throw new Error(`slice depth range exceeds model range ${job.model.depthRangeKm.min}..${job.model.depthRangeKm.max} km`);
        }

        assertPositive(job.interpolation && job.interpolation.sectionStep, "interpolation.sectionStep");
        assertPositive(job.interpolation && job.interpolation.bathyDepth, "interpolation.bathyDepth");
        assertPositive(job.interpolation && job.interpolation.bathyStep, "interpolation.bathyStep");

      } else {
        if (!job.depth || job.depth.mode !== "single") {
          throw new Error("layer depth.mode must be single");
        }

        for (const [key, value] of Object.entries(job.layer || {})) {
          assertFinite(value, `layer.${key}`);
        }

        for (const key of ["depth", "xazp", "yazp", "azp", "x1", "y1", "x2", "y2", "interpolation"]) {
          assertFinite(job.layer && job.layer[key], `layer.${key}`);
        }

        if (job.layer.depth < 0) {
          throw new Error("layer.depth must be >= 0");
        }

        if (
          job.model.depthRangeKm != null
          &&
          (job.layer.depth < job.model.depthRangeKm.min || job.layer.depth > job.model.depthRangeKm.max)
        ) {
          throw new Error(`layer depth exceeds model range ${job.model.depthRangeKm.min}..${job.model.depthRangeKm.max} km`);
        }

        if (job.layer.x2 <= job.layer.x1) {
          throw new Error("layer.x2 must be greater than layer.x1");
        }

        if (job.layer.y2 <= job.layer.y1) {
          throw new Error("layer.y2 must be greater than layer.y1");
        }

        if (job.model.layerBounds != null) {
          const bounds = job.model.layerBounds;

          if (!bounds || typeof bounds !== "object") {
            throw new Error("model.layerBounds must be an object or null");
          }

          for (const key of ["x1", "y1", "x2", "y2"]) {
            assertFinite(bounds[key], `model.layerBounds.${key}`);
          }

          if (bounds.x2 <= bounds.x1 || bounds.y2 <= bounds.y1) {
            throw new Error("model.layerBounds must define a positive window");
          }

          const outside = layerFootprint(job.layer).some((point) =>
            point.x < bounds.x1 - 1e-7 || point.x > bounds.x2 + 1e-7 ||
            point.y < bounds.y1 - 1e-7 || point.y > bounds.y2 + 1e-7);

          if (outside) {
            throw new Error("layer bounds exceed model coverage");
          }
        }

        assertPositive(job.layer.interpolation, "layer.interpolation");
      }

      assertFinite(job.plot && job.plot.contourMin, "plot.contourMin");
      assertFinite(job.plot && job.plot.contourMax, "plot.contourMax");

      if (job.plot.contourMax <= job.plot.contourMin) {
        throw new Error("plot.contourMax must be greater than plot.contourMin");
      }

      if (
        job.product.type === "votemap"
        &&
        (
          !Number.isInteger(job.plot.contourMin)
          ||
          !Number.isInteger(job.plot.contourMax)
          ||
          job.plot.contourMin < 1
          ||
          job.plot.contourMax > 14
        )
      ) {
        throw new Error("vote-map contour limits must be discrete integers in the range 1-14");
      }

      if (typeof job.plot.legend !== "boolean") {
        throw new Error("plot.legend must be a boolean");
      }

      if (!job.plot.colorScale || !["explicit", "auto", "autoP", "autoS"].includes(job.plot.colorScale.mode)) {
        throw new Error("plot.colorScale.mode must be explicit, auto, autoP, or autoS");
      }

      if (job.plot.colorScale.mode !== "explicit" && job.mode !== "layer") {
        throw new Error("automatic color scales are currently supported for layer jobs only");
      }

      if (!job.plot.legendOptions || typeof job.plot.legendOptions !== "object") {
        throw new Error("plot.legendOptions is required");
      }

      for (const key of ["length", "height", "separation", "labelSize"]) {
        assertFinite(job.plot.legendOptions[key], `plot.legendOptions.${key}`);
      }

      if (!job.plot.mapGrid || typeof job.plot.mapGrid !== "object") {
        throw new Error("plot.mapGrid is required");
      }

      if (!job.plot.irregularGrid || typeof job.plot.irregularGrid.visible !== "boolean") {
        throw new Error("plot.irregularGrid.visible must be a boolean");
      }

      if (job.plot.irregularGrid.visible) {
        throw new Error("irregular tomography grids require an unpromoted model-specific grid capability");
      }

      if (!["crosses", "lines"].includes(job.plot.mapGrid.style) ||
        !["conventional", "rotated"].includes(job.plot.mapGrid.coordinateSystem)) {
        throw new Error("plot.mapGrid has unsupported style or coordinateSystem");
      }

      if (job.mode === "slice" && !job.plot.map.visible && job.plot.mapGrid.visible) {
        throw new Error("plot.mapGrid cannot be visible when the slice map is hidden");
      }

      // the value ends up in the P initialization file: only the known names pass
      if (typeof job.plot.mapProjection !== "string" || !Object.hasOwn(MAP_PROJECTION_CODES, job.plot.mapProjection)) {
        throw new Error(`plot.mapProjection must be one of ${Object.keys(MAP_PROJECTION_CODES).join(", ")}`);
      }

      if (job.plot.mapProjection !== "equirectangular") {
        if (job.mode !== "layer") {
          throw new Error("plot.mapProjection other than equirectangular is supported for layer jobs only");
        }

        // P draws Hammer and Winkel Tripel for the whole globe only (README_tomo_layer_options, -mappr)
        const layer = job.layer;

        if (layer.x1 !== -180 || layer.y1 !== -90 || layer.x2 !== 180 || layer.y2 !== 90) {
          throw new Error(`plot.mapProjection ${job.plot.mapProjection} requires the global layer window -180 -90 180 90`);
        }
      }

      if (!job.plot.bathymetry || typeof job.plot.bathymetry !== "object") {
        throw new Error("plot.bathymetry is required");
      }

      if (job.plot.bathymetry.maxMeters <= job.plot.bathymetry.minMeters) {
        throw new Error("plot.bathymetry.maxMeters must be greater than plot.bathymetry.minMeters");
      }

      validateRuntimeConfig(job.runtimeConfig || {});
    }

    return {
      CONTRACT_VERSION,
      DEFAULT_JOB,
      MAP_PROJECTION_CODES,
      SUPPORTED_PRODUCT_TYPES,
      d3intCoordinateLine,
      fmt,
      normalizeJob,
      panelSpacing,
      resolveModelDependentJob,
      presentationInitFile,
      resolveAutomaticColorScale,
      validateJob,
      validateRuntimeConfig,
    };
  }));
