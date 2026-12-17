"use strict";

// Owns catalog fetches, inputs supplied by the app, and the stricter no-fetch path for uploaded session models.
(function exposeInputWorker(global) {
  const VoteMapMetadata = global.TomoVoteMapMetadata;
  const VirtualPaths = global.TomoVirtualPaths;
  const Utilities = global.TomoBrowserWorkerUtilities;

  // runtime artifacts kept by the worker (utilities.js) are read from their blob url
  function fetchUrl(url) {
    return Utilities ? Utilities.runtimeUrl(url) : url;
  }

  // The app may hand over model files it already holds (config.inputs: url -> ArrayBuffer or
  // Uint8Array) so the worker never fetches them. Anything not supplied is still fetched.
  // `supplied` is per run; `retained` keeps the data files of the latest run for the next one
  // (config.retain lists their urls: what is not on the list leaves), so a batch or a repeat does
  // not receive them again. A url names immutable bytes: the dataset release id is
  // in its path, and a job only reads the urls it resolves itself.
  let supplied = new Map();
  const retained = new Map();

  function inputKey(url) {
    try { return new URL(String(url), global.location ? global.location.href : undefined).href; }
    catch { return String(url); }
  }

  function useSuppliedInputs(inputs, retain) {
    supplied = new Map();

    if (inputs !== undefined && inputs !== null) {
      if (typeof inputs !== "object") throw new Error("config.inputs must map urls to ArrayBuffer or Uint8Array values");

      for (const [url, value] of Object.entries(inputs)) {
        const bytes = value instanceof Uint8Array ? value
          : value instanceof ArrayBuffer ? new Uint8Array(value)
          : null;

        if (!bytes) throw new Error(`supplied input ${url} is not an ArrayBuffer or Uint8Array`);

        supplied.set(inputKey(url), bytes);
      }
    }

    if (Array.isArray(retain)) {
      const keep = new Set(retain.map(inputKey));
      for (const [url, bytes] of supplied) if (keep.has(url)) retained.set(url, bytes);
      for (const url of [...retained.keys()]) if (!keep.has(url)) retained.delete(url);
    }
  }

  function suppliedBytes(url) {
    const key = inputKey(url);
    return supplied.get(key) || retained.get(key) || null;
  }

  function retainedUrls() {
    return [...retained.keys()];
  }

  // the supplied inputs whose url starts with one of the prefixes, as [url, bytes]
  function suppliedEntries(prefixes) {
    const keys = prefixes.map((prefix) => inputKey(prefix));
    return [...supplied.entries()].filter(([url]) => keys.some((key) => url.startsWith(key)));
  }

  async function fetchJson(url) {
    const bytes = suppliedBytes(url);
    if (bytes) return JSON.parse(new TextDecoder().decode(bytes));

    const response = await fetch(fetchUrl(url), { cache: "force-cache" });

    if (!response.ok)
      throw new Error(`${url} fetch failed: ${response.status}`);

    return response.json();
  }

  async function fetchBytes(url) {
    const bytes = suppliedBytes(url);
    if (bytes) return { bytes, ms: 0, source: "supplied" };

    const started = performance.now();
    const response = await fetch(fetchUrl(url), { cache: "force-cache" });

    if (!response.ok)
      throw new Error(`${url} fetch failed: ${response.status}`);

    return {
      bytes: new Uint8Array(await response.arrayBuffer()),
      ms: performance.now() - started,
    };
  }

  async function fetchText(url) {
    const bytes = suppliedBytes(url);
    if (bytes) return { text: new TextDecoder().decode(bytes), ms: 0, source: "supplied" };

    const started = performance.now();
    const response = await fetch(fetchUrl(url), { cache: "force-cache" });

    if (!response.ok)
      throw new Error(`${url} fetch failed: ${response.status}`);

    return { text: await response.text(), ms: performance.now() - started };
  }

  function requestModelId(job) {
    return job && (job.modelId || (job.model && job.model.id));
  }

  function legacyPlotLabel(resolved) {
    const fallback = String(resolved && resolved.modelId || "model");
    const source = resolved && resolved.diagnostics && resolved.diagnostics.label || fallback;

    const label = String(source)
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^A-Za-z0-9_.+\-\s]/g, " ")
      .trim()
      .replace(/\s+/g, "~")
      .slice(0, 80);

    return label || fallback;
  }

  function usesOnlySessionModel(job, sessionModel) {
    if (!sessionModel || typeof sessionModel.id !== "string")
      return false;

    const panels = job && Array.isArray(job.panels) ? job.panels : null;

    return panels
      ? panels.length > 0 && panels.every((panel) => panel.modelId === sessionModel.id)
      : requestModelId(job) === sessionModel.id;
  }

  function sessionResolvedInput(config, request) {
    // Session inputs cross the worker boundary, so repeat the validation the app already did.
    const session = config && config.sessionModel;

    if (!session || request.modelId !== session.id) return null;

    if (
      session.source !== "session-upload" ||
      session.scientificStatus !== "unproven" ||
      !/^session-model-[1-9][0-9]*$/.test(session.id)
    ) {
      throw new Error("invalid session model identity");
    }

    const mode = request.mode;
    const input = session.modes && session.modes[mode];

    if (
      !input ||
      !input.file ||
      typeof input.file.arrayBuffer !== "function" ||
      !Number.isFinite(input.file.size) || input.file.size <= 0 || input.file.size > 512 * 1024 * 1024
    ) {
      throw new Error(`session model has no validated ${mode} input`);
    }

    const product = request.product || {};
    const productType = product.legacyType || product.type;
    const capabilities = input.capabilities || {};
    const expectedCapabilities = session.classification === "P" || session.classification === "S"
      ? { products: ["data"], waves: [session.classification] }
      : session.classification === "votemap" ? { products: ["votemap"], waves: [] } : null;

    if (
      !expectedCapabilities ||
      JSON.stringify(capabilities.products) !== JSON.stringify(expectedCapabilities.products) ||
      JSON.stringify(capabilities.waves) !== JSON.stringify(expectedCapabilities.waves)
    ) {
      throw new Error("session model classification and capabilities do not match");
    }

    if (!Array.isArray(capabilities.products) || !capabilities.products.includes(productType)) {
      throw new Error(`session model does not support ${String(productType)} in ${mode} mode`);
    }

    if (
      product.wave != null &&
      (!Array.isArray(capabilities.waves) || !capabilities.waves.includes(product.wave))
    ) {
      throw new Error(`session model does not support ${String(product.wave)}-wave data`);
    }

    if (
      !VirtualPaths.isUnder(input.modelVirtualPath, `/models/session/${session.id}/`) ||
      input.metadataVirtualPath !== `/work/Tomo_plot/F.files_Web/f.${session.id}` ||
      typeof input.metadataText !== "string" ||
      input.metadataText.length > 4096 ||
      !Array.isArray(input.d3intHeader) ||
      input.d3intHeader.length !== 2 ||
      input.d3intHeader.some((line) => typeof line !== "string" || !line || line.length > 4096)
    ) {
      throw new Error(`session model ${mode} metadata is invalid`);
    }

    if (session.classification === "votemap") {
      const rendering = input.voteRendering;
      const range = rendering && rendering.range;
      const bins = rendering && rendering.bins;

      if (
        !range || !Number.isInteger(range.min) || !Number.isInteger(range.max) ||
        range.min < 1 || range.max > 14 || range.max < range.min ||
        !Array.isArray(bins) || bins.length !== range.max - range.min + 1 ||
        bins.some((bin, index) => !bin || bin.value !== range.min + index || typeof bin.label !== "string")
      ) {
        throw new Error("session vote-map rendering metadata is invalid");
      }
    }

    const scientific = session.classification === "votemap"
      ? {
        scientificStatus: "unproven",
        source: "session-upload",
        voteComposition: "session",
        voteRendering: input.voteRendering,
      }
      : { scientificStatus: "unproven", source: "session-upload" };

    const voteMap = session.classification === "votemap"
      ? VoteMapMetadata.describe(scientific)
      : null;

    if (session.classification === "votemap" && !voteMap) {
      throw new Error("session vote-map rendering metadata is invalid");
    }

    const topography = session.topography;
    if (mode === "slice" &&
      (!topography || typeof topography.url !== "string" || topography.virtualPath !== "/models/topo4c.bin")) {
      throw new Error("session model topography input is invalid");
    }

    return {
      requestedModelId: session.id,
      modelId: session.id,
      mode,
      product,
      capabilities,
      scientific,
      voteMap,
      model: {
        id: session.id,
        dataType: productType,
        mapMode: "map",
        // Sentinel URLs describe the source but are never fetched.
        url: `session-file:${session.id}/${mode}`,
        virtualPath: input.modelVirtualPath,
        metadataUrl: `session-metadata:${session.id}/${mode}`,
        metadataVirtualPath: input.metadataVirtualPath,
        d3intHeader: input.d3intHeader,
        depthRangeKm: input.depthRangeKm || null,
        layerBounds: mode === "layer" ? (input.layerBounds || null) : null,
      },
      topography: mode === "slice" ? topography : null,
      expected: null,
      sessionInput: input,
      diagnostics: {
        label: String(session.label || "eigen model").slice(0, 120),
        plotLabel: legacyPlotLabel({ modelId: session.id, diagnostics: { label: session.label } }),
        classification: session.classification,
        source: "session-upload",
        scientificStatus: "unproven",
      },
    };
  }

  function create({ postProgress, assertNotCancelled }) {
    function resolveModelInput(config, resolver, request) {

      const session = sessionResolvedInput(config, request);

      if (session) return session;
      if (!resolver) throw new Error(`unknown model id: ${String(request.modelId)}`);

      return resolver.resolveModelInput(request);
    }

    async function readModelInput(resolved, run) {
      if (!resolved.sessionInput) return fetchBytes(resolved.model.url);
      if (!run.sessionFileReads) run.sessionFileReads = new Map();

      const file = resolved.sessionInput.file;
      const cached = run.sessionFileReads.get(file);

      // Panels may reference the same File repeatedly; read it once per worker run.
      if (cached)
        return { bytes: await cached, ms: 0, source: "session-file", cacheHit: true };

      postProgress("read-session-model");

      const started = performance.now();
      const read = Promise.resolve().then(async () => {
        assertNotCancelled(run);
        const bytes = new Uint8Array(await file.arrayBuffer());
        assertNotCancelled(run);
        if (bytes.byteLength !== file.size) {
          throw new Error("session model file read returned an unexpected byte count");
        }
        return bytes;
      });

      run.sessionFileReads.set(file, read);

      try {
        return { bytes: await read, ms: performance.now() - started, source: "session-file", cacheHit: false };
      } catch (error) {
        run.sessionFileReads.delete(file);
        throw error;
      }
    }

    function readMetadataInput(resolved) {
      if (resolved.sessionInput) {
        return { text: resolved.sessionInput.metadataText, ms: 0, source: "session-generated" };
      }

      return resolved.model.metadataUrl
        ? fetchText(resolved.model.metadataUrl)
        : { text: null, ms: 0 };
    }

    return {
      fetchBytes,
      fetchJson,
      legacyPlotLabel,
      readMetadataInput,
      readModelInput,
      resolveModelInput,
      retainedUrls,
      suppliedBytes,
      suppliedEntries,
      useSuppliedInputs,
      usesOnlySessionModel,
    };
  }

  global.TomoBrowserWorkerInputs = { create };
})(self);
