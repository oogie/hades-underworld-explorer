(function initTomoPipelineJobDefaults(root, factory) {

  if (typeof module === "object" && module.exports) {
    module.exports = factory();

    return;
  }

  root.TomoPipelineJobDefaults = factory();
}
  (typeof self !== "undefined" ? self : this, function createDefaults() {
    "use strict";

    // Defaults are the canonical normalized shape, not a permissive user configuration.
    const CONTRACT_VERSION = 2;
    const SUPPORTED_PRODUCT_TYPES = ["data", "temperature", "votemap"];
    // The map projection of a layer plot, as P names it (tomo_layer -mappr). Hammer and Winkel Tripel
    // draw the whole globe only; P itself spells Winkel Tripel "wi" (cf_init_layer maps wIII to wi).
    const MAP_PROJECTION_CODES = Object.freeze({ equirectangular: "ca", hammer: "ha", winkel3: "wi" });
    const DEFAULT_RUNTIME_CONFIG = Object.freeze({
      // These MEMFS roots mirror the paths the P runtime expects.
      HOME_PLOT: "/work",
      TOMO_PLOT: "/work/Tomo_plot",
      P: "/work/P",
      TOMO_SLI: "/work/Tomo_plot/Slices_Wasm",
      TOMO_FLS: "/work/Tomo_plot/F.files_Web",
      TOMO_MOD: "/work/Tomo_plot/Models_Web",
    });

    const DEFAULT_JOB = {
      contractVersion: CONTRACT_VERSION,
      mode: "slice",
      product: { type: "data", wave: null, temperatureScale: null, diagnostic: null },
      model: {
        id: "UU-P07",
        dataType: "data",
        mapMode: "map",
        url: "models/P07.bin",
        virtualPath: "/models/P07.bin",
        metadataUrl: "metadata/f.UU-P07",
        metadataVirtualPath: "/work/Tomo_plot/F.files_Web/f.UU-P07",
        d3intHeader: [
          "   720   360    31   0.50000   0.50000  -180.000   -90.000   145.000     0.000    90.000  0  1",
          "     5    15    28    53    90   135   185   235   285   335   385   440   500   563   628   710   810   920  1040  1175  1325  1500  1700  1900  2100  2300  2480  2650  2816  4022  5762",
        ],
      },
      topography: { url: "models/topo4c.bin", virtualPath: "/models/topo4c.bin" },
      slice: { x1: 23, y1: 32, azimuth: 20, distance: 30, zMin: 5, zMax: 2800 },
      geometry: { type: "greatCircle", start: [23, 32], azimuth: 20, distance: 30 },
      depth: { mode: "range", minKm: 5, maxKm: 2800 },
      layer: {
        depth: 100,
        xazp: 0,
        yazp: 0,
        azp: 90,
        x1: -180,
        y1: -90,
        x2: 180,
        y2: 90,
        interpolation: 1,
      },
      // bathyDepth and bathyStep are what s.map computes for a 30-degree slice; normalizeJob derives
      // them from the slice distance with bathymetryWindow() when a job does not give them
      interpolation: { sectionStep: 0.333, bathyDepth: 4.1667, bathyStep: 0.06667 },
      plot: {
        contourMin: -1.5,
        contourMax: 1.5,
        legend: true,
        colorScale: { mode: "explicit", min: -1.5, max: 1.5 },
        map: { visible: true },
        mapProjection: "equirectangular",
        legendOptions: { visible: true, length: 5, height: 0.6, separation: 0.3, labelSize: 0.25 },
        mapGrid: {
          visible: false,
          labels: false,
          style: "crosses",
          coordinateSystem: "conventional",
          majorStepDegrees: 2,
          minorStepDegrees: 2,
          labelSize: 0.2,
        },
        irregularGrid: { visible: false },
        bathymetry: { minMeters: -4000, maxMeters: 2000 },
      },
      runtimeConfig: { ...DEFAULT_RUNTIME_CONFIG },
    };

    // The bathymetry window of a slice map as s.map computes it: half-width lat2 = YMAP_cm/XSLICE_cm * dist/2
    // (18 by 5 cm in presentation.js) and an interpolation step that grows with the map size.
    const MAP_HEIGHT_OVER_WIDTH = 5 / 18;

    function bathymetryWindow(distanceDeg) {
      const halfWidthDeg = MAP_HEIGHT_OVER_WIDTH * distanceDeg / 2;
      const size = Math.max(distanceDeg, 2 * halfWidthDeg);
      const stepDeg = size > 200 ? 0.5 : size > 100 ? 0.3 : size > 50 ? 0.2 : 0.06667;

      return { halfWidthDeg: Number(halfWidthDeg.toFixed(4)), stepDeg };
    }

    return { CONTRACT_VERSION, DEFAULT_JOB, DEFAULT_RUNTIME_CONFIG, MAP_PROJECTION_CODES, SUPPORTED_PRODUCT_TYPES, bathymetryWindow };
  }));
