"use strict";

// validates high-level arc/path geometry and prepares inputs for the helper Wasm modules.
(function exposeGeometryWorker(global) {
  const KM_PER_DEGREE = 111.195;
  const { moduleLocateFile } = global.TomoBrowserWorkerUtilities;

  function finite(value, label) {
    const number = Number(value);

    if (!Number.isFinite(number))
      throw new Error(`${label} must be finite`);

    return number;
  }

  function normalizeArcGeometry(raw) {
    const geometry = raw || {};

    if (geometry.type !== "arc")
      throw new Error("geometry.type must be arc");

    if (!Array.isArray(geometry.points) || geometry.points.length < 2 || geometry.points.length > 2000) {
      throw new Error("geometry.points must contain 2-2000 entries");
    }

    let previous = null;
    const points = geometry.points.map((point, index) => {
      if (!Array.isArray(point) || point.length !== 2) {
        throw new Error(`geometry.points[${index}] must be [longitude, latitude]`);
      }

      const longitude = finite(point[0], `geometry.points[${index}][0]`);
      const latitude = finite(point[1], `geometry.points[${index}][1]`);

      if (longitude < -180 || longitude > 180 || latitude < -90 || latitude > 90) {
        throw new Error(`geometry.points[${index}] is outside longitude/latitude bounds`);
      }

      if (previous && previous[0] === longitude && previous[1] === latitude) {
        throw new Error("geometry.points must not contain consecutive duplicates");
      }

      previous = [longitude, latitude];

      return [longitude, latitude];
    });

    const direction = geometry.direction === undefined ? "forward" : geometry.direction;

    if (!["forward", "reverse"].includes(direction)) {
      throw new Error("geometry.direction must be forward or reverse");
    }

    const selection = geometry.selection || {};
    const startDegrees = selection.startDegrees === undefined
      ? 0
      : finite(selection.startDegrees, "geometry.selection.startDegrees");
    const lengthDegrees = selection.lengthDegrees === undefined || selection.lengthDegrees === null
      ? null
      : finite(selection.lengthDegrees, "geometry.selection.lengthDegrees");
    const samplingKm = geometry.samplingKm === undefined
      ? 100
      : finite(geometry.samplingKm, "geometry.samplingKm");

    if (
      startDegrees < 0 ||
      (lengthDegrees !== null && (lengthDegrees <= 0 || lengthDegrees > 360)) ||
      samplingKm < 1 ||
      samplingKm > 500
    ) {
      throw new Error("arc selection or sampling is outside browser limits");
    }
    return { type: "arc", points, direction, selection: { startDegrees, lengthDegrees }, samplingKm };
  }

  function parseGreatCircle(logs) {
    const index = logs.findIndex((line) => line.includes("central-great-circle"));
    const nearbyLines = index < 0 ? "" : logs.slice(Math.max(0, index - 2), index + 3).join(" ");
    const numbers = (nearbyLines.match(/[-+]?(?:\d+\.?\d*|\.\d+)(?:[Ee][-+]?\d+)?/g) || [])
      .slice(0, 6)
      .map(Number);

    if (numbers.length !== 6 || numbers.some((number) => !Number.isFinite(number))) {
      throw new Error("arc_profile did not provide representative great-circle geometry");
    }

    return numbers;
  }

  function create({ postProgress, assertNotCancelled }) {
    async function prepareArc(geometry, config, run) {
      const helperBase = `${String(config.arcHelpersBaseUrl || "arc_helpers/").replace(/\/?$/, "/")}`;
      importScripts(`${helperBase}intpol_lon_lat_browser.js`);

      const createInterpolator = global.createArcHelperModule;
      importScripts(`${helperBase}arc_profile_browser.js`);

      const createProfiler = global.createArcHelperModule;

      if (typeof createInterpolator !== "function" || typeof createProfiler !== "function") {
        throw new Error("arc helper modules did not load");
      }

      postProgress("prepare-arc");

      const interpolate = await createInterpolator({ locateFile: moduleLocateFile(helperBase), noInitialRun: true });

      interpolate.FS.mkdir("/input");
      interpolate.FS.mkdir("/work");
      interpolate.FS.writeFile("/input/route", `0 0\n${geometry.points.map((point) => point.join(" ")).join("\n")}\n`);
      interpolate.callMain([
        geometry.direction === "forward" ? "-f" : "-r",
        "-d",
        String(geometry.selection.startDegrees),
        String(geometry.selection.lengthDegrees === null ? -1 : geometry.selection.lengthDegrees),
        String(geometry.samplingKm),
        "/input/route",
        "/work/resampled",
      ]);
      if (typeof interpolate._fflush === "function") interpolate._fflush(0);   // the wasm runtime never exits (noExitRuntime), so the stdio buffer of the output file is flushed here

      const arc = interpolate.FS.readFile("/work/resampled_P");
      const lines = new TextDecoder().decode(arc).trim().split(/\r?\n/);
      const pointCount = lines.length - 1;

      if (pointCount < 2)
        throw new Error("arc helper produced fewer than two points");

      if (pointCount * 70 > 75000) {
        throw new Error(`arc render estimate ${pointCount * 70} cells exceeds browser limit 75000`);
      }

      assertNotCancelled(run);

      const logs = [];
      const profile = await createProfiler({
        locateFile: moduleLocateFile(helperBase),
        noInitialRun: true,
        print: (line) => logs.push(String(line)),
        printErr: (line) => logs.push(String(line)),
      });

      profile.FS.mkdir("/input");
      profile.FS.writeFile("/input/resampled_P", arc);
      profile.callMain([
        String(geometry.selection.startDegrees),
        String(geometry.selection.lengthDegrees === null ? -1 : geometry.selection.lengthDegrees),
        "10",
        "0",
        "/input/resampled_P",
      ]);
      if (typeof profile._fflush === "function") profile._fflush(0);   // the wasm runtime never exits (noExitRuntime), so the stdio buffer of the output file is flushed here

      return {
        arc,
        ticks: profile.FS.readFile("/arc_profile_tics_large"),
        pointCount,
        greatCircle: parseGreatCircle(logs),
      };
    }

    async function expandPathSeries(config, run) {
      const request = config.pathSeries || {};
      const route = request.path || {};

      if (
        !Array.isArray(route.points) ||
        route.points.length < 2 ||
        !["supplied", "perpendicular"].includes(route.orientation)
      ) {
        throw new Error("invalid browser path series route");
      }

      const extent = request.sliceExtent || {};
      const backward = Number(extent.backwardDegrees);
      const forward = Number(extent.forwardDegrees);
      const sampling = Number(route.samplingDegrees);

      if (
        ![backward, forward, sampling].every(Number.isFinite) ||
        backward < 0 || forward < 0 ||
        backward + forward <= 0 || sampling <= 0
      ) {
        throw new Error("invalid browser path series extent or sampling");
      }

      const helperUrl = `${String(config.arcHelpersBaseUrl || "arc_helpers/").replace(/\/?$/, "/")}intpol_lon_lat_browser.js`;
      importScripts(helperUrl);

      const createHelper = global.createArcHelperModule;

      if (typeof createHelper !== "function")
        throw new Error("arc interpolation helper did not load");

      const helper = await createHelper({
        locateFile: (file) => `${helperUrl.replace(/[^/]*$/, "")}${file}`,
        noInitialRun: true,
      });

      helper.FS.mkdir("/input");
      helper.FS.mkdir("/work");

      const scalar = route.orientation === "supplied" ? 1 : 0;

      helper.FS.writeFile("/input/route", `0 ${scalar}\n${route.points.map((point) => point.join(" ")).join("\n")}\n`);
      helper.callMain([
        route.orientation === "supplied" ? "-i" : "-ip",
        String(sampling * KM_PER_DEGREE),
        "/input/route",
        "/work/resampled",
      ]);
      if (typeof helper._fflush === "function") helper._fflush(0);   // the wasm runtime never exits (noExitRuntime), so the stdio buffer of the output file is flushed here

      const lines = new TextDecoder().decode(helper.FS.readFile("/work/resampled")).trim().split(/\r?\n/).slice(1);
      const points = lines.map((line) => line.trim().split(/\s+/).map(Number))
        .map(([longitude, latitude, azimuth]) => ({ longitude, latitude, azimuth }));
      const maxFrames = Number(request.maxFrames || 16);

      if (points.length > maxFrames) {
        throw new Error(`path series expands to ${points.length} frames; limit is ${maxFrames}`);
      }

      const jobs = points.map((point) => ({
        ...request.template,
        mode: "slice",
        geometry: {
          type: "greatCircle",
          start: [point.longitude, point.latitude],
          azimuth: point.azimuth,
          extent: { backwardDegrees: backward, forwardDegrees: forward },
        },
      }));

      assertNotCancelled(run);

      return jobs;
    }

    return { expandPathSeries, normalizeArcGeometry, prepareArc };
  }

  global.TomoBrowserWorkerGeometry = { create };
})(self);
