(function initTomoVirtualPaths(root, factory) {
  const api = factory();

  if (typeof module === "object" && module.exports)
    module.exports = api;
  else root.TomoVirtualPaths = api;

}
  (typeof self !== "undefined" ? self : this, function createVirtualPaths() {
    "use strict";

    //treat MEMFS paths as untrusted even though they never reach the host filesystem.
    class TomoVirtualPaths {
      static isUnder(value, prefix) {
        if (typeof value !== "string" || !value.startsWith(prefix))
          return false;

        //canonical paths prevent a job from escaping its declared virtual subtree.
        if (value.includes("\\") || /[\u0000-\u001f\u007f]/.test(value))
          return false;

        const segments = value.split("/").slice(1);

        return segments.length > 0 && segments.every((segment) => segment && segment !== "." && segment !== "..");
      }

      static assertUnder(value, prefix, label) {
        if (typeof value !== "string" || !value.startsWith(prefix)) {
          throw new Error(`${label} must start with ${prefix}`);
        }

        if (!TomoVirtualPaths.isUnder(value, prefix)) {
          throw new Error(`${label} must be a canonical virtual path without traversal`);
        }
      }
    }

    return TomoVirtualPaths;
  }));
