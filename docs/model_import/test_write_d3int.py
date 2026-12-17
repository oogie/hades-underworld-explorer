#!/usr/bin/env python3
"""Pure-Python check of write_d3int(): writes a 3x2x2 grid as ascii and binary, reads the
binary back with struct and compares it with the ascii file and the validator's size rule.
Run: python3 docs/model_import/test_write_d3int.py (no numpy needed)."""
import os
import struct
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from netcdf_to_d3int import write_d3int  # noqa: E402

HEADER = (3, 2, 2, 1.0, 1.0, 10.0, 50.0, 0.0, 0.0, 90.0, 1, 1)
DEPTHS = [100.0, 200.0]
# layer 1 (100 km): row y=51 (north), row y=50 (south); layer 2 (200 km) the same
ROWS = [[[1.5, -0.25, 2.0], [0.0, 3.0, -1.0]],
        [[4.0, 5.5, 6.0], [-7.0, 8.0, 9.25]]]


def read_binary(path):
    with open(path, "rb") as f:
        data = f.read()

    pos = 0
    def rec():
        nonlocal pos
        (n,) = struct.unpack_from("<i", data, pos)
        payload = data[pos + 4:pos + 4 + n]
        (trailer,) = struct.unpack_from("<i", data, pos + 4 + n)
        assert trailer == n, f"record trailer {trailer} != marker {n}"
        pos += 8 + n
        return payload

    header = struct.unpack("<iii7fii", rec())
    nx, ny, nz, igr = header[0], header[1], header[2], header[10]
    ndep = nz + 1 if igr == 0 else nz
    depths = list(struct.unpack(f"<{ndep}f", rec()))
    rows = []
    for _ in range(ny * nz):
        rows.append(list(struct.unpack(f"<{nx}f", rec())))
    assert pos == len(data), f"{len(data) - pos} trailing bytes"
    return header, depths, rows, len(data)


def read_ascii(path):
    with open(path) as f:
        tokens = f.read().split()
    values = [float(t) for t in tokens]
    header = values[:12]
    nx, ny, nz, igr = int(header[0]), int(header[1]), int(header[2]), int(header[10])
    ndep = nz + 1 if igr == 0 else nz
    depths = values[12:12 + ndep]
    rest = values[12 + ndep:]
    assert len(rest) == nx * ny * nz, f"ascii has {len(rest)} values, expected {nx * ny * nz}"
    rows = [rest[i:i + nx] for i in range(0, len(rest), nx)]
    return header, depths, rows


def main():
    nx, ny, nz = HEADER[:3]
    flat_rows = [row for layer in ROWS for row in layer]
    with tempfile.TemporaryDirectory() as tmp:
        bin_path = os.path.join(tmp, "t.bin")
        asc_path = os.path.join(tmp, "t.asc")
        write_d3int(bin_path, HEADER, DEPTHS, ROWS)
        write_d3int(asc_path, HEADER, DEPTHS, ROWS, ascii=True)

        b_header, b_depths, b_rows, size = read_binary(bin_path)
        a_header, a_depths, a_rows = read_ascii(asc_path)
        with open(asc_path) as f:
            ascii_text = f.read()

    # validator rule: 56 (header record) + 8 + 4*ndep + records*(8 + 4*nx)
    expected = 56 + 8 + 4 * len(DEPTHS) + ny * nz * (8 + 4 * nx)
    assert size == expected, f"binary size {size}, validator expects {expected}"
    assert b_header == HEADER, f"binary header {b_header}"
    assert tuple(a_header) == tuple(float(x) for x in HEADER), f"ascii header {a_header}"
    assert b_depths == DEPTHS and a_depths == DEPTHS, (b_depths, a_depths)
    assert b_rows == flat_rows, f"binary rows {b_rows}"
    assert a_rows == flat_rows, f"ascii rows {a_rows}"
    assert ascii_text.splitlines()[0] == "3 2 2 1 1 10 50 0 0 90 1 1", ascii_text.splitlines()[0]
    print("ascii file:")
    print(ascii_text, end="")
    print(f"ok: binary {size} bytes, header, depths and {len(flat_rows)} rows match the ascii file")


if __name__ == "__main__":
    main()
