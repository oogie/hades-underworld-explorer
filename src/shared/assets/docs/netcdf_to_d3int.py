#!/usr/bin/env python3
"""netcdf_to_d3int.py - convert a regular lon/lat/depth netCDF model (IRIS/EarthScope EMC
style) to the D3INT format that HADES imports.

Requires numpy and netCDF4 (install with: pip install numpy netCDF4).

Examples:
  python3 netcdf_to_d3int.py TX2019slab_percent.nc TX2019slab_P.bin --var dvp --percent
  python3 netcdf_to_d3int.py model.nc model_S.bin --var vs --demean
  python3 netcdf_to_d3int.py model.nc model.asc --percent --ascii

The output grid is a regular longitude/latitude grid (xaz yaz az = 0 0 90, igr = 1, isp = 1),
written layer by layer from the top down, rows from north to south, values from west to east.
The function write_d3int() at the bottom only needs the standard library and can be reused
for grids that come from other sources.
"""
import argparse
import struct
import sys

LIMITS = dict(values=721 * 361 * 350, depths=398)

LAT_NAMES = ["latitude", "lat", "y"]
LON_NAMES = ["longitude", "lon", "x"]
DEPTH_NAMES = ["depth", "z"]
VAR_NAMES = ["dvp", "dvs", "vp", "vs", "VP", "VS", "dvp_percent", "dvs_percent"]


def warn(msg):
    print("warning: " + msg, file=sys.stderr)


def find(ds, names, what, given=None):
    """Return the name of the first variable in `names` present in `ds`, or `given` if set."""
    if given:
        if given not in ds.variables:
            sys.exit(f"{what} variable '{given}' not found; variables: {list(ds.variables)}")
        return given
    for n in names:
        if n in ds.variables:
            return n
    sys.exit(f"no {what} variable found (tried {names}); variables: {list(ds.variables)}")


def regular(axis, name, np):
    """Spacing of a regular axis; exits when the spacing varies more than 0.1 percent."""
    if axis.size < 2:
        sys.exit(f"{name} has fewer than two values")
    d = np.diff(axis)
    step = float(np.median(d))
    if step <= 0 or not np.allclose(d, step, rtol=1e-3, atol=abs(step) * 1e-3):
        sys.exit(f"{name} is not a regular axis (spacings {d.min():g}..{d.max():g}); regrid first")
    return step


def main():
    p = argparse.ArgumentParser(
        description="Convert a regular lon/lat/depth netCDF model (IRIS/EarthScope EMC style) "
                    "to the D3INT format that HADES imports.",
        epilog="Choose exactly one of --percent or --demean. The grid must be regular in "
               "longitude and latitude; depths may be irregular but must be in km, positive down. "
               "HADES limits: at most %d values (721 x 361 x 350) and %d depths."
               % (LIMITS["values"], LIMITS["depths"]))
    p.add_argument("src", help="input netCDF file (.nc)")
    p.add_argument("dst", help="output D3INT file (binary, or ascii with --ascii)")
    p.add_argument("--var", help="model variable (default: first of %s)" % ", ".join(VAR_NAMES))
    p.add_argument("--lat", help="latitude variable (default: first of %s)" % ", ".join(LAT_NAMES))
    p.add_argument("--lon", help="longitude variable (default: first of %s)" % ", ".join(LON_NAMES))
    p.add_argument("--depth", help="depth variable (default: first of %s)" % ", ".join(DEPTH_NAMES))
    p.add_argument("--percent", action="store_true", help="values are already anomalies in percent")
    p.add_argument("--demean", action="store_true",
                   help="values are absolute velocities: write 100*(v-mean)/mean per depth, "
                        "with the layer mean as reference")
    p.add_argument("--fill", type=float, default=0.0,
                   help="value for missing/NaN cells (default 0)")
    p.add_argument("--ascii", action="store_true", help="write ascii instead of binary")
    a = p.parse_args()
    if a.percent == a.demean:
        p.error("choose exactly one of --percent / --demean")

    try:
        import numpy as np
        from netCDF4 import Dataset
    except ImportError as e:
        sys.exit(f"missing Python module ({e.name}); install with: pip install numpy netCDF4")

    ds = Dataset(a.src)
    lat_name = find(ds, LAT_NAMES, "latitude", a.lat)
    lon_name = find(ds, LON_NAMES, "longitude", a.lon)
    dep_name = find(ds, DEPTH_NAMES, "depth", a.depth)
    var_name = find(ds, VAR_NAMES, "model", a.var)
    if not a.var:
        print(f"using variable '{var_name}'" + (f" ({ds.variables[var_name].long_name})"
              if hasattr(ds.variables[var_name], "long_name") else ""))

    lat = np.asarray(ds.variables[lat_name][:], dtype=float)
    lon = np.asarray(ds.variables[lon_name][:], dtype=float)
    dep_var = ds.variables[dep_name]
    dep = np.asarray(dep_var[:], dtype=float)
    var = ds.variables[var_name]
    dims = var.dimensions
    for d in (dep_name, lat_name, lon_name):
        if d not in dims:
            sys.exit(f"variable '{var_name}' has dimensions {dims}; "
                     f"expected {dep_name}, {lat_name}, {lon_name}")
    v = np.ma.filled(var[:].astype(np.float32), np.nan)
    # bring to (depth, lat, lon)
    v = np.transpose(v, [dims.index(d) for d in (dep_name, lat_name, lon_name)])

    # depths: km, positive downwards
    units = str(getattr(dep_var, "units", "")).strip().lower()
    if units in ("m", "meter", "meters", "metre", "metres"):
        warn(f"depth units are '{units}'; dividing by 1000 to get km")
        dep = dep / 1000.0
    elif units and units not in ("km", "kilometer", "kilometers", "kilometre", "kilometres"):
        warn(f"depth units are '{units}', expected km; depths are written unchanged")
    if str(getattr(dep_var, "positive", "down")).strip().lower() == "up":
        warn("depth axis has positive: up; sign reversed so that depth increases downwards")
        dep = -dep

    # longitudes to -180..180, ascending; latitudes ascending; depths increasing
    lon = np.where(lon > 180, lon - 360, lon)
    i = np.argsort(lon); lon, v = lon[i], v[:, :, i]
    j = np.argsort(lat); lat, v = lat[j], v[:, j, :]
    k = np.argsort(dep); dep, v = dep[k], v[k, :, :]
    if dep[0] < 0:
        sys.exit(f"negative depth {dep[0]:g} km; D3INT depths must be >= 0 "
                 "(drop layers above sea level)")
    dx, dy = regular(lon, "longitude", np), regular(lat, "latitude", np)

    # a periodic grid without the repeated column: add it, so HADES sees full 360 degree coverage
    if abs((lon[-1] - lon[0]) + dx - 360) < dx * 1e-3:
        lon = np.append(lon, lon[0] + 360)
        v = np.concatenate([v, v[:, :, :1]], axis=2)
        print("added the repeated longitude column (global grid)")

    if a.demean:
        mean = np.nanmean(v, axis=(1, 2), keepdims=True)
        v = 100.0 * (v - mean) / mean
        print("values converted to percent relative to the mean of each depth layer "
              "(the reference is the layer mean of this model, not ak135 or PREM)")
    missing = int(np.count_nonzero(~np.isfinite(v)))
    if missing:
        print(f"{missing} missing/NaN cells set to {a.fill:g}")
    v = np.where(np.isfinite(v), v, a.fill).astype(np.float32)

    nz, ny, nx = v.shape
    if nx * ny * nz > LIMITS["values"] or nz > LIMITS["depths"]:
        sys.exit(f"grid {nx}x{ny}x{nz} exceeds the HADES limits {LIMITS}")

    header = (nx, ny, nz, dx, dy, float(lon[0]), float(lat[0]), 0.0, 0.0, 90.0, 1, 1)
    rows = v[:, ::-1, :]            # per depth: rows from north to south
    write_d3int(a.dst, header, dep, rows, ascii=a.ascii)
    print(f"wrote {a.dst}: {nx} x {ny} x {nz}, dx={dx:g} dy={dy:g}, lon {lon[0]:g}..{lon[-1]:g}, "
          f"lat {lat[0]:g}..{lat[-1]:g}, depth {dep[0]:g}..{dep[-1]:g} km"
          + (" (global)" if (nx - 1) * dx >= 360 - dx * 1e-3 else " (regional)"))


def write_d3int(path, header, depths, rows, ascii=False):
    """Write a D3INT file. Only needs the standard library.

    header: (nx, ny, nz, dx, dy, xmin, ymin, xaz, yaz, az, igr, isp)
    depths: nz values (igr=1) or nz+1 values (igr=0), in km, increasing
    rows:   nz layers (top to bottom) of ny rows (north to south) of nx floats (west to east);
            any iterable of iterables of floats, e.g. a numpy array of shape (nz, ny, nx)
    """
    nx = int(header[0])
    ints = [int(x) for x in header[:3]] + [int(x) for x in header[10:12]]
    floats = [float(x) for x in header[3:10]]
    if ascii:
        with open(path, "w") as f:
            fields = ([str(x) for x in ints[:3]] + [f"{x:g}" for x in floats]
                      + [str(x) for x in ints[3:]])
            f.write(" ".join(fields) + "\n")
            f.write(" ".join(f"{float(d):g}" for d in depths) + "\n")
            for layer in rows:
                for row in layer:
                    f.write(" ".join(f"{float(x):.6g}" for x in row) + "\n")
        return
    row_fmt = f"<{nx}f"
    with open(path, "wb") as f:
        def rec(payload):
            marker = struct.pack("<i", len(payload))
            f.write(marker); f.write(payload); f.write(marker)
        rec(struct.pack("<iii7fii", *ints[:3], *floats, *ints[3:]))
        depths = list(depths)
        rec(struct.pack(f"<{len(depths)}f", *[float(d) for d in depths]))
        for layer in rows:
            for row in layer:
                rec(struct.pack(row_fmt, *row))


if __name__ == "__main__":
    main()
