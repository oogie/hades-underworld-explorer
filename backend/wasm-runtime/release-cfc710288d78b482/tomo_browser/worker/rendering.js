"use strict";

// contains Wasm/MEMFS rendering primitives, orchestration and progress stay in the main worker.
(function exposeRenderingWorker(global) {
  const Contract = global.TomoPipelineJobContract;
  const TemperatureConverter = global.TomoTemperatureConverter;
  const PostscriptValidation = global.TomoPostscriptValidation;
  const { moduleLocateFile, moduleOptions, registerRuntimeFiles, runtimeUrl, compiledModule } = global.TomoBrowserWorkerUtilities;

  function isTemperatureProduct(product) {
    return Boolean(product && product.type === "temperature" && ["P", "S"].includes(product.wave));
  }

  function create({ fetchBytes, suppliedEntries }) {
    let scriptsLoaded = false;   // importScripts once per worker; the factories are stateless

    async function temperatureScale(moduleUrls) {
      // cache the immutable scale table promise across panels within this worker.
      if (!moduleUrls.temperatureScale) {
        moduleUrls.temperatureScale = fetchBytes(moduleUrls.temperatureScaleUrl).then((result) => result.bytes);
      }

      return moduleUrls.temperatureScale;
    }

    async function convertTemperature(moduleUrls, velocityData, product, depthKm) {
      if (!isTemperatureProduct(product))
        return null;

      if (typeof global.createTemperatureConverterModule !== "function") {
        throw new Error("temperature converter module did not load");
      }

      const options = await moduleOptions(moduleUrls.temperatureBaseUrl, "temperature_converter.wasm");

      return TemperatureConverter.convert(
        (converterOptions) => global.createTemperatureConverterModule({ ...converterOptions, ...options }),
        moduleUrls.temperatureBaseUrl,
        await temperatureScale(moduleUrls),
        velocityData,
        product,
        depthKm,
      );
    }

    // One d3int instance can serve several runs in a row (runtime/node/check_d3int_reuse_node.js proves
    // the output byte-identical): with `session` ({ module, files }) the instance and its input files
    // stay between calls, so a slice (section, then bathymetry) or a whole batch declares one d3int
    // memory (~720 MB) and copies each input into MEMFS once; on iOS a second instance runs out of
    // memory. The caller drops the session when done; a failed call drops it too, so the next call
    // starts fresh.
    async function d3intModule(createD3intModule, baseUrl, session) {
      if (session && session.module) return session.module;
      const module = await createD3intModule(await moduleOptions(baseUrl, "d3int_browser.wasm"));
      if (session) { session.module = module; session.files = new Map(); }
      return module;
    }

    function ensureDir(module, dir) {
      if (!module.FS.analyzePath(dir).exists) module.FS.mkdirTree(dir);
    }

    async function runD3int(createD3intModule, baseUrl, virtualInput, inputBytes, args, outputPath, session = null) {
      const module = await d3intModule(createD3intModule, baseUrl, session);

      ensureDir(module, virtualInput.slice(0, virtualInput.lastIndexOf("/")) || "/models");
      ensureDir(module, "/out");
      // in a session the input stays for the next call; written again only when the bytes differ
      if (!session || session.files.get(virtualInput) !== inputBytes) {
        module.FS.writeFile(virtualInput, inputBytes);
        if (session) session.files.set(virtualInput, inputBytes);
      }
      try {
        module.callMain([...args]);   // callMain inserts argv[0] into the array it is given
        if (typeof module._fflush === "function") module._fflush(0);   // the wasm runtime never exits (noExitRuntime), so the stdio buffer of the output file is flushed here

        return module.FS.readFile(outputPath);   // a copy: the file itself leaves MEMFS below
      } catch (error) {
        if (session) { session.module = null; session.files = new Map(); }
        throw error;
      } finally {
        // MEMFS lives outside the wasm memory; what is not needed again leaves with the call
        for (const file of session ? [outputPath] : [virtualInput, outputPath]) {
          try { module.FS.unlink(file); } catch (error) { /* never written */ }
        }
      }
    }

    async function runArcD3int(createD3intModule, baseUrl, modelPath, modelBytes, arc, args, outputPath) {
      const module = await createD3intModule(await moduleOptions(baseUrl, "d3int_browser.wasm"));

      module.FS.mkdirTree(modelPath.slice(0, modelPath.lastIndexOf("/")) || "/models");
      module.FS.mkdir("/input");
      module.FS.mkdir("/out");
      module.FS.writeFile(modelPath, modelBytes);
      module.FS.writeFile("/input/arc", arc);
      module.callMain(args);
      if (typeof module._fflush === "function") module._fflush(0);   // the wasm runtime never exits (noExitRuntime), so the stdio buffer of the output file is flushed here

      return module.FS.readFile(outputPath);
    }

    function findPostscript(module, requestedOutput) {
      let bytes;

      if (module.FS.analyzePath(requestedOutput).exists) {
        bytes = module.FS.readFile(requestedOutput);
      }
      else {
        const generated = module.FS.readdir("/work/P/tmp")
          .filter((name) => /^p_[0-9][0-9]_[0-9][0-9]_[0-9][0-9]$/.test(name))
          .sort();
        if (!generated.length) throw new Error("P/EPS did not produce a PostScript output");
        bytes = module.FS.readFile(`/work/P/tmp/${generated[generated.length - 1]}`);
      }

      // tiny map windows can still produce healthy PostScript below 64 KiB.
      return PostscriptValidation.assertHealthy(bytes, 8192);
    }

    function legacyModelId(job) {
      if (job.product.type === "votemap" && /^session-model-[1-9][0-9]*$/.test(job.model.id)) {
        return job.plot.contourMax <= 7 ? "P_Votes" : "P+S_Votes";
      }

      return job.model.id;
    }

    function installModelMetadata(module, model, metadataText, runtimeId) {
      if (!metadataText) return;

      module.FS.writeFile(model.metadataVirtualPath, metadataText);

      if (runtimeId !== model.id) {
        module.FS.writeFile(`/work/Tomo_plot/F.files_Web/f.${runtimeId}`, metadataText);
      }
    }

    // keep older packaged P runtimes compatible with the fixed votemap script.
    function installVoteContourCompatibility(module) {
      const path = "/work/Tomo_plot/Slices_Wasm/s.MAIN2";
      const original = module.FS.readFile(path, { encoding: "utf8" });
      const left = "           CNT_L($i:$j)=$Vote_min";
      const right = "           CNT_R($i:$j)=$Vote_max";

      if (original.includes(left) && original.includes(right))
        return;

      const marker = "           echo ...  Votemap limits: $Vote_min  $Vote_max";

      if (!original.includes(marker))
        throw new Error("P slice votemap contour setup could not be installed");

      module.FS.writeFile(path, original.replace(marker, `${left}\n${right}\n${marker}`));
    }

    function installPresentationOverrides(module, job) {
      const initPath = job.mode === "layer"
        ? "/work/Tomo_plot/Layers_Wasm/cf_init_layer"
        : "/work/P/tmp/cf_init_slice";
      const overridePath = "/work/P/tmp/cf_presentation_overrides";

      if (!module.FS.analyzePath(initPath).exists) {
        throw new Error(`P initialization file is missing: ${initPath}`);
      }

      const original = module.FS.readFile(initPath, { encoding: "utf8" });

      module.FS.writeFile(overridePath, Contract.presentationInitFile(job));
      module.FS.writeFile(initPath, `${original}\ncf ${overridePath}\n`);
    }

    async function runSliceP(createPModule, baseUrl, vData, tData, voteData, vBathy, job, metadataText, modelLabel) {
      const { slice, model, plot } = job;
      const outputPath = "/work/P/tmp/tomo_pipeline.ps";
      const runtimeId = legacyModelId(job);

      const pArgs = [
        outputPath, "-f", "/work/Tomo_plot/Slices_Wasm/s.MAIN2", "-s", "-F", "/work/P/tmp/cf_init_slice",
        "-Z", String(slice.zMin), String(slice.zMax),
        "-ga", Contract.fmt(slice.x1, 2), Contract.fmt(slice.y1, 2), Contract.fmt(slice.azimuth, 2), Contract.fmt(slice.distance, 2),
        model.dataType, runtimeId, model.mapMode,
        "-C", Contract.fmt(plot.contourMin, 2), Contract.fmt(plot.contourMax, 2),
        plot.legend ? "-leg" : "-no_leg",
      ];

      const module = await createPModule({
        ...(await moduleOptions(baseUrl, "p_runtime_module.wasm")),
        tomoVData: voteData ? undefined : vData,
        tomoTData: tData || undefined,
        tomoVoteData: voteData || undefined,
        tomoVBathy: vBathy,
        // the module itself only writes panels/v.bathy.shared; the slice adapter (s.d3l) reads panels/v.bathy.1.1
        tomoFiles: vBathy ? { "/work/P/tmp/panels/v.bathy.1.1": vBathy } : undefined,
        tomoModelLabel: modelLabel,
        tomoD3intCoordinateLine: Contract.d3intCoordinateLine(slice),
        tomoD3intHeader: model.d3intHeader,
        tomoRuntimeConfig: job.runtimeConfig,
      });

      installModelMetadata(module, model, metadataText, runtimeId);

      if (voteData)
        installVoteContourCompatibility(module);

      installPresentationOverrides(module, job);
      module.callMain(pArgs);
      if (typeof module._fflush === "function") module._fflush(0);   // the wasm runtime never exits (noExitRuntime), so the stdio buffer of the output file is flushed here

      return findPostscript(module, outputPath);
    }

    function installArcMapOverlay(module) {
      const main = "/work/Tomo_plot/Slices_Wasm/s.MAIN2";
      const source = module.FS.readFile(main, { encoding: "utf8" });
      const mapCall = "cf $TOMO_SLI/s.map";
      const index = source.indexOf(mapCall);

      if (index < 0)
        throw new Error("P slice main is missing its map command");

      const overlay = `${mapCall}\n      cf /work/P/tmp/cf_arc_profile_slice /work/P/tmp/arc_intpol_P\n      cf /work/P/tmp/arc_ticks`;

      module.FS.writeFile(main, source.slice(0, index) + overlay + source.slice(index + mapCall.length));
    }

    async function runArcP(createPModule, baseUrl, vData, tData, voteData, vBathy, job, metadataText, prep, modelLabel) {
      const outputPath = "/work/P/tmp/tomo_arc_pipeline.ps";
      const runtimeId = legacyModelId(job);

      const pArgs = [
        outputPath, "-f", "/work/Tomo_plot/Slices_Wasm/s.MAIN2", "-s", "-F", "/work/P/tmp/cf_init_slice",
        "-Z", Contract.fmt(job.slice.zMin, 0), Contract.fmt(job.slice.zMax, 0),
        "-ga", Contract.fmt(job.slice.x1, 2), Contract.fmt(job.slice.y1, 2), Contract.fmt(job.slice.azimuth, 2), Contract.fmt(job.slice.distance, 2),
        job.model.dataType, runtimeId, job.model.mapMode,
        "-C", Contract.fmt(job.plot.contourMin, 2), Contract.fmt(job.plot.contourMax, 2),
        job.plot.legend ? "-leg" : "-no_leg",
      ];

      const module = await createPModule({
        ...(await moduleOptions(baseUrl, "p_runtime_module.wasm")),
        tomoVData: voteData ? undefined : vData,
        tomoTData: tData || undefined,
        tomoVoteData: voteData || undefined,
        tomoVBathy: vBathy,
        // the module itself only writes panels/v.bathy.shared; the slice adapter (s.d3l) reads panels/v.bathy.1.1
        tomoFiles: vBathy ? { "/work/P/tmp/panels/v.bathy.1.1": vBathy } : undefined,
        tomoModelLabel: modelLabel,
        tomoD3intCoordinateLine: Contract.d3intCoordinateLine(job.slice),
        tomoD3intHeader: job.model.d3intHeader,
        tomoRuntimeConfig: job.runtimeConfig,
      });

      installModelMetadata(module, job.model, metadataText, runtimeId);

      if (voteData)
        installVoteContourCompatibility(module);

      installPresentationOverrides(module, job);

      const profilePath = "/work/Tomo_plot/Slices_Wasm/cf_arc_profile_slice";
      const arcProfile = module.FS.readFile(profilePath, { encoding: "utf8" })
        .replace("mp -1 $arc_col 1 1 $arc_line 1 ", "geomap\nmp -1 $arc_col 1 1 $arc_line 1 ")
        .replace("ma $1", "ma $1\np");

      module.FS.writeFile("/work/P/tmp/arc_intpol_P", prep.arc);
      module.FS.writeFile("/work/P/tmp/arc_ticks", `geomap\n${new TextDecoder().decode(prep.ticks)}\np\n`);
      module.FS.writeFile("/work/P/tmp/cf_arc_profile_slice", arcProfile);

      installArcMapOverlay(module);
      module.callMain(pArgs);
      if (typeof module._fflush === "function") module._fflush(0);   // the wasm runtime never exits (noExitRuntime), so the stdio buffer of the output file is flushed here

      return findPostscript(module, outputPath);
    }

    function installLayerModelLabel(module, modelLabel) {
      const path = "/work/Tomo_plot/Layers_Wasm/l.d3l";

      if (!module.FS.analyzePath(path).exists)
        throw new Error("P layer model-label file is missing");

      const original = module.FS.readFile(path, { encoding: "utf8" });
      const patched = original.replace(/^\s*label=\$\{modl\(\$1\)\}\s*$/m, `label=${modelLabel}`);

      if (patched === original)
        throw new Error("P layer model label could not be installed");

      module.FS.writeFile(path, patched);
    }

    async function runLayerP(createPModule, baseUrl, vData, tData, voteData, job, metadataText, modelLabel) {
      const { layer, model, plot } = job;
      const outputPath = "/work/P/tmp/tomo_layer_pipeline.ps";
      const runtimeId = legacyModelId(job);

      const pArgs = [
        outputPath, "-f", "/work/P/tmp/p_layer_paths.p", "/work/Tomo_plot/Layers_Wasm/l.MAIN",
        "-s", "-F", "/work/Tomo_plot/Layers_Wasm/cf_init_layer", "-gdr",
        Contract.fmt(layer.xazp, 2), Contract.fmt(layer.yazp, 2), Contract.fmt(layer.azp, 2),
        Contract.fmt(layer.x1, 2), Contract.fmt(layer.y1, 2), Contract.fmt(layer.x2, 2), Contract.fmt(layer.y2, 2),
        "NEXT", "1", "1", Contract.fmt(layer.depth, 0),
        "-C", Contract.fmt(plot.contourMin, 1), Contract.fmt(plot.contourMax, 1),
        model.dataType, runtimeId, "T", plot.legend ? "T" : "F", "NEXT", "END",
      ];

      const module = await createPModule({
        ...(await moduleOptions(baseUrl, "p_runtime_module.wasm")),
        tomoVData: voteData ? undefined : vData,
        tomoTData: tData || undefined,
        tomoVoteData: voteData || undefined,
        tomoRuntimeConfig: job.runtimeConfig,
      });

      installModelMetadata(module, model, metadataText, runtimeId);
      installLayerModelLabel(module, modelLabel);
      installPresentationOverrides(module, job);

      module.callMain(pArgs);
      if (typeof module._fflush === "function") module._fflush(0);   // the wasm runtime never exits (noExitRuntime), so the stdio buffer of the output file is flushed here

      return findPostscript(module, outputPath);
    }

    function scriptUrls(config) {
      const d3intScriptUrl = config.d3intScriptUrl || "d3int_browser.js";
      const pScriptUrl = config.pScriptUrl || "p_runtime_module.js";
      const temperatureScriptUrl = config.temperatureConverterScriptUrl ||
        pScriptUrl.replace(/[^/]*$/, "temperature_converter.js");

      return {
        d3intScriptUrl, pScriptUrl, temperatureScriptUrl,
        d3intBaseUrl: d3intScriptUrl.replace(/[^/]*$/, ""),
        pBaseUrl: pScriptUrl.replace(/[^/]*$/, ""),
        temperatureBaseUrl: temperatureScriptUrl.replace(/[^/]*$/, ""),
        temperatureScaleUrl: config.temperatureScaleUrl ||
          temperatureScriptUrl.replace(/[^/]*$/, "temperature_scaling_table.txt"),
      };
    }

    // Runtime artifacts the app supplied with this run (config.inputs under the script directories)
    // move into the worker's registry, where they outlive the run (see utilities.js).
    function adoptSuppliedRuntime(config) {
      if (typeof suppliedEntries !== "function") return;
      const urls = scriptUrls(config);
      registerRuntimeFiles(suppliedEntries([urls.d3intBaseUrl, urls.pBaseUrl, urls.temperatureBaseUrl]));
    }

    async function loadScripts(config) {
      const urls = scriptUrls(config);
      adoptSuppliedRuntime(config);

      if (!scriptsLoaded) {
        importScripts(runtimeUrl(urls.d3intScriptUrl), runtimeUrl(urls.pScriptUrl), runtimeUrl(urls.temperatureScriptUrl));
        scriptsLoaded = true;
      }

      const { d3intBaseUrl, pBaseUrl, temperatureBaseUrl, temperatureScaleUrl } = urls;
      return { d3intBaseUrl, pBaseUrl, temperatureBaseUrl, temperatureScaleUrl };
    }

    // The "prepare" operation: scripts imported and every wasm binary compiled, so the first run
    // starts without waiting for either.
    async function warmUp(config) {
      const urls = await loadScripts(config);
      await Promise.all([
        compiledModule(`${urls.d3intBaseUrl}d3int_browser.wasm`),
        compiledModule(`${urls.pBaseUrl}p_runtime_module.wasm`),
        compiledModule(`${urls.temperatureBaseUrl}temperature_converter.wasm`),
      ]);
    }

    return {
      adoptSuppliedRuntime,
      convertTemperature,
      findPostscript,
      installPresentationOverrides,
      installVoteContourCompatibility,
      isTemperatureProduct,
      loadScripts,
      moduleLocateFile,
      moduleOptions,
      runArcD3int,
      runArcP,
      runD3int,
      runLayerP,
      runSliceP,
      warmUp,
    };
  }

  global.TomoBrowserWorkerRendering = { create };
})(self);
