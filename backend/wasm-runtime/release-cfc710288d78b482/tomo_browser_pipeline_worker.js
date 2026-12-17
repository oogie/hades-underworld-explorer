"use strict";

// Classic worker modules share a global namespace, so dependency order is intentional.
importScripts(
  "tomo_wasm_backend_protocol.js?v=2",
  "tomo_slice_geometry.js?v=8",
  "tomo_virtual_paths.js?v=1",
  "tomo_pipeline/defaults.js?v=2",
  "tomo_pipeline/normalizer.js?v=2",
  "tomo_pipeline/presentation.js?v=2",
  "tomo_pipeline/contract.js?v=9",
  "tomo_temperature_converter.js?v=1",
  "tomo_vote_map_metadata.js?v=1",
  "tomo_postscript_validation.js?v=1",
  "tomo_panel_runtime_compatibility.js?v=1",
  "tomo_model_capabilities.js?v=1",
  "tomo_browser/model_resolver.js?v=8",
  "tomo_browser/job_limits.js?v=8",
  "tomo_browser/worker/utilities.js?v=3",
  "tomo_browser/worker/geometry.js?v=1",
  "tomo_browser/worker/inputs.js?v=4",
  "tomo_browser/worker/rendering.js?v=4",
  "tomo_browser/worker/panels.js?v=2",
  "tomo_browser/worker/arc_pipeline.js?v=1",
);

const {
  fmt,
  normalizeJob,
  presentationInitFile,
  resolveAutomaticColorScale,
  resolveModelDependentJob,
  validateJob,
} = self.TomoPipelineJobContract;

if (typeof resolveAutomaticColorScale !== "function" || typeof presentationInitFile !== "function") {
  throw new Error("browser release asset mismatch: repackage the browser release and hard-refresh the page");
}

const { createResolver } = self.TomoBrowserModelResolver;
const { estimate: estimateBrowserJob, estimateBatch, estimatePathSeries } = self.TomoBrowserJobLimits;
const TemperatureConverter = self.TomoTemperatureConverter;
const VoteMapMetadata = self.TomoVoteMapMetadata;
const BackendProtocol = self.TomoWasmBackendProtocol;

if (!BackendProtocol) throw new Error("TomoWasmBackendProtocol is required");
if (!TemperatureConverter) throw new Error("TomoTemperatureConverter is required");
if (!VoteMapMetadata) throw new Error("TomoVoteMapMetadata is required");
if (!self.TomoPostscriptValidation) throw new Error("TomoPostscriptValidation is required");

let activeRun = null;

function postRunMessage(run, type, detail, transfer) {
  const message = {
    protocolVersion: BackendProtocol.VERSION,
    id: run && run.id,
    type,
    ...(detail || {}),
  };

  self.postMessage(message, transfer || []);
}

// A failed run: the program output that normally stays at the verbose level, now at error level
function reportProgramOutput(error) {
  const output = TomoBrowserWorkerUtilities.takeOutput();
  if (output) console.error(`${String(error && error.message ? error.message : error)}\n--- program output ---\n${output}`);
}

function postProgress(phase, detail) {
  postRunMessage(activeRun, "progress", { phase, ...(detail || {}) });
}

function assertNotCancelled(run) {
  if (run && run.cancelled)
    throw new Error("browser pipeline cancelled");
}

const {
  expandPathSeries,
  normalizeArcGeometry,
  prepareArc,
} = self.TomoBrowserWorkerGeometry.create({ postProgress, assertNotCancelled });

const {
  fetchBytes,
  fetchJson,
  legacyPlotLabel,
  readMetadataInput,
  readModelInput,
  resolveModelInput,
  suppliedEntries,
  useSuppliedInputs,
  usesOnlySessionModel,
} = self.TomoBrowserWorkerInputs.create({ postProgress, assertNotCancelled });

const rendering = self.TomoBrowserWorkerRendering.create({ fetchBytes, suppliedEntries });

const {
  convertTemperature,
  loadScripts,
  runD3int,
  runLayerP,
  runSliceP,
} = rendering;

// Rendering primitives are reused by ordinary, panel, and arc dispatch paths.
const { runPanelPipeline } = self.TomoBrowserWorkerPanels.create({
  ...rendering,
  assertNotCancelled,
  fetchBytes,
  legacyPlotLabel,
  postProgress,
  readMetadataInput,
  readModelInput,
  resolveModelInput,
});

const { runArcPipeline } = self.TomoBrowserWorkerArcPipeline.create({
  ...rendering,
  assertNotCancelled,
  fetchBytes,
  legacyPlotLabel,
  normalizeArcGeometry,
  postProgress,
  prepareArc,
  readMetadataInput,
  readModelInput,
  resolveModelInput,
});

// resolve and execute one slice or layer job from start to finish.
async function runPipeline(config, run) {
  const totalStart = performance.now();
  
  assertNotCancelled(run);
  TomoBrowserWorkerUtilities.takeOutput();   // only this frame's program output belongs in its error report
  estimateBrowserJob(config && config.job, 1);
  // model files the app hands over (config.inputs) are used instead of fetching them; runtime
  // artifacts among them stay in the worker for later runs (utilities.js), the data files of this
  // run (config.retain) until a run lists other ones (inputs.js).
  useSuppliedInputs(config && config.inputs, config && config.retain);
  rendering.adoptSuppliedRuntime(config || {});
  postProgress("load-manifest");
  
  const onlySession = usesOnlySessionModel(config.job, config.sessionModel);
  const manifest = config.manifest || (onlySession ? null : await fetchJson(config.manifestUrl || "backend_model_manifest.json"));
  
  assertNotCancelled(run);
  
  const resolver = manifest ? createResolver({
    manifest,
    assetBaseUrl: config.assetBaseUrl || "",
  }) : null;
  
  if (config.job && config.job.geometry && config.job.geometry.type === "arc") {
    postProgress("load-modules");

    const moduleUrls = await loadScripts(config);
    assertNotCancelled(run);
  
    return runArcPipeline(config, resolver, moduleUrls, run);
  }
  
  if (Array.isArray(config.job && config.job.panels)) {
    postProgress("load-modules");
    const moduleUrls = await loadScripts(config);
    assertNotCancelled(run);
  
    return runPanelPipeline(config, resolver, moduleUrls, run);
  }
  
  const mode = config.job && config.job.mode ? config.job.mode : "slice";
  const modelId = config.job && (config.job.modelId || (config.job.model && config.job.model.id));
  const resolved = resolveModelInput(config, resolver, { modelId, mode, product: config.job && config.job.product });

  const normalized = normalizeJob({
    ...config.job,
    mode,
    model: {
      ...(config.job && config.job.model),
      ...resolved.model,
    },
    topography: resolved.topography || undefined,
  });
  
  const job = resolveAutomaticColorScale(resolveModelDependentJob(normalized, resolved.model.d3intHeader));
  validateJob(job);

  postProgress("load-modules");
  const moduleUrls = await loadScripts(config);
  assertNotCancelled(run);

  postProgress("fetch-inputs");
  
  const modelFetch = await readModelInput(resolved, run);
  const metadataFetch = await readMetadataInput(resolved);
  // without a map P never reads v.bathy (s.map returns before its bathymetry part), so the topography
  // and the d3int bathymetry step are skipped, as the panel pipeline does for panels without a map
  const wantsBathymetry = job.mode === "slice" && job.model.mapMode !== "no_map";
  const topoFetch = wantsBathymetry
    ? await fetchBytes(job.topography.url)
    : { bytes: new Uint8Array(), ms: 0 };
  
    assertNotCancelled(run);

  postProgress(job.mode === "slice" ? "run-d3int-section" : "run-d3int-layer");
  
  const d3DataStart = performance.now();
  const dataOutput = job.product.type === "votemap" ? "/out/v.votemap" : "/out/v.data";
  // one d3int instance for the section and the bathymetry, and for every frame of a batch (rendering.js)
  const d3int = run.d3int || { module: null, files: new Map() };

  const vData = await runD3int(
    self.createD3intModule,
    moduleUrls.d3intBaseUrl,
    job.model.virtualPath,
    modelFetch.bytes,
    job.mode === "slice"
      ? [
        "-ga", "-km", String(job.slice.zMin), String(job.slice.zMax),
        fmt(job.slice.x1, 2), fmt(job.slice.y1, 2), fmt(job.slice.azimuth, 2), fmt(job.slice.distance, 2),
        job.model.virtualPath, dataOutput, String(job.interpolation.sectionStep),
      ]
      : [
        "-gdr",
        fmt(job.layer.depth, 0),
        fmt(job.layer.xazp, 2), fmt(job.layer.yazp, 2), fmt(job.layer.azp, 2),
        fmt(job.layer.x1, 2), fmt(job.layer.y1, 2), fmt(job.layer.x2, 2), fmt(job.layer.y2, 2),
        job.model.virtualPath, dataOutput, String(job.layer.interpolation),
      ],
    dataOutput,
    d3int,
  );
  
  const d3DataMs = performance.now() - d3DataStart;
  
  assertNotCancelled(run);
  postProgress("run-temperature-converter");
  
  const tData = await convertTemperature(moduleUrls, vData, job.product, job.mode === "layer" ? job.layer.depth : 0);

  assertNotCancelled(run);

  // config.dataOnly: the values P would plot (the d3int output, or the temperatures made from it), no plot
  if (config.dataOnly) {
    if (!run.d3int) d3int.module = null;
    return {
      ok: true,
      contractVersion: job.contractVersion,
      product: job.product,
      mode: job.mode,
      modelId: resolved.requestedModelId,
      resolvedModelId: resolved.modelId,
      timings: { d3DataMs, totalMs: performance.now() - totalStart },
      job,
      data: tData || vData,
    };
  }

  let vBathy = new Uint8Array();
  let d3BathyMs = 0;
  
  if (wantsBathymetry) {
    postProgress("run-d3int-bathymetry");
    const d3BathyStart = performance.now();
    vBathy = await runD3int(
      self.createD3intModule,
      moduleUrls.d3intBaseUrl,
      job.topography.virtualPath,
      topoFetch.bytes,
      [
        "-gal", "1", String(job.interpolation.bathyDepth),
        fmt(job.slice.x1, 2), fmt(job.slice.y1, 2), fmt(job.slice.azimuth, 2), fmt(job.slice.distance, 2),
        job.topography.virtualPath, "/out/v.bathy", String(job.interpolation.bathyStep),
      ],
      "/out/v.bathy",
      d3int,
    );
    d3BathyMs = performance.now() - d3BathyStart;
    assertNotCancelled(run);
  }
  if (!run.d3int) d3int.module = null;   // a single run releases it before P, which declares its own ~875 MB

  postProgress("run-p");
  
  const pStart = performance.now();
  const voteData = job.product.type === "votemap" ? vData : null;
  const postscript = job.mode === "slice"
    ? await runSliceP(self.createPRuntimeModule, moduleUrls.pBaseUrl, vData, tData, voteData, vBathy, job, metadataFetch.text, legacyPlotLabel(resolved))
    : await runLayerP(self.createPRuntimeModule, moduleUrls.pBaseUrl, vData, tData, voteData, job, metadataFetch.text, legacyPlotLabel(resolved));
  const pMs = performance.now() - pStart;
  
  assertNotCancelled(run);
  
  const header = new TextDecoder("ascii").decode(postscript.slice(0, 10));

  return {
    ok: header.startsWith("%!PS-Adobe"),
    header,
    contractVersion: job.contractVersion,
    product: job.product,
    mode: job.mode,
    voteMap: job.product.type === "votemap" ? VoteMapMetadata.describe(resolved.scientific, { min: job.plot.contourMin, max: job.plot.contourMax }) : null,
    modelId: resolved.requestedModelId,
    resolvedModelId: resolved.modelId,
    modelDiagnostics: resolved.diagnostics || null,
    geometry: job.mode === "slice" ? { requested: job.geometry, resolved: job.resolvedGeometry } : null,
    depth: job.mode === "slice" ? { requested: job.depth, resolved: job.resolvedDepth } : null,
    depthKm: job.mode === "layer" ? job.layer.depth : null,
    artifacts: {
      vData: { bytes: job.product.type === "votemap" ? null : vData.length },
      votemap: job.product.type === "votemap" ? { bytes: vData.length } : null,
      temperature: tData ? { bytes: tData.length, units: "K", sourceWave: job.product.wave, scalingTable: TemperatureConverter.SCALE_TABLE_ID } : null,
      vBathy: job.mode === "slice" ? { bytes: vBathy.length } : null,
      postscript: { bytes: postscript.length },
    },
    timings: {
      modelFetchMs: modelFetch.source === "session-file" ? 0 : modelFetch.ms,
      modelUploadReadMs: modelFetch.source === "session-file" ? modelFetch.ms : 0,
      modelValidationMs: Number(resolved.sessionInput?.validationMs || 0),
      topographyFetchMs: topoFetch.ms,
      metadataFetchMs: metadataFetch.ms,
      d3DataMs,
      d3BathyMs,
      pMs,
      totalMs: performance.now() - totalStart,
    },
    job,
    postscript: config.returnPostscript ? postscript : undefined,
  };
}

async function runBatch(config, run) {
  const totalStart = performance.now();
  const jobs = config && config.jobs;
  
  if (!Array.isArray(jobs) || jobs.length < 1 || jobs.length > 16) {
    throw new Error("browser batch must contain between 1 and 16 jobs");
  }
  
  estimateBatch(jobs);
  
  const frames = [];
  run.d3int = { module: null, files: new Map() };   // the frames share one d3int instance and its input files
  
  try {
    for (const [index, job] of jobs.entries()) {
      assertNotCancelled(run);
      postRunMessage(run, "batch-progress", { index: index + 1, total: jobs.length, phase: "start" });
  
      try {
        const result = await runPipeline({ ...config, job, returnPostscript: true }, run);
        const postscript = result.postscript;
  
        delete result.postscript;
        frames.push({ index: index + 1, result, postscript });
  
        postRunMessage(run, "batch-progress", { index: index + 1, total: jobs.length, phase: "done" });
      } catch (error) {
        if (run.cancelled) throw error;
        reportProgramOutput(error);
        frames.push({ index: index + 1, error: String(error && error.message ? error.message : error) });
        postRunMessage(run, "batch-progress", { index: index + 1, total: jobs.length, phase: "error" });
      }
    }
  } finally {
    run.d3int = null;
  }
  
  const timingKeys = ["modelFetchMs", "modelUploadReadMs", "topographyFetchMs", "metadataFetchMs", "d3DataMs", "d3BathyMs", "pMs"];
  const timings = Object.fromEntries(timingKeys.map((key) => [key, frames.reduce((sum, frame) => sum + Number(frame.result?.timings?.[key] || 0), 0)]));
  
  timings.modelValidationMs = Math.max(0, ...frames.map((frame) => Number(frame.result?.timings?.modelValidationMs || 0)));
  timings.totalMs = performance.now() - totalStart;
  
  return {
    ok: true, contractVersion: 2, frameCount: frames.length,
    failedFrameCount: frames.filter((frame) => frame.error).length, frames, timings
  };
}

// "prepare": scripts imported and wasm compiled ahead of the first run, from the supplied runtime
// artifacts (config.inputs) or the network. The supplied bytes are released afterwards.
async function prepare(config) {
  useSuppliedInputs(config.inputs);
  rendering.adoptSuppliedRuntime(config);
  try { await rendering.warmUp(config); }
  finally { useSuppliedInputs(null); }
  return { ok: true, prepared: true };
}

// the worker processes one command at a time so cancellation stays predictable. It serves many
// commands in a row: every run creates fresh wasm module instances, only immutable code and the
// runtime registry persist.
self.addEventListener("message", (event) => {
  const message = event.data || {};

  if (message.protocolVersion !== BackendProtocol.VERSION) {
    postRunMessage({ id: message.id || 1 }, "error", {
      error: `backend protocol mismatch: expected ${BackendProtocol.VERSION}, received ${String(message.protocolVersion)}`,
    });
    return;
  }

  if (message.type === "cancel") {
    if (activeRun && (!message.id || message.id === activeRun.id))
      activeRun.cancelled = true;

    return;
  }

  if (!BackendProtocol.OPERATIONS.includes(message.type))
    return;

  if (activeRun) {
    postRunMessage({ id: message.id }, "error", { error: "browser pipeline is already running" });
    return;
  }

  const run = { id: message.id || null, cancelled: false };
  activeRun = run;
  
  const operation = message.type === "run-path-series"
    ? Promise.resolve().then(() => {
      estimatePathSeries(message.config && message.config.pathSeries);
      
      return expandPathSeries(message.config || {}, run);
    }).then((jobs) => runBatch({ ...(message.config || {}), jobs }, run))
    : message.type === "run-batch" ? runBatch(message.config || {}, run)
    : message.type === "prepare" ? prepare(message.config || {})
    : runPipeline(message.config || {}, run);
  operation.then((result) => {
    if (run.cancelled)
      throw new Error("browser pipeline cancelled");

    if (result.postscript) {
      const postscript = result.postscript;
      delete result.postscript;
      postRunMessage(run, "done", { result, postscript }, [postscript.buffer]);

      return;
    }
    if (result.data) {
      const data = result.data;
      delete result.data;
      postRunMessage(run, "done", { result, data }, [data.buffer]);

      return;
    }
    postRunMessage(run, message.type === "run-batch" || message.type === "run-path-series" ? "batch-done" : "done", { result });
  }).catch((error) => {
    if (!run.cancelled) reportProgramOutput(error);
    postRunMessage(run, "error", {
      error: String(error && error.message ? error.message : error),
    });
  }).finally(() => {
    if (activeRun === run) activeRun = null;
  });
});
