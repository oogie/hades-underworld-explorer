"use strict";

// Small worker-safe helpers shared by modules loaded through importScripts.
//
// The runtime registry lives for the lifetime of the worker, which serves many runs: artifacts that
// the app hands over (config.inputs under the artifact base) are kept as blob urls, and every wasm
// binary is compiled once. Each run still creates fresh Emscripten module instances (own memory,
// own MEMFS), so nothing of a previous run reaches the next one; only immutable code and bytes stay.
(function exposeWorkerUtilities(global) {
  const runtimeFiles = new Map();   // absolute url -> blob url
  const compiled = new Map();       // absolute url -> Promise<WebAssembly.Module>
  const MIME = { js: "text/javascript", wasm: "application/wasm" };
  const recent = [];                // stdout/stderr lines of the modules of the current run, capped
  const RECENT_MAX = 300;

  function absolute(url) {
    try { return new URL(String(url), global.location ? global.location.href : undefined).href; }
    catch { return String(url); }
  }

  function withSlash(baseUrl) {
    return String(baseUrl || "").replace(/\/?$/, "/");
  }

  class TomoBrowserWorkerUtilities {
    // entries: iterable of [url, bytes]. A url that is already registered keeps its blob: the bytes of
    // a release never change, and its blob url may already have been imported.
    static registerRuntimeFiles(entries) {
      for (const [url, bytes] of entries) {
        const key = absolute(url);
        if (runtimeFiles.has(key)) continue;
        const extension = key.replace(/[?#].*$/, "").split(".").pop();
        runtimeFiles.set(key, URL.createObjectURL(new Blob([bytes], { type: MIME[extension] || "application/octet-stream" })));
      }
    }

    static hasRuntimeFile(url) {
      return runtimeFiles.has(absolute(url));
    }

    // Where to load an artifact from: its blob url when supplied, otherwise the url itself.
    static runtimeUrl(url) {
      return runtimeFiles.get(absolute(url)) || String(url);
    }

    static moduleLocateFile(baseUrl) {
      // Emscripten calls this for sibling .wasm and data artifacts.
      const prefix = withSlash(baseUrl);
      return (file) => TomoBrowserWorkerUtilities.runtimeUrl(`${prefix}${file}`);
    }

    // The compiled module of a wasm binary, compiled once per worker.
    static compiledModule(url) {
      const key = absolute(url);
      if (!compiled.has(key)) {
        const pending = fetch(TomoBrowserWorkerUtilities.runtimeUrl(url))
          .then((response) => {
            if (!response.ok) throw new Error(`${url} fetch failed: ${response.status}`);
            return response.arrayBuffer();
          })
          .then((bytes) => WebAssembly.compile(bytes));
        compiled.set(key, pending);
        pending.catch(() => compiled.delete(key));   // a failed compile is retried by the next run
      }
      return compiled.get(key);
    }

    // Options for an Emscripten module factory: artifacts from the registry, and the wasm binary
    // instantiated from the compiled module instead of being fetched and compiled again.
    static async moduleOptions(baseUrl, wasmFile) {
      const module = await TomoBrowserWorkerUtilities.compiledModule(`${withSlash(baseUrl)}${wasmFile}`);
      return {
        locateFile: TomoBrowserWorkerUtilities.moduleLocateFile(baseUrl),
        instantiateWasm(imports, onInstance) {
          WebAssembly.instantiate(module, imports).then(onInstance, (error) => {
            // the factory only knows a success callback; surfacing the error as an uncaught one
            // ends the run through the worker's error handler instead of hanging it
            setTimeout(() => { throw error; });
          });
          return {};
        },
        noInitialRun: true,
        // the programs narrate every step on stdout/stderr; that goes to the verbose console level,
        // and the tail is kept for the error report of a failed run (recentOutput)
        print: TomoBrowserWorkerUtilities.noteOutput,
        printErr: TomoBrowserWorkerUtilities.noteOutput,
      };
    }

    static noteOutput(line) {
      console.debug(line);
      recent.push(String(line));
      if (recent.length > RECENT_MAX) recent.splice(0, recent.length - RECENT_MAX);
    }

    // The collected program output, and a clean slate for the next run.
    static takeOutput() {
      return recent.splice(0).join("\n");
    }
  }

  global.TomoBrowserWorkerUtilities = TomoBrowserWorkerUtilities;
})(self);
