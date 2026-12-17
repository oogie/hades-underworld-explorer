(function initTomoWasmBackendProtocol(root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
    return;
  }
  root.TomoWasmBackendProtocol = factory();
}(typeof self !== "undefined" ? self : this, function createTomoWasmBackendProtocol() {
  "use strict";

  const VERSION = 1;
  const OPERATIONS = Object.freeze(["run", "run-batch", "run-path-series", "prepare"]);
  const TERMINAL_MESSAGES = Object.freeze(["done", "batch-done", "error"]);

  function positiveRunId(value) {
    const id = Number(value);
    if (!Number.isSafeInteger(id) || id < 1) {
      throw new Error("backend run id must be a positive safe integer");
    }
    return id;
  }

  function operation(value) {
    if (!OPERATIONS.includes(value)) {
      throw new Error(`unsupported backend operation: ${String(value)}`);
    }
    return value;
  }

  function request(type, id, config) {
    return {
      protocolVersion: VERSION,
      type: operation(type),
      id: positiveRunId(id),
      config: config && typeof config === "object" ? config : {},
    };
  }

  function cancel(id) {
    return { protocolVersion: VERSION, type: "cancel", id: positiveRunId(id) };
  }

  function assertMessage(message, expectedId) {
    if (!message || typeof message !== "object") throw new Error("backend worker sent a non-object message");
    if (message.protocolVersion !== VERSION) {
      throw new Error(`backend protocol mismatch: expected ${VERSION}, received ${String(message.protocolVersion)}`);
    }
    if (positiveRunId(message.id) !== positiveRunId(expectedId)) {
      throw new Error(`backend run id mismatch: expected ${expectedId}, received ${String(message.id)}`);
    }
    if (typeof message.type !== "string" || !message.type) throw new Error("backend worker message has no type");
    return message;
  }

  function isTerminal(type) {
    return TERMINAL_MESSAGES.includes(type);
  }

  return { VERSION, OPERATIONS, TERMINAL_MESSAGES, request, cancel, assertMessage, isTerminal };
}));
