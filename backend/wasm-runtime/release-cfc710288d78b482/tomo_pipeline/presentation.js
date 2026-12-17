(function initTomoPipelinePresentation(root, factory) {

  if (typeof module === "object" && module.exports) {
    module.exports = factory(require("./defaults.js"));

    return;
  }

  root.TomoPipelinePresentation = factory(root.TomoPipelineJobDefaults);
}
  (typeof self !== "undefined" ? self : this, function createPresentation(Defaults) {
    "use strict";

    if (!Defaults)
      throw new Error("TomoPipelineJobDefaults is required");

    const { MAP_PROJECTION_CODES } = Defaults;

    //translate validated presentation options into a bounded P configuration.
    function fmt(value, decimals) {
      return Number(value).toFixed(decimals);
    }

    function panelSpacing(job) {
      //add spacing between panels so the legend and text doesn't overlap
      const panels = job && Array.isArray(job.panels) ? job.panels : [];

      if (panels.length <= 1)
        return { horizontal: 0.2, vertical: 0.2 };

      const columns = Math.max(...panels.map((panel) => Number(panel.column) || 1));
      const rows = Math.max(...panels.map((panel) => Number(panel.row) || 1));

      const hasMaps = panels.some((panel) => panel.map !== false);
      const hasLegends = panels.some((panel) => panel.legend === true);

      const labelSize = job.plot && job.plot.legendOptions && job.plot.legendOptions.labelSize;
      const labelScale = Math.max(0.75, Math.min(2, Number(labelSize) / 0.25 || 1));

      const horizontal = columns <= 1 ? 0.3 : Math.min(1.2,
        0.3 + 0.15 * (columns - 1) + (hasMaps ? 0.15 : 0) + (hasLegends ? 0.15 * labelScale : 0));
      const vertical = rows <= 1 ? 0.3 : Math.min(1.2,
        0.3 + 0.15 * (rows - 1) + (hasMaps ? 0.15 : 0) + (hasLegends ? 0.2 * labelScale : 0));

      return { horizontal, vertical };
    }

    // Axis annotation along a slice, as P's `dfa` (degrees between labels) and `ns` (tick intervals
    // per label). The map strip above the section shares it and has a fixed width, so a long section
    // needs a wider step or its labels overlap. The first row is the default; the last
    // is what the 360-degree example of tomo_slice uses (-axis 60 .. 10 ..).
    const SLICE_AXIS_STEPS = [
      { upToDegrees: 60, labelDegrees: 5, ticksPerLabel: 5 },
      { upToDegrees: 120, labelDegrees: 10, ticksPerLabel: 5 },
      { upToDegrees: 240, labelDegrees: 30, ticksPerLabel: 6 },
      { upToDegrees: Infinity, labelDegrees: 60, ticksPerLabel: 10 },
    ];

    function sliceAxisStep(distanceDegrees) {
      const distance = Number(distanceDegrees);
      // not a number: the default, never a value from the job in the P file
      return SLICE_AXIS_STEPS.find((step) => !(distance > step.upToDegrees)) || SLICE_AXIS_STEPS[0];
    }

    // Generate a bounded P configuration
    function presentationInitFile(job) {
      const plot = job.plot;
      const legend = plot.legendOptions;
      const grid = plot.mapGrid;
      const bathy = plot.bathymetry;

      const spacing = panelSpacing(job);
      const gridMode = grid.visible ? "T" : "F";
      const labels = grid.labels ? "la" : "nl";
      const style = grid.style === "lines" ? "li" : "cr";
      const coordinates = grid.coordinateSystem === "rotated" ? "ro" : "co";

      // P expects a complete defaults file. A partial fragment produces blank output.
      const sliceDefaults = [
        "set dpi 200", "XSLICE_cm=18", "YMAP_cm=5", "SLABEL=0.25", "plot_in_map=F",
        "plot_in_section=F", "plot_irreg_grid=F", "NO_LEG_AT_ALL=F", "LEX=5", "LEGY=0.6",
        "LEGSEP=0.3", "SZ_LEG=0.25", "sp_sl_x=0.2", "sp_sl_y=0.2", "sp_map_sl=1",
        "DFA= 5 500", "NS= 5 5", "SZ_FR_LABEL=0.25", "SZ_FR_TICS=0.20", "plot_quak=F",
        "plot_evsl=F", "SLICEWIDTH=^0/110.^", "EV_SHAL_SIZE=1", "EV_DEEP_SIZE=1", "MAP_GRID=F",
        "GRID_SPACING=2", "GRID_TYPE=co", "GRID_LABELS=nl", "GRID_CR_LINE=cr", "GRID_D_DX=2",
        "GRID_LAB_SZ=0.2", "plot_bathy=T", "BMIN=-4000", "BMAX=+2000", "GP=0. 0. 90",
        "LON=-180 2 +180", "LAT=-90 2 +90",
      ];

      const layerDefaults = [
        "set dpi 200", "XSLICE_cm=18", "SLABEL=0.25", "plot_in_section=F", "plot_in_map=F",
        "LEGY=0.6", "LEGSEP=0.3", "sp_sl_x=0.2", "sp_sl_y=0.2",
        "plot_quak=F", "EVENTS_WITHIN_KM=0", "EV_SHAL_SIZE=1", "EV_DEEP_SIZE=1", "MAP_GRID=F",
        "GRID_SPACING=2", "GRID_TYPE=co", "GRID_LABELS=nl", "GRID_CR_LINE=cr", "GRID_D_DX=2",
        "GRID_LAB_SZ=0.2", "CEXTRA=0", "CWIDTH=1", "LAYER_DEPTH=100",
      ];

      const lines = [
        ...(job.mode === "slice" ? sliceDefaults : layerDefaults),
        `LEX=${fmt(legend.length, 3)}`,
        `LEGY=${fmt(legend.height, 3)}`,
        `LEGSEP=${fmt(legend.separation, 3)}`,
        `SZ_LEG=${fmt(legend.labelSize, 3)}`,
        `sp_sl_x=${fmt(spacing.horizontal, 3)}`,
        `sp_sl_y=${fmt(spacing.vertical, 3)}`,
        `MAP_GRID=${gridMode}`,
        `GRID_SPACING=${fmt(grid.majorStepDegrees, 3)}`,
        `GRID_D_DX=${fmt(grid.minorStepDegrees, 3)}`,
        `GRID_LABELS=${labels}`,
        `GRID_CR_LINE=${style}`,
        `GRID_TYPE=${coordinates}`,
        `GRID_LAB_SZ=${fmt(grid.labelSize, 3)}`,
      ];

      if (job.mode === "slice") {
        lines.push(`BMIN=${fmt(bathy.minMeters, 1)}`, `BMAX=${fmt(bathy.maxMeters, 1)}`);

        const axis = sliceAxisStep(job.slice && job.slice.distance);
        lines.push(`DFA= ${axis.labelDegrees} 500`, `NS= ${axis.ticksPerLabel} 5`);
      } else {
        // never the raw job value: only a code from the table reaches the P initialization file
        const projection = MAP_PROJECTION_CODES[plot.mapProjection];

        if (!Object.hasOwn(MAP_PROJECTION_CODES, plot.mapProjection))
          throw new Error(`unsupported plot.mapProjection: ${plot.mapProjection}`);

        lines.push(`MAP_PROJECTION=${projection}`);
      }

      return `${lines.join("\n")}\n`;
    }

    return { panelSpacing, presentationInitFile, sliceAxisStep };
  }));
