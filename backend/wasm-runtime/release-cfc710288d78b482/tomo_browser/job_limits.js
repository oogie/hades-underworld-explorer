"use strict";

(function installBrowserJobLimits(global) {
  const MAX_PANELS = 16;
  const MAX_FRAMES = 16;
  const MAX_PLOT_UNITS = 32;
  const ESTIMATED_POSTSCRIPT_BYTES_PER_PLOT = 2 * 1024 * 1024;
  const MAX_ESTIMATED_POSTSCRIPT_BYTES = 64 * 1024 * 1024;

  function positiveInteger(value, fallback, label) {
    const number = value === undefined ? fallback : Number(value);
    if (!Number.isInteger(number) || number < 1) throw new Error(`${label} must be a positive integer`);
    return number;
  }

  function estimate(job, frameCount) {
    const panels = Array.isArray(job && job.panels) ? job.panels.length : 1;
    const frames = positiveInteger(frameCount, 1, "frame count");
    if (panels < 1 || panels > MAX_PANELS) throw new Error(`panels must contain between 1 and ${MAX_PANELS} entries`);
    if (frames > MAX_FRAMES) throw new Error(`frame count exceeds browser limit of ${MAX_FRAMES}`);
    const plotUnits = panels * frames;
    if (plotUnits > MAX_PLOT_UNITS) {
      throw new Error(`job requests ${plotUnits} panel-frames; browser limit is ${MAX_PLOT_UNITS}`);
    }
    const estimatedPostscriptBytes = frames * ESTIMATED_POSTSCRIPT_BYTES_PER_PLOT;
    if (estimatedPostscriptBytes > MAX_ESTIMATED_POSTSCRIPT_BYTES) {
      throw new Error(`estimated PostScript output exceeds browser limit of ${MAX_ESTIMATED_POSTSCRIPT_BYTES} bytes`);
    }
    return { panels, frames, plotUnits, estimatedPostscriptBytes };
  }

  function estimatePathSeries(pathSeries) {
    const request = pathSeries || {};
    return estimate(request.template, positiveInteger(request.maxFrames, 16, "path-series maxFrames"));
  }

  function estimateBatch(jobs) {
    if (!Array.isArray(jobs) || jobs.length < 1) throw new Error("batch must contain at least one job");
    if (jobs.length > MAX_FRAMES) throw new Error(`frame count exceeds browser limit of ${MAX_FRAMES}`);
    const panels = jobs.map((job) => estimate(job, 1).panels);
    const plotUnits = panels.reduce((total, count) => total + count, 0);
    if (plotUnits > MAX_PLOT_UNITS) throw new Error(`job requests ${plotUnits} panel-frames; browser limit is ${MAX_PLOT_UNITS}`);
    return { frames: jobs.length, panels, plotUnits, estimatedPostscriptBytes: jobs.length * ESTIMATED_POSTSCRIPT_BYTES_PER_PLOT };
  }

  global.TomoBrowserJobLimits = {
    MAX_PANELS,
    MAX_FRAMES,
    MAX_PLOT_UNITS,
    MAX_ESTIMATED_POSTSCRIPT_BYTES,
    estimate,
    estimateBatch,
    estimatePathSeries,
  };
}(typeof self === "object" ? self : globalThis));
