"use strict";

// Runs the arbitrary-arc path after geometry preparation. The main worker owns dispatch and messaging.
(function exposeArcPipeline(global) {
  const {
    fmt,
    normalizeJob,
    resolveAutomaticColorScale,
    resolveModelDependentJob,
    validateJob,
  } = global.TomoPipelineJobContract;
  const TemperatureConverter = global.TomoTemperatureConverter;
  const VoteMapMetadata = global.TomoVoteMapMetadata;

  function create(dependencies) {
    // explicit dependencies keep this module testable without another worker-global API.
    const {
      assertNotCancelled,
      convertTemperature,
      fetchBytes,
      legacyPlotLabel,
      normalizeArcGeometry,
      postProgress,
      prepareArc,
      readMetadataInput,
      readModelInput,
      resolveModelInput,
      runArcD3int,
      runArcP,
      runD3int,
    } = dependencies;

  async function runArcPipeline(config, resolver, moduleUrls, run) {
    const totalStart = performance.now();
    const source = config.job || {};
  
    if (Array.isArray(source.panels))
      throw new Error("browser arc panels are not yet enabled");
  
    const geometry = normalizeArcGeometry(source.geometry);
    const modelId = source.modelId || (source.model && source.model.id);
    const resolved = resolveModelInput(config, resolver, { modelId, mode: "slice", product: source.product });
    const prep = await prepareArc(geometry, config, run);
    const [x1, y1, azimuth, distance] = prep.greatCircle;
  
    const normalized = normalizeJob({
      ...source,
      mode: "slice",
      model: resolved.model,
      topography: resolved.topography,
      slice: { ...(source.slice || {}), x1, y1, azimuth, distance },
    });
  
    const job = resolveAutomaticColorScale(resolveModelDependentJob(normalized, resolved.model.d3intHeader));
    validateJob(job);
    postProgress("fetch-inputs");
  
    const [modelFetch, metadataFetch, topoFetch] = await Promise.all([
      readModelInput(resolved, run),
      readMetadataInput(resolved),
      fetchBytes(job.topography.url),
    ]);
    
    assertNotCancelled(run);
    postProgress("run-d3int-section");
    
    const d3DataStart = performance.now();
    const dataOutput = job.product.type === "votemap" ? "/out/v.votemap" : "/out/v.data";
    const vData = await runArcD3int(self.createD3intModule, moduleUrls.d3intBaseUrl, job.model.virtualPath, modelFetch.bytes, prep.arc,
      ["-arc", "-km", fmt(job.slice.zMin, 0), fmt(job.slice.zMax, 0), "/input/arc", job.model.virtualPath, dataOutput, String(job.interpolation.sectionStep)], dataOutput);
    const d3DataMs = performance.now() - d3DataStart;
    const tData = await convertTemperature(moduleUrls, vData, job.product, 0);
    
    assertNotCancelled(run);
    postProgress("run-d3int-bathymetry");
    
    const bathyStart = performance.now();
    const vBathy = await runD3int(self.createD3intModule, moduleUrls.d3intBaseUrl, job.topography.virtualPath, topoFetch.bytes,
      ["-gal", "1", String(job.interpolation.bathyDepth), fmt(x1, 2), fmt(y1, 2), fmt(azimuth, 2), fmt(distance, 2), job.topography.virtualPath, "/out/v.bathy", String(job.interpolation.bathyStep)], "/out/v.bathy");
    const d3BathyMs = performance.now() - bathyStart;
    
    assertNotCancelled(run);
    postProgress("run-p");
    
    const pStart = performance.now();
    const voteData = job.product.type === "votemap" ? vData : null;
    const postscript = await runArcP(self.createPRuntimeModule, moduleUrls.pBaseUrl, vData, tData, voteData, vBathy, job, metadataFetch.text, prep, legacyPlotLabel(resolved));
    const pMs = performance.now() - pStart;
    const header = new TextDecoder("ascii").decode(postscript.slice(0, 10));
    
    return {
      ok: header.startsWith("%!PS-Adobe"), header, contractVersion: job.contractVersion, product: job.product,
      mode: "slice", modelId: job.model.id, resolvedModelId: resolved.modelId,
      modelDiagnostics: resolved.diagnostics || null,
      voteMap: job.product.type === "votemap" ? VoteMapMetadata.describe(resolved.scientific, { min: job.plot.contourMin, max: job.plot.contourMax }) : null,
      geometry: { type: "arc", pointCount: prep.pointCount, sectionLengthDegrees: distance }, depthKm: null,
      artifacts: { vData: { bytes: job.product.type === "votemap" ? null : vData.length }, votemap: job.product.type === "votemap" ? { bytes: vData.length } : null, temperature: tData ? { bytes: tData.length, units: "K", sourceWave: job.product.wave, scalingTable: TemperatureConverter.SCALE_TABLE_ID } : null, vBathy: { bytes: vBathy.length }, postscript: { bytes: postscript.length } },
      timings: {
        modelFetchMs: modelFetch.source === "session-file" ? 0 : modelFetch.ms,
        modelUploadReadMs: modelFetch.source === "session-file" ? modelFetch.ms : 0,
        modelValidationMs: Number(resolved.sessionInput?.validationMs || 0), topographyFetchMs: topoFetch.ms,
        metadataFetchMs: metadataFetch.ms, d3DataMs, d3BathyMs, pMs, totalMs: performance.now() - totalStart
      },
      job: { ...job, geometry }, postscript: config.returnPostscript ? postscript : undefined,
    };
  }
  
  
    return { runArcPipeline };
  }

  global.TomoBrowserWorkerArcPipeline = { create };
})(self);
