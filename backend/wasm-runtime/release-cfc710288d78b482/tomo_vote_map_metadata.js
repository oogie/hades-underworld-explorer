(function initTomoVoteMapMetadata(root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
    return;
  }
  root.TomoVoteMapMetadata = factory();
}(typeof self !== "undefined" ? self : this, function createVoteMapMetadata() {
  "use strict";

  function finiteInteger(value, fallback) {
    const number = Number(value);
    return Number.isInteger(number) ? number : fallback;
  }

  function normalizeRange(range, bounds) {
    const minimum = finiteInteger(range && range.min, bounds.min);
    const maximum = finiteInteger(range && range.max, bounds.max);
    if (minimum < bounds.min || maximum > bounds.max || maximum < minimum) {
      throw new Error(`vote-map range must be an integer range within ${bounds.min}-${bounds.max}`);
    }
    return { min: minimum, max: maximum };
  }

  function describe(scientific, selectedRange) {
    const rendering = scientific && scientific.voteRendering;
    if (!rendering || !scientific.voteComposition) return null;
    const bins = Array.isArray(rendering.bins) ? rendering.bins.map((bin) => ({ ...bin })) : [];
    if (!bins.length) throw new Error("vote-map scientific metadata requires discrete bins");
    const bounds = {
      min: finiteInteger(rendering.range && rendering.range.min, 1),
      max: finiteInteger(rendering.range && rendering.range.max, bins.length),
    };
    const selected = normalizeRange(selectedRange, bounds);
    return {
      composition: scientific.voteComposition,
      units: "vote count/category",
      selectedRange: selected,
      palette: { ...rendering.palette },
      bins: bins.map((bin) => ({
        ...bin,
        active: bin.value >= selected.min && bin.value <= selected.max,
      })),
      zero: { value: 0, range: [0, 1], color: [100, 100, 100], legend: false },
      discrete: true,
    };
  }

  return { describe };
}));
