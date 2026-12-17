(function initTomoPipelineJobNormalizer(root, factory) {

  if (typeof module === "object" && module.exports) {
    module.exports = factory(
      require("../tomo_slice_geometry.js"),
      require("./defaults.js"),
    );

    return;
  }

  root.TomoPipelineJobNormalizer = factory(root.TomoSliceGeometry, root.TomoPipelineJobDefaults);
}
  (typeof self !== "undefined" ? self : this, function createJobNormalizer(SliceGeometry, Defaults) {
    "use strict";

    // Normalization fills the v2 shape. ValidateJob remains responsible for rejecting it.
    if (!SliceGeometry)
      throw new Error("TomoSliceGeometry is required");
    if (!Defaults)
      throw new Error("TomoPipelineJobDefaults is required");

    const { CONTRACT_VERSION, DEFAULT_JOB, bathymetryWindow } = Defaults;

    function asNumber(value, fallback) {
      if (value === undefined || value === null || value === "")
        return fallback;

      const parsed = Number(value);

      return Number.isFinite(parsed) ? parsed : value;
    }

    function asObject(value) {
      return value && typeof value === "object" && !Array.isArray(value) ? value : {};
    }

    function canonicalProduct(type, wave) {
      // accept the short P/S names at the boundary, then expose one structured product shape.
      if (["P", "S"].includes(type)) {
        if (wave !== undefined && wave !== null && wave !== type) {
          throw new Error(`product.type ${type} conflicts with product.wave ${wave}`);
        }

        return { type: "data", wave: type };
      }

      if (["Ptemp", "Stemp"].includes(type)) {
        const sourceWave = type[0];

        if (wave !== undefined && wave !== null && wave !== sourceWave) {
          throw new Error(`${type} conflicts with product.wave ${wave}`);
        }

        return { type: "temperature", wave: sourceWave, legacyType: type };
      }

      return { type, wave: wave === undefined ? null : wave };
    }

    function boundedNumber(value, fallback, minimum, maximum, label) {
      const number = asNumber(value, fallback);

      if (!Number.isFinite(number) || number < minimum || number > maximum) {
        throw new Error(`${label} must be between ${minimum} and ${maximum}`);
      }

      return number;
    }

    function normalizeProduct(rawProduct, rawModel) {
      const product = asObject(rawProduct);
      const legacyType = rawModel.dataType;
      const selected = canonicalProduct(
        product.type || legacyType || DEFAULT_JOB.product.type,
        product.wave,
      );
      const legacy = legacyType ? canonicalProduct(legacyType) : null;

      if (product.type && legacy &&
        (selected.type !== legacy.type ||
          (legacy.wave !== null && selected.wave !== null && selected.wave !== legacy.wave))) {
        throw new Error("product.type must match model.dataType during compatibility migration");
      }

      return {
        type: selected.type,
        wave: selected.wave === null && legacy ? legacy.wave : selected.wave,
        legacyType: selected.legacyType ||
          (selected.type === "temperature" && selected.wave ? `${selected.wave}temp` : null),
        temperatureScale: product.temperatureScale === undefined ? null : product.temperatureScale,
        diagnostic: product.diagnostic === undefined ? null : product.diagnostic,
      };
    }

    function normalizeSliceGeometry(rawGeometry, rawSlice) {
      const geometry = asObject(rawGeometry);

      if (geometry.type === "arc") {
        return { geometry: { ...geometry }, resolvedGeometry: null };
      }

      return SliceGeometry.resolveGeometry(geometry, {
        start: [
          asNumber(rawSlice.x1, DEFAULT_JOB.slice.x1),
          asNumber(rawSlice.y1, DEFAULT_JOB.slice.y1),
        ],
        azimuth: asNumber(rawSlice.azimuth, DEFAULT_JOB.slice.azimuth),
        distance: asNumber(rawSlice.distance, DEFAULT_JOB.slice.distance),
      });
    }

    function normalizeDepth(rawDepth, mode, rawSlice, rawLayer) {
      const depth = asObject(rawDepth);

      if (mode === "layer") {
        return {
          mode: "single",
          km: asNumber(depth.km, asNumber(rawLayer.depth, DEFAULT_JOB.layer.depth)),
        };
      }

      if (depth.mode === "modelTopTo") {
        return {
          mode: "modelTopTo",
          maxKm: asNumber(depth.maxKm, asNumber(rawSlice.zMax, DEFAULT_JOB.slice.zMax)),
        };
      }

      return {
        mode: "range",
        minKm: asNumber(depth.minKm, asNumber(rawSlice.zMin, DEFAULT_JOB.slice.zMin)),
        maxKm: asNumber(depth.maxKm, asNumber(rawSlice.zMax, DEFAULT_JOB.slice.zMax)),
      };
    }

    function normalizeJob(config) {
      const rawConfig = config || {};
      const rawJob = rawConfig.job || rawConfig;
      const params = rawConfig.params || {};

      const rawModel = rawJob.model || {};
      const rawTopo = rawJob.topography || {};
      const rawSlice = rawJob.slice || {};
      const rawLayer = rawJob.layer || {};
      const rawInterpolation = rawJob.interpolation || {};
      const rawPlot = rawJob.plot || {};

      const product = normalizeProduct(rawJob.product, rawModel);
      const mode = rawJob.mode || rawConfig.mode || DEFAULT_JOB.mode;

      const geometryResult = normalizeSliceGeometry(rawJob.geometry, { ...params, ...rawSlice });
      const geometry = geometryResult.geometry;
      const resolvedGeometry = geometryResult.resolvedGeometry;

      const depth = normalizeDepth(rawJob.depth, mode, rawSlice, rawLayer);
      const sliceDistance = resolvedGeometry ? resolvedGeometry.distance :
        asNumber(rawSlice.distance ?? params.distance, DEFAULT_JOB.slice.distance);
      const bathyWindow = bathymetryWindow(sliceDistance);

      const rawColorScale = asObject(rawPlot.colorScale);
      const rawMap = asObject(rawPlot.map);
      const rawLegendOptions = asObject(rawPlot.legendOptions);
      const rawMapGrid = asObject(rawPlot.mapGrid);
      const rawIrregularGrid = asObject(rawPlot.irregularGrid);
      const rawBathymetry = asObject(rawPlot.bathymetry);

      const legacyLegend = typeof rawPlot.legend === "boolean" ? rawPlot.legend : undefined;
      const legendVisible = rawLegendOptions.visible === undefined
        ? (legacyLegend === undefined ? DEFAULT_JOB.plot.legend : legacyLegend)
        : Boolean(rawLegendOptions.visible);

      const contourMin = asNumber(
        rawColorScale.min ?? rawPlot.contourMin ?? params.contourMin,
        DEFAULT_JOB.plot.contourMin,
      );

      const contourMax = asNumber(
        rawColorScale.max ?? rawPlot.contourMax ?? params.contourMax,
        DEFAULT_JOB.plot.contourMax,
      );

      const colorMode = rawColorScale.mode || "explicit";

      const legendOptions = {
        visible: legendVisible,
        length: boundedNumber(rawLegendOptions.length, DEFAULT_JOB.plot.legendOptions.length, 1, 15,
          "plot.legendOptions.length"),
        height: boundedNumber(rawLegendOptions.height, DEFAULT_JOB.plot.legendOptions.height, 0.1, 2,
          "plot.legendOptions.height"),
        separation: boundedNumber(rawLegendOptions.separation, DEFAULT_JOB.plot.legendOptions.separation, 0, 3,
          "plot.legendOptions.separation"),
        labelSize: boundedNumber(rawLegendOptions.labelSize, DEFAULT_JOB.plot.legendOptions.labelSize, 0.1, 1,
          "plot.legendOptions.labelSize"),
      };

      const mapGrid = {
        visible: rawMapGrid.visible === undefined ? DEFAULT_JOB.plot.mapGrid.visible : Boolean(rawMapGrid.visible),
        labels: rawMapGrid.labels === undefined ? DEFAULT_JOB.plot.mapGrid.labels : Boolean(rawMapGrid.labels),
        style: rawMapGrid.style || DEFAULT_JOB.plot.mapGrid.style,
        coordinateSystem: rawMapGrid.coordinateSystem || DEFAULT_JOB.plot.mapGrid.coordinateSystem,
        majorStepDegrees: boundedNumber(rawMapGrid.majorStepDegrees, DEFAULT_JOB.plot.mapGrid.majorStepDegrees,
          1, 90, "plot.mapGrid.majorStepDegrees"),
        minorStepDegrees: boundedNumber(rawMapGrid.minorStepDegrees, DEFAULT_JOB.plot.mapGrid.minorStepDegrees,
          0.25, 90, "plot.mapGrid.minorStepDegrees"),
        labelSize: boundedNumber(rawMapGrid.labelSize, DEFAULT_JOB.plot.mapGrid.labelSize,
          0.1, 1, "plot.mapGrid.labelSize"),
      };

      const bathymetry = {
        minMeters: boundedNumber(rawBathymetry.minMeters, DEFAULT_JOB.plot.bathymetry.minMeters,
          -12000, 8000, "plot.bathymetry.minMeters"),
        maxMeters: boundedNumber(rawBathymetry.maxMeters, DEFAULT_JOB.plot.bathymetry.maxMeters,
          -12000, 8000, "plot.bathymetry.maxMeters"),
      };

      const irregularGrid = {
        visible: rawIrregularGrid.visible === undefined ? false : Boolean(rawIrregularGrid.visible),
      };

      const rawRuntimeConfig = rawJob.runtimeConfig || {};
      const modelId = rawModel.id || DEFAULT_JOB.model.id;

      return {
        contractVersion: CONTRACT_VERSION,
        mode,
        product,
        model: {
          id: modelId,
          dataType: product.legacyType || product.type,
          mapMode: rawMap.visible === undefined
            ? (rawModel.mapMode || DEFAULT_JOB.model.mapMode)
            : (rawMap.visible ? "map" : "no_map"),
          url: rawModel.url || rawConfig.uuModelUrl || DEFAULT_JOB.model.url,
          virtualPath: rawModel.virtualPath || DEFAULT_JOB.model.virtualPath,
          metadataUrl: rawModel.metadataUrl || DEFAULT_JOB.model.metadataUrl,
          metadataVirtualPath: rawModel.metadataVirtualPath || `/work/Tomo_plot/F.files_Web/f.${modelId}`,
          d3intHeader: rawModel.d3intHeader || DEFAULT_JOB.model.d3intHeader,
          depthRangeKm: rawModel.depthRangeKm || null,
          layerBounds: rawModel.layerBounds || null,
        },
        topography: {
          url: rawTopo.url || rawConfig.topoModelUrl || DEFAULT_JOB.topography.url,
          virtualPath: rawTopo.virtualPath || DEFAULT_JOB.topography.virtualPath,
        },
        slice: {
          x1: resolvedGeometry ? resolvedGeometry.start[0] :
            asNumber(rawSlice.x1 ?? params.x1, DEFAULT_JOB.slice.x1),
          y1: resolvedGeometry ? resolvedGeometry.start[1] :
            asNumber(rawSlice.y1 ?? params.y1, DEFAULT_JOB.slice.y1),
          azimuth: resolvedGeometry ? resolvedGeometry.azimuth :
            asNumber(rawSlice.azimuth ?? params.azimuth, DEFAULT_JOB.slice.azimuth),
          distance: sliceDistance,
          zMin: depth.mode === "range" ? depth.minKm : null,
          zMax: depth.maxKm,
        },
        geometry,
        resolvedGeometry,
        depth,
        resolvedDepth: depth.mode === "range"
          ? { mode: "range", minKm: depth.minKm, maxKm: depth.maxKm }
          : null,
        layer: {
          depth: depth.mode === "single" ? depth.km :
            asNumber(rawLayer.depth ?? params.depth, DEFAULT_JOB.layer.depth),
          xazp: asNumber(rawLayer.xazp ?? params.xazp, DEFAULT_JOB.layer.xazp),
          yazp: asNumber(rawLayer.yazp ?? params.yazp, DEFAULT_JOB.layer.yazp),
          azp: asNumber(rawLayer.azp ?? params.azp, DEFAULT_JOB.layer.azp),
          x1: asNumber(rawLayer.x1 ?? params.x1, DEFAULT_JOB.layer.x1),
          y1: asNumber(rawLayer.y1 ?? params.y1, DEFAULT_JOB.layer.y1),
          x2: asNumber(rawLayer.x2 ?? params.x2, DEFAULT_JOB.layer.x2),
          y2: asNumber(rawLayer.y2 ?? params.y2, DEFAULT_JOB.layer.y2),
          interpolation: asNumber(rawLayer.interpolation ?? params.interpolation,
            DEFAULT_JOB.layer.interpolation),
        },
        interpolation: {
          sectionStep: asNumber(rawInterpolation.sectionStep ?? params.sectionStep,
            DEFAULT_JOB.interpolation.sectionStep),
          bathyDepth: asNumber(rawInterpolation.bathyDepth ?? params.bathyDepth, bathyWindow.halfWidthDeg),
          bathyStep: asNumber(rawInterpolation.bathyStep ?? params.bathyStep, bathyWindow.stepDeg),
        },
        plot: {
          contourMin,
          contourMax,
          legend: legendVisible,
          colorScale: { mode: colorMode, min: contourMin, max: contourMax },
          map: {
            visible: rawMap.visible === undefined
              ? (rawModel.mapMode || DEFAULT_JOB.model.mapMode) !== "no_map"
              : Boolean(rawMap.visible),
          },
          // validateJob checks the value against the supported projections
          mapProjection: rawPlot.mapProjection === undefined ? DEFAULT_JOB.plot.mapProjection : rawPlot.mapProjection,
          legendOptions,
          mapGrid,
          irregularGrid,
          bathymetry,
        },
        runtimeConfig: { ...DEFAULT_JOB.runtimeConfig, ...rawRuntimeConfig },
      };
    }

    return { normalizeJob };
  }));
