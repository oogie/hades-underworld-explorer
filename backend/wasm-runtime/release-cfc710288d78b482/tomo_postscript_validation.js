(function initTomoPostscriptValidation(root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
    return;
  }
  root.TomoPostscriptValidation = factory();
}(typeof self !== "undefined" ? self : this, function createPostscriptValidation() {
  "use strict";

  // P can leave a syntactically valid PostScript file behind after a command
  // failure. Treat its well-known diagnostics as a failed render instead.
  const LEGACY_COMMAND_ERROR = /(?:COMMAND ERROR|\bOpen error\b|\bRead error\b|unsupported model data case|data type .* does not match with model)/i;

  function assertHealthy(bytes, minimumBytes) {
    const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const text = new TextDecoder("latin1").decode(data);
    if (!text.startsWith("%!PS-Adobe")) throw new Error("P/EPS output is not PostScript");
    if (minimumBytes && data.length < minimumBytes) {
      throw new Error(`P/EPS output is suspiciously small (${data.length} bytes); refusing a likely blank/error plot`);
    }
    const error = text.match(LEGACY_COMMAND_ERROR);
    if (error) throw new Error(`P/EPS reported a legacy command error: ${error[0]}`);
    return data;
  }

  return { assertHealthy };
}));
