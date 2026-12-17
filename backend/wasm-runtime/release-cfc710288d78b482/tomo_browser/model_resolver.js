(function initBrowserModelResolver(root, factory) {

  if (typeof module === "object" && module.exports) {
    module.exports = factory(
      require("../../runtime/shared/tomo_vote_map_metadata.js"),
      require("../../runtime/shared/tomo_model_capabilities.js"),
    );

    return;
  }

  root.TomoBrowserModelResolver = factory(root.TomoVoteMapMetadata, root.TomoModelCapabilities);
}
  (typeof self !== "undefined" ? self : this, function createBrowserModelResolverFactory(VoteMapMetadata, ModelCapabilities) {
    "use strict";

    // capability interpretation is shared with Node. this module only resolves browser URLs.
    if (!ModelCapabilities)
      throw new Error("TomoModelCapabilities is required");

    function joinUrl(baseUrl, relativeUrl) {
      if (!baseUrl) {
        return relativeUrl;
      }
      else {
        return `${String(baseUrl).replace(/\/+$/g, "")}/${String(relativeUrl || "").replace(/^\/+/g, "")}`;
      }
    }

    function browserUrl(inputPart) {
      if (!inputPart) {
        return null;
      }
      else {
        return inputPart.file && inputPart.file.path ? inputPart.file.path : inputPart.url;
      }
    }

    function createResolver(options) {
      const opts = options || {};
      const manifest = opts.manifest;
      const assetBaseUrl = opts.assetBaseUrl || "";

      if (!manifest || !Array.isArray(manifest.models)) {
        throw new Error("browser resolver requires a backend model manifest");
      }

      const byId = new Map();

      for (const entry of manifest.models) {
        byId.set(entry.id, entry);

        if (entry.demoManifest && entry.demoManifest.id) {
          byId.set(entry.demoManifest.id, entry);
        }
      }

      function resolveModelInput(request) {
        const req = typeof request === "string" ? { modelId: request } : (request || {});
        const modelId = req.modelId || req.id;
        const mode = req.mode || "slice";

        if (!modelId) {
          throw new Error("modelId is required");
        }

        if (!["slice", "layer"].includes(mode)) {
          throw new Error(`unsupported mode: ${mode}`);
        }

        const entry = byId.get(modelId);
        if (!entry) {
          throw new Error(`unknown model id: ${modelId}`);
        }

        const input = entry.runtimeInputs && entry.runtimeInputs[mode];
        if (!input) {
          throw new Error(`${entry.id} is not proven for ${mode} mode`);
        }

        const product = ModelCapabilities.requestedProduct(req.product, req.productType);
        const capabilities = ModelCapabilities.modeCapabilities(entry, mode);
        const capabilityProduct = product.legacyType || product.type;

        if (!capabilities || !capabilities.products.includes(capabilityProduct)) {
          throw new Error(`${entry.id} does not support ${product.type} products in ${mode} mode`);
        }

        if (product.wave !== null && !capabilities.waves.includes(product.wave)) {
          throw new Error(`${entry.id} does not support ${product.wave}-wave ${product.type} in ${mode} mode`);
        }

        const resolved = {
          requestedModelId: modelId,
          modelId: entry.id,
          mode,
          product,
          capabilities,
          scientific: entry.scientific || null,
          voteMap: product.type === "votemap" ? VoteMapMetadata.describe(entry.scientific) : null,
          model: {
            id: modelId,
            dataType: product.legacyType || product.type,
            mapMode: "map",
            url: joinUrl(assetBaseUrl, browserUrl(input.model)),
            virtualPath: input.model.virtualPath,
            metadataUrl: joinUrl(assetBaseUrl, browserUrl(input.metadata)),
            metadataVirtualPath: input.metadata.virtualPath,
            d3intHeader: input.d3intHeader,
            depthRangeKm: entry.depthRangeKm || null,
            layerBounds: mode === "layer" ? (entry.layerBounds || null) : null,
          },
          topography: null,
          expected: input.expected || null,
        };

        if (mode === "slice") {
          resolved.topography = {
            url: joinUrl(assetBaseUrl, browserUrl(input.topography)),
            virtualPath: input.topography.virtualPath,
          };
        }

        return resolved;
      }

      function listProvenInputs(mode) {
        return manifest.models
          .filter((entry) => {
            const inputs = entry.runtimeInputs || {};

            return mode ? Boolean(inputs[mode]) : Boolean(inputs.slice || inputs.layer);
          })
          .map((entry) => ({
            id: entry.demoManifest && entry.demoManifest.id ? entry.demoManifest.id : entry.id,
            label: entry.label || entry.id,
            scientific: entry.scientific || null,
            capabilities: Object.fromEntries(["slice", "layer"]
              .map((candidate) => [candidate, ModelCapabilities.modeCapabilities(entry, candidate)])
              .filter(([, capability]) => Boolean(capability))),
            modes: ["slice", "layer"].filter((candidate) => {
              const inputs = entry.runtimeInputs || {};

              return Boolean(inputs[candidate]);
            }),
          }))
          .sort(ModelCapabilities.compareModelEntries);
      }

      function listProducts(request) {
        const req = request || {};
        const modelId = req.modelId || req.id;
        const mode = req.mode || "slice";

        if (!modelId) return [];

        const entry = byId.get(modelId);
        if (!entry)
          throw new Error(`unknown model id: ${modelId}`);

        const capability = ModelCapabilities.modeCapabilities(entry, mode);
        if (!capability) return [];

        const definitions = manifest.productDefinitions || {};
        const labelFor = (type) => {
          const definition = definitions[type];
          return definition ? `${definition.label} (${definition.units})` : type;
        };
        const products = capability.products.map((type) => ({
          type,
          label: labelFor(type),
          waves: [...capability.waves],
        }));

        if (capability.products.includes("data")) {
          for (const wave of capability.waves) {
            products.push({ type: wave, label: labelFor(wave), waves: [wave] });
          }
        }

        return products;
      }

      return {
        manifest,
        resolveModelInput,
        listProvenInputs,
        listProducts,
      };
    }

    return {
      createResolver,
    };
  }));
