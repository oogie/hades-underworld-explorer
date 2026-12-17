(function initTomoModelCapabilities(root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();

    return;
  }
  root.TomoModelCapabilities = factory();
}(typeof self !== "undefined" ? self : this, function createModelCapabilities() {
  "use strict";

  // browser and node resolvers must interpret the same model/product declarations.
  class TomoModelCapabilities {
    static requestedProduct(requested, fallbackType) {
      const product = requested && typeof requested === "object" ? requested : {};
      const selectedType = product.type || fallbackType || "data";

      if (selectedType === "temperature") {
        const wave = product.wave;

        if (!["P", "S"].includes(wave)) {
          throw new Error("temperature product requires P or S source wave");
        }

        return { type: "temperature", wave, legacyType: product.legacyType || `${wave}temp` };
      }

      if (["P", "S"].includes(selectedType)) {
        if (product.wave !== undefined && product.wave !== null && product.wave !== selectedType) {
          throw new Error(`${selectedType} data type conflicts with ${product.wave}-wave selection`);
        }

        return { type: "data", wave: selectedType };
      }

      if (["Ptemp", "Stemp"].includes(selectedType)) {
        const wave = selectedType[0];

        if (product.wave !== undefined && product.wave !== null && product.wave !== wave) {
          throw new Error(`${selectedType} data type conflicts with ${product.wave}-wave selection`);
        }

        return { type: "temperature", wave, legacyType: selectedType };
      }

      return {
        type: selectedType,
        wave: product.wave === undefined ? null : product.wave,
      };
    }

    static modeCapabilities(entry, mode) {
      //older manifest entries fall back to their proven runtime input and wave type.
      const declared = entry.capabilities && entry.capabilities[mode];

      if (declared) {
        return {
          products: Array.isArray(declared.products) ? [...declared.products] : [],
          waves: Array.isArray(declared.waves) ? [...declared.waves] : [],
        };
      }

      const input = entry.runtimeInputs && entry.runtimeInputs[mode];

      return input ? {
        products: ["data"],
        waves: ["P", "S"].includes(entry.tomoType) ? [entry.tomoType] : [],
      } : null;
    }

    static compareModelEntries(left, right) {
      const leftScience = left.scientific || {};
      const rightScience = right.scientific || {};
      const groupOrder = { utrecht: 0, external: 1 };
      const groupDifference = (groupOrder[leftScience.group] ?? 9) -
        (groupOrder[rightScience.group] ?? 9);

      if (groupDifference)
        return groupDifference;

      const yearDifference = (leftScience.year || 9999) - (rightScience.year || 9999);

      if (yearDifference)
        return yearDifference;

      return String(left.label || left.id).localeCompare(String(right.label || right.id));
    }
  }

  return TomoModelCapabilities;
}));
