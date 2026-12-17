(function initTomoTemperatureConverter(root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
    return;
  }
  root.TomoTemperatureConverter = factory();
}(typeof self !== "undefined" ? self : this, function createTemperatureConverter() {
  "use strict";

  const SCALE_TABLE_ID = "Vp_Vs_percent_250K";

  function renderType(product) {
    if (!product || product.type !== "temperature" || !["P", "S"].includes(product.wave)) {
      throw new Error("temperature product requires P or S source wave");
    }
    return `${product.wave}temp`;
  }

  async function convert(createModule, moduleBase, scaleBytes, velocityBytes, product, depthKm) {
    const module = await createModule({
      locateFile(file) { return `${String(moduleBase || "").replace(/\/?$/, "/")}${file}`; },
      noInitialRun: true,
    });
    module.FS.mkdir("/input");
    module.FS.mkdir("/output");
    module.FS.writeFile("/input/scale", scaleBytes);
    module.FS.writeFile("/input/v.data", velocityBytes);
    module.callMain([product.wave, String(depthKm), "/input/scale", "/input/v.data", "/output/t.data"]);
    return module.FS.readFile("/output/t.data");
  }

  return { SCALE_TABLE_ID, renderType, convert };
}));
