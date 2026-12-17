(function initTomoPanelRuntimeCompatibility(root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
    return;
  }
  root.TomoPanelRuntimeCompatibility = factory();
}(typeof self !== "undefined" ? self : this, function createPanelRuntimeCompatibility() {
  "use strict";

  const PANEL_DATA_PATH = "$WASM_PANEL_DATA_FILE";
  const PANEL_BATHY_PATH = "panels/v.bathy.$i.$j";

  function read(module, path) {
    if (!module || !module.FS || !module.FS.analyzePath(path).exists) {
      throw new Error(`panel runtime compatibility file is missing: ${path}`);
    }
    return module.FS.readFile(path, { encoding: "utf8" });
  }

  function write(module, path, text) {
    module.FS.writeFile(path, text);
  }

  function installPanelDataPath(module) {
    const path = "/work/Tomo_plot/Slices_Wasm/s.plot.data";
    const original = read(module, path);
    let patched = original;
    if (!patched.includes(PANEL_DATA_PATH)) {
      patched = patched.replace(/\bv\.data\b/g, PANEL_DATA_PATH);
    }
    if (!patched.includes(PANEL_DATA_PATH)) {
      throw new Error("panel runtime could not install the panel-specific data path");
    }
    if (patched !== original) write(module, path, patched);
    return patched !== original;
  }

  function installPanelTemperaturePath(module) {
    const path = "/work/Tomo_plot/Slices_Wasm/s.plot.temp";
    const original = read(module, path);
    let patched = original;
    if (!patched.includes(PANEL_DATA_PATH)) {
      patched = patched.replace(/\bt\.data\b/g, PANEL_DATA_PATH);
    }
    if (!patched.includes(PANEL_DATA_PATH)) {
      throw new Error("panel runtime could not install the panel-specific temperature path");
    }
    if (patched !== original) write(module, path, patched);
    return patched !== original;
  }

  function installPanelVoteMapPath(module) {
    const path = "/work/Tomo_plot/Slices_Wasm/s.plot.votemap";
    const original = read(module, path);
    let patched = original;
    if (!patched.includes(PANEL_DATA_PATH)) {
      patched = patched.replace(/\bv\.votemap\b/g, PANEL_DATA_PATH);
    }
    if (!patched.includes(PANEL_DATA_PATH)) {
      throw new Error("panel runtime could not install the panel-specific vote-map path");
    }
    if (patched !== original) write(module, path, patched);
    return patched !== original;
  }

  function installPanelBathymetryPath(module) {
    const path = "/work/Tomo_plot/Slices_Wasm/s.map";
    const original = read(module, path);
    let patched = original;
    if (patched.includes("$WASM_PANEL_BATHY_FILE")) {
      patched = patched.replaceAll("$WASM_PANEL_BATHY_FILE", PANEL_BATHY_PATH);
    } else if (!patched.includes(PANEL_BATHY_PATH)) {
      patched = patched.replace(/\bv\.bathy\b/g, PANEL_BATHY_PATH);
    }
    if (!patched.includes(PANEL_BATHY_PATH)) {
      throw new Error("panel runtime could not install the panel-specific bathymetry path");
    }
    if (patched !== original) write(module, path, patched);
    return patched !== original;
  }

  function installPanelLabel(module) {
    const path = "/work/Tomo_plot/Slices_Wasm/s.d3l";
    const original = read(module, path);
    if (original.includes("label=$WASM_MODEL_LABEL")) return false;
    const patched = original.replace(/^\s*label=\$modl\s*$/m, "label=$WASM_MODEL_LABEL");
    if (!patched.includes("label=$WASM_MODEL_LABEL")) {
      throw new Error("panel runtime could not install the panel model label");
    }
    write(module, path, patched);
    return true;
  }

  function installPanelSizing(module) {
    const path = "/work/Tomo_plot/Slices_Wasm/s.pansize";
    const original = read(module, path);
    if (original.includes("WASM_SLICE_XMX") && original.includes("WASM_MODEL_MAX_DEPTH")) {
      return false;
    }
    let patched = original
      .replace(/^\s*parse `\$D3L -c[^\n]*; xmx=\$4\s*$/m, "    xmx=$WASM_SLICE_XMX")
      .replace(/^\s*parse `\$D3L -h \$FILE1 \| sed -n 1p` ; tmp=\$3\s*$/m, "")
      .replace(/^\s*parse `\$D3L -h \$FILE1 \| sed -n 2p`\s*$/m, "")
      .replace("if !$TWO_DEPTHS ymn=$1", "if !$TWO_DEPTHS ymn=$WASM_MODEL_MIN_DEPTH")
      .replaceAll("${$tmp}", "$WASM_MODEL_MAX_DEPTH");
    if (!patched.includes("WASM_SLICE_XMX") || !patched.includes("WASM_MODEL_MAX_DEPTH") ||
        patched.includes("`$D3L -c") || patched.includes("`$D3L -h")) {
      throw new Error("panel runtime could not replace legacy d3int sizing commands");
    }
    write(module, path, patched);
    return true;
  }

  function install(module) {
    return {
      dataPathPatched: installPanelDataPath(module),
      temperaturePathPatched: installPanelTemperaturePath(module),
      voteMapPathPatched: installPanelVoteMapPath(module),
      bathymetryPathPatched: installPanelBathymetryPath(module),
      labelPatched: installPanelLabel(module),
      sizingPatched: installPanelSizing(module),
    };
  }

  return {
    PANEL_BATHY_PATH,
    PANEL_DATA_PATH,
    install,
  };
}));
