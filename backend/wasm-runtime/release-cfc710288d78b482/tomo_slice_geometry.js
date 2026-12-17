(function initTomoSliceGeometry(root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
    return;
  }
  root.TomoSliceGeometry = factory();
}(typeof self !== "undefined" ? self : this, function createTomoSliceGeometry() {
  "use strict";

  const EPSILON_DEGREES = 1e-7;
  const MAX_DISTANCE_DEGREES = 360;
  const RADIANS = Math.PI / 180;

  function finite(value, label) {
    const number = Number(value);
    if (!Number.isFinite(number)) throw new Error(`${label} must be finite`);
    return number;
  }

  function longitude(value, label) {
    const number = finite(value, label);
    if (number < -180 || number > 180) throw new Error(`${label} must be within -180..180`);
    return number;
  }

  function latitude(value, label) {
    const number = finite(value, label);
    if (number < -90 || number > 90) throw new Error(`${label} must be within -90..90`);
    return number;
  }

  function point(value, label) {
    if (!Array.isArray(value) || value.length !== 2) {
      throw new Error(`${label} must contain longitude and latitude`);
    }
    return [longitude(value[0], `${label}[0]`), latitude(value[1], `${label}[1]`)];
  }

  function normalizeLongitude(value) {
    return ((value + 540) % 360) - 180;
  }

  function normalizeAzimuth(value) {
    return ((finite(value, "geometry.azimuth") % 360) + 360) % 360;
  }

  function destination(start, azimuth, distanceDegrees) {
    const [startLongitude, startLatitude] = point(start, "geometry.start");
    const bearing = normalizeAzimuth(azimuth) * RADIANS;
    const distance = finite(distanceDegrees, "geometry distance") * RADIANS;
    const latitude0 = startLatitude * RADIANS;
    const longitude0 = startLongitude * RADIANS;
    const latitude1 = Math.asin(Math.sin(latitude0) * Math.cos(distance) +
      Math.cos(latitude0) * Math.sin(distance) * Math.cos(bearing));
    const longitude1 = longitude0 + Math.atan2(
      Math.sin(bearing) * Math.sin(distance) * Math.cos(latitude0),
      Math.cos(distance) - Math.sin(latitude0) * Math.sin(latitude1),
    );
    return [normalizeLongitude(longitude1 / RADIANS), latitude1 / RADIANS];
  }

  // Forward course (0..360) of the great circle through `start` with bearing `azimuth`, at
  // `distanceDegrees` along it; negative distances lie behind the start.
  function courseAt(start, azimuth, distanceDegrees) {
    const startLatitude = point(start, "geometry.start")[1];
    const bearing = normalizeAzimuth(azimuth) * RADIANS;
    const distance = finite(distanceDegrees, "geometry distance") * RADIANS;
    const latitude0 = startLatitude * RADIANS;
    return normalizeAzimuth(Math.atan2(
      Math.sin(bearing) * Math.cos(latitude0),
      Math.cos(distance) * Math.cos(latitude0) * Math.cos(bearing) - Math.sin(distance) * Math.sin(latitude0),
    ) / RADIANS);
  }

  function inverse(start, end) {
    const [longitude1, latitude1] = point(start, "geometry.start");
    const [longitude2, latitude2] = point(end, "geometry.end");
    const phi1 = latitude1 * RADIANS;
    const phi2 = latitude2 * RADIANS;
    const deltaLambda = (longitude2 - longitude1) * RADIANS;
    const y = Math.sin(deltaLambda) * Math.cos(phi2);
    const x = Math.cos(phi1) * Math.sin(phi2) -
      Math.sin(phi1) * Math.cos(phi2) * Math.cos(deltaLambda);
    const angle = Math.atan2(Math.hypot(y, x),
      Math.sin(phi1) * Math.sin(phi2) + Math.cos(phi1) * Math.cos(phi2) * Math.cos(deltaLambda));
    const distance = angle / RADIANS;
    if (distance <= EPSILON_DEGREES) throw new Error("geometry endpoints must not be coincident");
    if (Math.abs(180 - distance) <= EPSILON_DEGREES) {
      throw new Error("geometry endpoints must not be antipodal or ambiguous");
    }
    return { azimuth: normalizeAzimuth(Math.atan2(y, x) / RADIANS), distance };
  }

  function extent(raw, fallbackForward) {
    const source = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
    const backwardDegrees = source.backwardDegrees === undefined ? 0 : finite(source.backwardDegrees, "geometry.extent.backwardDegrees");
    const forwardDegrees = source.forwardDegrees === undefined
      ? finite(fallbackForward, "geometry.distance")
      : finite(source.forwardDegrees, "geometry.extent.forwardDegrees");
    return { backwardDegrees, forwardDegrees };
  }

  function resolveGeometry(raw, fallback) {
    const geometry = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
    const type = geometry.type || "greatCircle";
    const defaults = fallback || {};
    let referenceStart;
    let azimuth;
    let baseDistance;
    let requested;

    if (type === "greatCircle") {
      referenceStart = point(Array.isArray(geometry.start) ? geometry.start : defaults.start, "geometry.start");
      azimuth = normalizeAzimuth(geometry.azimuth === undefined ? defaults.azimuth : geometry.azimuth);
      const geometryExtent = extent(geometry.extent, geometry.distance === undefined ? defaults.distance : geometry.distance);
      baseDistance = 0;
      requested = {
        type,
        start: referenceStart,
        azimuth,
        extent: geometryExtent,
      };
    } else if (type === "pointToPoint") {
      referenceStart = point(geometry.start, "geometry.start");
      const referenceEnd = point(geometry.end, "geometry.end");
      const inverseResult = inverse(referenceStart, referenceEnd);
      azimuth = inverseResult.azimuth;
      baseDistance = inverseResult.distance;
      requested = {
        type,
        start: referenceStart,
        end: referenceEnd,
        extent: extent(geometry.extent, 0),
      };
    } else {
      throw new Error(`unsupported geometry.type: ${type}`);
    }

    const requestedExtent = requested.extent;
    const distance = baseDistance + requestedExtent.backwardDegrees + requestedExtent.forwardDegrees;
    if (distance <= EPSILON_DEGREES) throw new Error("resolved slice distance must be positive");
    if (requestedExtent.backwardDegrees < 0 || requestedExtent.forwardDegrees < 0) {
      throw new Error("geometry.extent degrees must be zero or positive");
    }
    if (distance > MAX_DISTANCE_DEGREES + EPSILON_DEGREES) {
      throw new Error(`resolved slice distance must be <= ${MAX_DISTANCE_DEGREES} degrees`);
    }
    const start = destination(referenceStart, azimuth + 180, requestedExtent.backwardDegrees);
    const end = destination(referenceStart, azimuth, baseDistance + requestedExtent.forwardDegrees);
    // The bearing and length follow from the request itself, not from the two resolved endpoints:
    // endpoints only know the short arc between them, which is the wrong way round for a section
    // longer than 180 degrees and undefined for 180 and 360 degrees.
    const resolvedAzimuth = requestedExtent.backwardDegrees <= EPSILON_DEGREES
      ? azimuth
      : courseAt(referenceStart, azimuth, -requestedExtent.backwardDegrees);
    return {
      geometry: requested,
      resolvedGeometry: {
        type: "greatCircle",
        start,
        azimuth: resolvedAzimuth,
        distance,
        end,
        referenceDistance: baseDistance,
      },
    };
  }

  return {
    EPSILON_DEGREES,
    MAX_DISTANCE_DEGREES,
    courseAt,
    destination,
    inverse,
    resolveGeometry,
  };
}));
