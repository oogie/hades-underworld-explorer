(function initTomoWasmBackendClient(root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(require("./protocol.js"));
    return;
  }
  root.TomoWasmBackendClient = factory(root.TomoWasmBackendProtocol);
}(typeof self !== "undefined" ? self : this, function createTomoWasmBackendClient(Protocol) {
  "use strict";

  // One worker serves the requests of a client in a row: it keeps the imported runtime scripts and
  // compiled wasm between runs, while every run gets fresh module instances inside the worker. A
  // cancellation, a browser-level error or a protocol mismatch replaces the worker: terminating is
  // the only reliable interruption of synchronous Wasm, and after that its state is unknown.
  if (!Protocol) throw new Error("TomoWasmBackendProtocol is required");

  function abortError(reason) {
    const error = new Error(reason || "backend run aborted");
    error.name = "AbortError";

    return error;
  }

  function artifact(buffer, name, frame) {
    return {
      name,
      kind: "postscript",
      mediaType: "application/postscript",
      ...(frame === undefined ? {} : { frame }),
      bytes: new Uint8Array(buffer),
    };
  }

  function artifactsFrom(message) {
    if (message.postscript)
      return [artifact(message.postscript, "plot.ps")];

    const frames = message.result && Array.isArray(message.result.frames) ? message.result.frames : [];

    return frames.flatMap((entry, index) => entry && entry.postscript
      ? [artifact(entry.postscript, `frame-${String(index + 1).padStart(4, "0")}.ps`, index + 1)]
      : []);
  }

  function create(options) {
    const settings = options || {};
    const WorkerConstructor = settings.Worker || (typeof Worker === "function" ? Worker : null);

    if (!WorkerConstructor)
      throw new Error("browser Worker is unavailable");

    const workerUrl = settings.workerUrl || "tomo_browser_pipeline_worker.js";
    let nextId = 0;
    let active = null;
    let worker = null;
    let generation = 0;   // counts the workers created; lets callers see whether they talk to a new one

    function acquireWorker() {
      if (!worker) {
        worker = new WorkerConstructor(workerUrl, settings.workerOptions);
        generation += 1;
      }

      return worker;
    }

    function dispose(instance) {
      instance.terminate();

      if (worker === instance)
        worker = null;
    }

    function start(type, config, hooks) {
      if (active)
        throw new Error("backend pipeline is already running");

      const callbacks = hooks || {};
      const id = ++nextId;
      const instance = acquireWorker();
      let settled = false;
      let rejectPromise;
      let abortListener = null;

      const handle = {
        id,
        worker: instance,
        promise: null,
        cancel(reason) {
          if (settled) return;
          // Send the cooperative message for runtimes that can observe it, then
          // terminate for a guaranteed interruption of synchronous Wasm.
          try { instance.postMessage(Protocol.cancel(id)); } catch (error) { }
          dispose(instance);
          settle();
          rejectPromise(abortError(reason));
        },
        // Ends an unfinished request; a finished one leaves the worker in place for the next.
        terminate() {
          if (!settled) handle.cancel("backend worker terminated");
        },
      };

      function settle() {
        if (settled) return;

        settled = true;
        instance.onmessage = null;
        instance.onerror = null;

        if (callbacks.signal && abortListener)
          callbacks.signal.removeEventListener("abort", abortListener);

        if (active === handle)
          active = null;
      }

      handle.promise = new Promise((resolve, reject) => {
        rejectPromise = reject;

        instance.onmessage = (event) => {
          let message;

          try {
            message = Protocol.assertMessage(event.data, id);
          } catch (error) {
            dispose(instance);
            settle();
            reject(error);
            return;
          }

          if (message.type === "progress") {
            if (callbacks.onProgress)
              callbacks.onProgress(message);

            return;
          }

          if (message.type === "batch-progress") {
            if (callbacks.onBatchProgress)
              callbacks.onBatchProgress(message);

            return;
          }

          if (message.type === "error") {
            // a structured error comes from a pipeline that cleaned up after itself: the worker stays.
            settle();
            reject(new Error(message.error || "backend worker failed"));

            return;
          }
          if (!Protocol.isTerminal(message.type)) return;
          settle();
          resolve({ ...message, artifacts: artifactsFrom(message) });
        };

        instance.onerror = (event) => {
          if (event && typeof event.preventDefault === "function")
            event.preventDefault();

          dispose(instance);
          settle();

          reject(event && (event.error || event.message)
            ? (event.error instanceof Error ? event.error : new Error(String(event.message || event.error)))
            : new Error("backend worker failed to start"));
        };
      });

      active = handle;

      if (callbacks.signal) {
        abortListener = () => handle.cancel(callbacks.signal.reason && String(callbacks.signal.reason));

        if (callbacks.signal.aborted) {
          handle.cancel(callbacks.signal.reason && String(callbacks.signal.reason));

          return handle;
        }

        callbacks.signal.addEventListener("abort", abortListener, { once: true });
      }
      // hooks.transfer: ArrayBuffers (for example supplied model inputs) moved to the worker instead of copied.
      instance.postMessage(Protocol.request(type, id, config), Array.isArray(callbacks.transfer) ? callbacks.transfer : []);

      return handle;
    }

    // Ends the active request and drops the idle worker; the next request starts a new one.
    function terminate() {
      if (active)
        active.cancel("backend client terminated");

      if (worker)
        dispose(worker);
    }

    return {
      start,
      terminate,
      get active() { return active; },
      get hasWorker() { return worker !== null; },
      get generation() { return generation; },
    };
  }

  return { create, artifactsFrom };
}));
