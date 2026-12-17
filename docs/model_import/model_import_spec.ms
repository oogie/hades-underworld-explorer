.\" HADES model import specification. Build: docs/model_import/build.sh (groff -ms -t + ps2pdf),
.\" set in Poppins and Orelega One like the site (groff font files from fonts/ via ttf2groff.js).
.nr PO 0.95i
.nr LL 6.4i
.nr HM 0.85i
.nr FM 0.85i
.nr PS 10
.nr VS 13
.ds FAM P
.fam P
.nr PD 0.5v
.ds CH
.ds CF \fIHADES \(en importing your own model\fP \(em page %
.ND "October 2026"
.TL
\f[ORE]\s[20]Importing your own model into HADES\s0\fP
.sp 0.3v
.br
\f[PL]\s-2The D3INT format and the netCDF conversion script\s0\fP
.AI
October 2026
.LP
.SH
Quick start
.LP
.IP 1. 3
Get your model on a regular longitude/latitude grid with depths in km. If it is a netCDF file
from IRIS/EarthScope EMC, run the conversion script from the Models page (section 4):
.DS L
\fC python3 netcdf_to_d3int.py model.nc model.bin \-\-var dvp \-\-percent\fP
.DE
.IP 2. 3
Open the Models page in HADES, choose Import model..., select the file and say whether
it is a P-velocity, S-velocity or vote-map model. The file is checked in your browser and never
leaves your computer.
.IP 3. 3
Check the summary in the import dialog (grid, depths, value range), then make one layer and one
slice and compare them with a view you trust.
.LP
.NH 1
What HADES expects
.LP
HADES imports one D3INT file per model. The file contains a three-dimensional array of
values on a regular grid, either as plain text (ascii) or as a Fortran binary file. HADES
recognises both forms by itself.
.LP
The values must be one of:
.IP \(bu 3
a P- or S-velocity anomaly in percent (dVp or dVs, relative to a reference
model), or
.IP \(bu 3
a vote map: integer counts from 0 up to 14, where 0 is the background.
.LP
The grid is a regular longitude/latitude grid: constant spacing in longitude and constant
spacing in latitude (the two may differ). Depths are in kilometres, positive downwards and
increasing from the first layer to the last. Depth spacing may vary.
.LP
HADES imports only the velocity product; a temperature view (Ptemp/Stemp) is not available for
imported models, because that scaling is calibrated per catalogue model. Imported models are
listed under \fIImported models\fP on the Models page and carry the badge
\fIimported\fP. They stay in your browser until you delete them.
.NH 1
The D3INT format
.LP
D3INT is the model format of the \fCd3int\fP program behind HADES. A file consists of a header
record, a depth record and then one record per grid row.
.NH 2
Header
.LP
The first record holds twelve numbers:
.DS L
\fC nx ny nz dx dy xmin ymin xaz yaz az igr isp\fP
.DE
.TS
box tab(|);
lfCW lw(4.4i).
Field|Meaning
_
nx ny nz|T{
Number of grid nodes in longitude (x), latitude (y) and depth (z). Integers.
T}
dx dy|T{
Node spacing in degrees of longitude and latitude. Both must be greater than zero.
T}
xmin ymin|T{
Longitude and latitude of the south-west corner node (array index 1,1). For a global
grid typically \fC\-180 \-90\fP.
T}
xaz yaz az|T{
Rotated-frame definition: longitude and latitude of the origin of the frame the model was
built in, and the azimuth of its equator. Use \fC0 0 90\fP for an ordinary
longitude/latitude grid; HADES expects that for imported models.
T}
igr|T{
1 for a grid of nodes (values are defined at the node points), 0 for a block model (values
per cell). Use 1.
T}
isp|T{
1 for spherical geometry (longitude/latitude on the Earth), 0 for a cartesian array. Use 1.
T}
.TE
.LP
The header of the REVEAL P-model in the HADES catalogue reads:
.DS L
\fC 361 181 99 1 1 \-180 \-90 0 0 90 1 1\fP
.DE
That is a global 1\(de grid: 361 longitudes from \-180\(de to +180\(de (the first column repeated as
the last, see section 3), 181 latitudes from \-90\(de to +90\(de, and 99 depth layers.
.NH 2
Depths
.LP
The second record holds the depths in kilometres: \fCnz\fP values when \fCigr = 1\fP (the depth of
each node layer), \fCnz + 1\fP values when \fCigr = 0\fP (the cell boundaries). Depths must be
zero or positive and increasing. With \fCigr = 1\fP two consecutive equal depths are allowed:
they mark a discontinuity, with the layer above holding the values just above the interface
and the layer below the values just beneath it. With \fCigr = 0\fP the depths must strictly
increase.
.NH 2
Data records and their order
.LP
After the depths follow \fCny \(mu nz\fP records of \fCnx\fP values each, one record per grid row:
.IP \(bu 3
layer by layer, from the top (first depth) to the bottom (last depth);
.IP \(bu 3
within a layer, row by row from north to south: the first row is the northernmost one, at
latitude \fCymin + (ny \- 1) \(mu dy\fP, the last row is at \fCymin\fP;
.IP \(bu 3
within a row, from west to east: the first value is at \fCxmin\fP, the last at
\fCxmin + (nx \- 1) \(mu dx\fP.
.LP
Note that the rows run from north to south although \fCymin\fP names the southern edge. This
is how the model array is dumped by the Fortran programs, and a file with the rows reversed
imports without error but shows the model upside down.
.NH 2
Ascii form
.LP
Free format: numbers separated by spaces, commas or line breaks, in the order above. Line
breaks carry no meaning, but one header line, one depth line and one line per row is the
usual layout. Fortran exponents like \fC1.0d-2\fP are accepted. A small example, three
longitudes by two latitudes by two depths, 1\(de spacing, corner at 10\(deE 50\(deN:
.DS L
\fC 3 2 2 1 1 10 50 0 0 90 1 1\h'|2.6i'\fR\(<- header
\fC 100 200\h'|2.6i'\fR\(<- depths in km
\fC 1.5 \-0.25 2\h'|2.6i'\fR\(<- 100 km, row at 51\(deN: 10\(deE 11\(deE 12\(deE
\fC 0 3 \-1\h'|2.6i'\fR\(<- 100 km, row at 50\(deN
\fC 4 5.5 6\h'|2.6i'\fR\(<- 200 km, row at 51\(deN
\fC \-7 8 9.25\h'|2.6i'\fR\(<- 200 km, row at 50\(deN\fP
.DE
.NH 2
Binary form
.LP
Fortran \fIunformatted sequential\fP, little-endian. Every record is preceded and followed by a
32-bit signed integer holding the number of bytes in the record (the record marker).
.TS
box tab(|);
l l lw(3.3i).
Record|Bytes|Content
_
header|48|T{
3 \(mu int32 (\fCnx ny nz\fP), 7 \(mu float32 (\fCdx dy xmin ymin xaz yaz az\fP),
2 \(mu int32 (\fCigr isp\fP)
T}
depths|4 \(mu count|T{
float32 depths; \fCnz\fP of them (igr = 1) or \fCnz + 1\fP (igr = 0)
T}
row|4 \(mu nx|T{
float32 values, west to east; \fCny \(mu nz\fP such records
T}
.TE
.LP
With the markers the file size is exactly
\fC56 + (8 + 4 \(mu depths) + ny \(mu nz \(mu (8 + 4 \(mu nx)\fP bytes; HADES checks this.
The first four bytes of a binary D3INT file are therefore always \fC48 0 0 0\fP, which is also how
HADES tells binary from ascii. The function \fCwrite_d3int()\fP in the conversion script
writes this layout with Python's standard library alone.
.NH 1
Rules and limits
.LP
HADES checks every file before it is stored. A file is accepted when:
.IP \(bu 3
\fCdx\fP and \fCdy\fP are greater than zero; \fCnx\fP, \fCny\fP, \fCnz\fP are positive integers.
.IP \(bu 3
\fCigr\fP and \fCisp\fP are 0 or 1. For an ordinary longitude/latitude grid use
\fCigr = 1\fP, \fCisp = 1\fP and \fCxaz yaz az = 0 0 90\fP.
.IP \(bu 3
\fCnx \(mu ny \(mu nz\fP is at most 721 \(mu 361 \(mu 350 = 91\|098\|350 values (a global
0.5\(de grid with 350 layers).
.IP \(bu 3
there are at most 398 depth values.
.IP \(bu 3
the file is at most 512 MB.
.IP \(bu 3
every number is finite: no NaN, no infinity, no missing-value codes such as \-99999.
Replace missing cells by 0 (or another neutral value) before writing the file.
.IP \(bu 3
the number of values matches the header: no values missing, none left over.
.LP
Further rules that are not checked but matter for the result:
.IP \(bu 3
Global grids must cover the full 360\(de of longitude \fIincluding the repeated column\fP:
the first column (at \fCxmin\fP) must appear again at \fCxmin + 360\fP, so that
\fC(nx \- 1) \(mu dx \(>= 360\fP. The REVEAL header above is the model case: 361 columns at 1\(de.
A file whose columns stop one step short (for example 360 columns from \-180\(de to 179\(de) is
treated as a regional model with a gap at the date line.
.IP \(bu 3
Regional grids may lie anywhere; longitudes may be given in \-180..180 or 0..360.
.IP \(bu 3
Vote maps contain whole numbers from 0 to 14 only, with 0 as the background (no vote).
.IP \(bu 3
Velocity anomalies are in percent (a value of 1.5 means +1.5 %).
.IP \(bu 3
One file serves both layers and slices. If you have a separate, coarser or finer, file for
layers you can supply it as a second file in the import dialog; otherwise the same file is used
for both.
.NH 1
From netCDF (IRIS/EarthScope EMC) to D3INT
.LP
Most published models are available from the IRIS/EarthScope Earth Model Collaboration
(\fCds.iris.edu/ds/products/emc/\fP) as netCDF files. Such a file contains the coordinate
variables \fClatitude\fP, \fClongitude\fP and \fCdepth\fP (sometimes \fClat\fP, \fClon\fP,
\fCz\fP) and one or more model variables such as \fCdvp\fP, \fCdvs\fP (anomalies in percent)
or \fCvp\fP, \fCvs\fP (absolute velocities in km/s). The script \fCnetcdf_to_d3int.py\fP
(downloadable from the Models page) turns such a file into a D3INT file. It
needs Python 3 with \fCnumpy\fP and \fCnetCDF4\fP:
.DS L
\fC pip install numpy netCDF4\fP
.DE
.NH 2
Usage
.DS L
\fC python3 netcdf_to_d3int.py model.nc model.bin [options]\fP
.DE
.TS
box tab(|);
lfCWw(1.3i) lw(4.3i).
Option|Meaning
_
\-\-var NAME|T{
The model variable. Without it the script takes the first of \fCdvp, dvs, vp, vs, VP,
VS, dvp_percent, dvs_percent\fP and prints which one it chose.
T}
\-\-percent|T{
The values are already anomalies in percent; they are written as they are.
T}
\-\-demean|T{
The values are absolute velocities. Each depth layer is converted to percent relative to the
mean of that layer: \fC100 \(mu (v \- mean) / mean\fP. Note that this reference is the layer
mean of your model, not a standard 1-D model such as ak135 or PREM; the result is comparable
with HADES catalogue models in pattern, not in absolute level.
T}
\-\-fill VALUE|T{
Value for missing cells (masked or NaN). Default 0, which is the neutral choice for an
anomaly.
T}
\-\-ascii|T{
Write the readable ascii form instead of binary.
T}
T{
\-\-lat, \-\-lon,
\-\-depth
T}|T{
Names of the coordinate variables, when the automatic choice fails.
T}
.TE
.LP
Exactly one of \fC\-\-percent\fP and \fC\-\-demean\fP is required. The script
.IP \(bu 3
sorts longitudes (converted to \-180..180), latitudes and depths into increasing order and
reorders the data accordingly;
.IP \(bu 3
checks that longitude and latitude spacing are regular (within 0.1 %); irregular grids must
be regridded first;
.IP \(bu 3
converts depths in metres to km (when the depth variable says \fCunits = m\fP) and reverses
the sign of a \fCpositive: up\fP axis, with a warning in both cases;
.IP \(bu 3
adds the repeated longitude column when the grid is global but stops one step short of 360\(de;
.IP \(bu 3
refuses grids beyond the limits of section 3;
.IP \(bu 3
writes the file with \fCigr = 1\fP, \fCisp = 1\fP, \fCxaz yaz az = 0 0 90\fP, rows from
north to south, and prints a summary line.
.NH 2
Example
.LP
The TX2019slab P-model from EMC, published as anomalies in percent on a 1\(de grid:
.DS L
\fC python3 netcdf_to_d3int.py TX2019slab_percent.nc TX2019slab_P.bin \e
         \-\-var dvp \-\-percent
 using variable \(aqdvp\(aq
 added the repeated longitude column (global grid)
 wrote TX2019slab_P.bin: 361 x 181 x 59, dx=1 dy=1, lon \-180..180, lat \-90..90,
 depth 0..2850 km (global)\fP
.DE
Import the file as a P-model. HADES has TX2019slab_P in its catalogue, so a layer at the same
depth from both is a good check: small differences are to be expected, but north/south,
east/west and the depths must agree.
.NH 1
Other sources
.LP
GeoCSV (the text form that the EMC tools offer) and any model you hold in MATLAB, R or
Python as a regular three-dimensional array need no special tool. Arrange the array as
depth \(mu latitude \(mu longitude, sort the axes, and either
.IP \(bu 3
write the ascii form directly: the header line, the depth line, then one line per row,
layer by layer, rows from north to south, values from west to east; or
.IP \(bu 3
import \fCwrite_d3int()\fP from the script and let it write the binary form:
.DS L
\fC from netcdf_to_d3int import write_d3int
 header = (nx, ny, nz, dx, dy, xmin, ymin, 0, 0, 90, 1, 1)
 write_d3int("model.bin", header, depths, rows)\fP
.DE
.LP
where \fCrows\fP yields \fCnz\fP layers of \fCny\fP rows of \fCnx\fP floats: a numpy array of
shape \fC(nz, ny, nx)\fP, already ordered north to south, or plain nested lists. The function
uses only the standard library, so it runs without numpy.
.LP
If the model is on an irregular or rotated grid, interpolate it to a regular
longitude/latitude grid first (for example with \fCscipy.interpolate\fP or \fCxarray.interp\fP);
HADES does not regrid.
