"use strict";

// Builds multi-model panel plots while sharing one P runtime across all prepared panels.
(function exposePanelPipeline(global) {
  const {
    d3intCoordinateLine,
    fmt,
    normalizeJob,
    validateJob,
  } = global.TomoPipelineJobContract;
  const { install: installPanelRuntimeCompatibility } = global.TomoPanelRuntimeCompatibility;
  const TemperatureConverter = global.TomoTemperatureConverter;
  const VoteMapMetadata = global.TomoVoteMapMetadata;

  function create(dependencies) {
    const {
      assertNotCancelled,
      convertTemperature,
      fetchBytes,
      findPostscript,
      installPresentationOverrides,
      installVoteContourCompatibility,
      isTemperatureProduct,
      legacyPlotLabel,
      moduleLocateFile,
      moduleOptions,
      postProgress,
      readMetadataInput,
      readModelInput,
      resolveModelInput,
      runD3int,
    } = dependencies;

  // Each NEXT token starts a new visual column in the P argument stream.
  function panelPArgs(job, outputPath) {
    const args = [outputPath, "-f", "/work/Tomo_plot/Slices_Wasm/s.MAIN2", "-s", "-F", "/work/P/tmp/cf_init_slice",
      "-Z", fmt(job.slice.zMin, 0), fmt(job.slice.zMax, 0)];
  
    let lastColumn = null;
  
    for (const panel of job.panels) {
      const slice = panel.slice;
  
      if (lastColumn !== null && panel.column !== lastColumn)
        args.push("NEXT");
  
      args.push("-ga", fmt(slice.x1, 2), fmt(slice.y1, 2), fmt(slice.azimuth, 2), fmt(slice.distance, 2),
        panel.product.legacyType || panel.product.type, panelRuntimeId(job, panel), panel.map ? "map" : "no_map", "-C", fmt(panel.contourMin, 2), fmt(panel.contourMax, 2),
        panel.legend ? "-leg" : "-no_leg");
  
      lastColumn = panel.column;
    }
  
    return args;
  }
  
  function panelRuntimeId(job, panel) {
    const occurrences = job.panels.filter((candidate) => candidate.modelId === panel.modelId).length;
  
    return occurrences > 1 ? `WASM_${panel.column}_${panel.row}` : panel.modelId;
  }
  
  function panelMetadata(metadataText, d3intHeader, slice, modelLabel) {
    const header = String(d3intHeader && d3intHeader[0] || "").trim().split(/\s+/);
    const depths = String(d3intHeader && d3intHeader[1] || "").trim().split(/\s+/).filter(Boolean);
    let count = Number.parseInt(header[2], 10);
  
    if (!Number.isInteger(count) || count < 1 || count > depths.length)
      count = depths.length;
  
    if (!count)
      throw new Error("panel model header has no depth values");
  
    return `${String(metadataText).replace(/\s*$/, "")}\nWASM_MODEL_LABEL=${modelLabel}\nWASM_SLICE_XMX=${fmt(slice.distance, 2)}\n` +
      `WASM_MODEL_MIN_DEPTH=${depths[0]}\nWASM_MODEL_MAX_DEPTH=${depths[count - 1]}\nWASM_MODEL_DEPTH_COUNT=${count}\n`;
  }
  
  function normalizeBrowserPanels(rawPanels, rawJob) {
    if (!Array.isArray(rawPanels) || rawPanels.length < 1 || rawPanels.length > 16)
      throw new Error("panels must contain between 1 and 16 entries");
  
    const seen = new Set();
  
    const panels = rawPanels.map((panel, index) => {
      if (
        !panel || typeof panel !== "object" || !Number.isInteger(panel.column) || !Number.isInteger(panel.row) ||
        panel.column < 1 || panel.column > 4 || panel.row < 1 || panel.row > 4 || typeof panel.modelId !== "string"
      ) {
        throw new Error(`panels[${index}] is invalid`);
      }
  
      const contourMin = Number(panel.contourMin), contourMax = Number(panel.contourMax);
  
      if (!Number.isFinite(contourMin) || !Number.isFinite(contourMax) || contourMax <= contourMin)
        throw new Error(`panels[${index}] has invalid contour limits`);
  
      const key = `${panel.column}:${panel.row}`;
  
      if (seen.has(key))
        throw new Error(`duplicate panel position: ${key}`);
  
      seen.add(key);
  
      return {
        column: panel.column, row: panel.row, modelId: panel.modelId, product: panel.product, geometry: panel.geometry, contourMin, contourMax,
        map: panel.map === undefined ? true : Boolean(panel.map), legend: panel.legend === undefined ? false : Boolean(panel.legend)
      };
    }).sort((left, right) => left.column - right.column || left.row - right.row);
  
    const columns = [...new Set(panels.map((panel) => panel.column))];
  
    for (const [index, column] of columns.entries()) {
      if (column !== index + 1)
        throw new Error("panel columns must be contiguous starting at 1");
  
      const rows = panels.filter((panel) => panel.column === column).map((panel) => panel.row);
  
      for (const [rowIndex, row] of rows.entries()) {
        if (row !== rowIndex + 1)
          throw new Error(`panel rows in column ${column} must be contiguous starting at 1`);
      }
    }
  
    return panels.map((panel, index) => {
      const configured = normalizeJob({
        ...rawJob, panels: undefined, mode: "slice", model: { id: panel.modelId },
        product: panel.product || rawJob.product, geometry: panel.geometry || rawJob.geometry,
        plot: {
          ...(rawJob.plot || {}), contourMin: panel.contourMin, contourMax: panel.contourMax, legend: panel.legend,
          colorScale: { mode: "explicit", min: panel.contourMin, max: panel.contourMax },
          map: { ...((rawJob.plot && rawJob.plot.map) || {}), visible: panel.map },
          legendOptions: { ...((rawJob.plot && rawJob.plot.legendOptions) || {}), visible: panel.legend }
        }
      });
  
      validateJob(configured, { requireUrls: false });
  
      if (configured.geometry.type === "arc")
        throw new Error(`panels[${index}].geometry.type arc is not supported`);
  
      return { ...panel, product: configured.product, geometry: configured.geometry, slice: configured.slice };
    });
  }
  
  async function runPanelPipeline(config, resolver, moduleUrls, run) {
    const totalStart = performance.now();
    const panels = normalizeBrowserPanels(config.job.panels, config.job);
    const base = normalizeJob({
      ...config.job, panels: undefined, mode: "slice", model: { id: panels[0].modelId },
      product: panels[0].product, geometry: panels[0].geometry
    });
  
    validateJob(base);
  
    if (base.depth.mode === "modelTopTo")
      throw new Error("model-top depth is not supported for multi-model panels");
  
    const job = { ...base, panels };
  
    postProgress("fetch-inputs");
  
    const resolvedPanels = await Promise.all(panels.map(async (panel) => {
      const resolved = resolveModelInput(config, resolver, { modelId: panel.modelId, mode: "slice", product: panel.product });
      const [modelFetch, metadataFetch] = await Promise.all([readModelInput(resolved, run), readMetadataInput(resolved)]);
      return { panel, resolved, modelFetch, metadataFetch };
    }));
  
    const topo = resolveModelInput(config, resolver, { modelId: panels[0].modelId, mode: "slice", product: panels[0].product }).topography;
    const topoFetch = await fetchBytes(topo.url);
  
    assertNotCancelled(run);
    postProgress("run-d3int-section");
  
    const d3Start = performance.now();
    const declaredFiles = {};
  
    for (const [index, entry] of resolvedPanels.entries()) {
      const slice = entry.panel.slice;
  
      postProgress("run-d3int-section", { panelIndex: index + 1, panelTotal: resolvedPanels.length, modelId: entry.panel.modelId });
  
      const dataOutput = entry.panel.product.type === "votemap" ? "/out/v.votemap" : "/out/v.data";
      const vData = await runD3int(self.createD3intModule, moduleUrls.d3intBaseUrl, entry.resolved.model.virtualPath, entry.modelFetch.bytes,
        ["-ga", "-km", fmt(slice.zMin, 0), fmt(slice.zMax, 0), fmt(slice.x1, 2), fmt(slice.y1, 2), fmt(slice.azimuth, 2), fmt(slice.distance, 2), entry.resolved.model.virtualPath, dataOutput, String(job.interpolation.sectionStep)], dataOutput);
      const temperatureData = await convertTemperature(moduleUrls, vData, entry.panel.product, 0);
      const dataType = temperatureData ? "t.data" : entry.panel.product.type === "votemap" ? "v.votemap" : "v.data";
  
      declaredFiles[`/work/P/tmp/panels/${dataType}.${entry.panel.column}.${entry.panel.row}`] = temperatureData || vData;
      declaredFiles[`/work/Tomo_plot/F.files_Web/f.${panelRuntimeId(job, entry.panel)}`] = panelMetadata(entry.metadataFetch.text, entry.resolved.model.d3intHeader, slice, legacyPlotLabel(entry.resolved));
    }
  
    const d3DataMs = performance.now() - d3Start;
  
    postProgress("run-d3int-bathymetry");
  
    const bathyStart = performance.now();
    let vBathyBytes = 0;
  
    for (const panel of panels) {
      if (!panel.map) continue;
  
      const slice = panel.slice;
      const vBathy = await runD3int(self.createD3intModule, moduleUrls.d3intBaseUrl, topo.virtualPath, topoFetch.bytes,
        ["-gal", "1", String(job.interpolation.bathyDepth), fmt(slice.x1, 2), fmt(slice.y1, 2), fmt(slice.azimuth, 2), fmt(slice.distance, 2), topo.virtualPath, "/out/v.bathy", String(job.interpolation.bathyStep)], "/out/v.bathy");
  
      declaredFiles[`/work/P/tmp/panels/v.bathy.${panel.column}.${panel.row}`] = vBathy;
      vBathyBytes += vBathy.length;
    }
  
    assertNotCancelled(run);
    postProgress("run-p");
  
    const pStart = performance.now();
    const outputPath = "/work/P/tmp/tomo_browser_panels.ps";
    const module = await self.createPRuntimeModule({
      ...(await moduleOptions(moduleUrls.pBaseUrl, "p_runtime_module.wasm")),
      tomoFiles: declaredFiles, tomoD3intCoordinateLine: d3intCoordinateLine(job.panels[0].slice), tomoRuntimeConfig: job.runtimeConfig
    });
  
    for (const [file, contents] of Object.entries(declaredFiles)) {
      module.FS.mkdirTree(file.slice(0, file.lastIndexOf("/")));
      module.FS.writeFile(file, contents);
    }
  
    installPanelRuntimeCompatibility(module);
  
    if (panels.some((panel) => panel.product.type === "votemap")) {
      installVoteContourCompatibility(module);
    }
  
    installPresentationOverrides(module, job);
    module.callMain(panelPArgs(job, outputPath));
    if (typeof module._fflush === "function") module._fflush(0);   // the wasm runtime never exits (noExitRuntime), so the stdio buffer of the output file is flushed here
  
    const postscript = findPostscript(module, outputPath);
    const header = new TextDecoder("ascii").decode(postscript.slice(0, 10));
  
    return {
      ok: header.startsWith("%!PS-Adobe"), header, contractVersion: job.contractVersion, product: job.product,
      mode: "slice", panels: resolvedPanels.map((entry) => ({
        ...entry.panel, resolvedModelId: entry.resolved.modelId,
        voteMap: entry.panel.product.type === "votemap" ? VoteMapMetadata.describe(entry.resolved.scientific, { min: entry.panel.contourMin, max: entry.panel.contourMax }) : null
      })),
      artifacts: { vData: null, temperature: panels.some((panel) => isTemperatureProduct(panel.product)) ? { units: "K", scalingTable: TemperatureConverter.SCALE_TABLE_ID } : null, vBathy: { bytes: vBathyBytes }, postscript: { bytes: postscript.length } },
      timings: {
        modelFetchMs: resolvedPanels.reduce((sum, entry) => sum + (entry.modelFetch.source === "session-file" ? 0 : entry.modelFetch.ms), 0),
        modelUploadReadMs: resolvedPanels.reduce((sum, entry) => sum + (entry.modelFetch.source === "session-file" ? entry.modelFetch.ms : 0), 0),
        modelValidationMs: Math.max(0, ...resolvedPanels.map((entry) => Number(entry.resolved.sessionInput?.validationMs || 0))), topographyFetchMs: topoFetch.ms,
        metadataFetchMs: resolvedPanels.reduce((sum, entry) => sum + entry.metadataFetch.ms, 0), d3DataMs, d3BathyMs: performance.now() - bathyStart,
        pMs: performance.now() - pStart, totalMs: performance.now() - totalStart
      }, job, postscript: config.returnPostscript ? postscript : undefined
    };
  }
  
  
    return { runPanelPipeline };
  }

  global.TomoBrowserWorkerPanels = { create };
})(self);
