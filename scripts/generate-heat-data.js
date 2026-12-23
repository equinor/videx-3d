/**
 * Fetches the demo heat map data into public/data/heat/, which is committed: two subsurface
 * datasets over the northern North Sea and southern Norway (0–12°E, 54–64°N), for the value
 * layers (`GeoGridLayer`, `GeoPointHeatMap`; documents/working/heat-maps.md).
 *
 *   npm run generate-heat-data
 *
 * - `globsed-north-sea.bin` and `.json`: total sediment thickness, metres, from GlobSed v3
 *   (Straume et al. 2019, https://doi.org/10.1029/2018GC008115; NOAA NCEI,
 *   https://doi.org/10.25921/xs0z-z845; CC0 1.0). A grid of 5 arc-minutes, its nodes on whole
 *   twelfths of a degree: raw little-endian float32, row-major from the northern row, NaN where
 *   there is none (on land). The `.json` says where it lies (`west`, `north`: the first node's
 *   longitude and latitude; `cell`: degrees between nodes; `nx`, `ny`), its range and credit.
 *   Read from NCEI's ESRI ASCII grid, streamed and left once past the crop's southern row.
 * - `ghfdb-north-sea.json`: heat flow measurements, mW/m², from the Global Heat Flow Database,
 *   Release 2024 (Global Heat Flow Data Assessment Group et al. 2024,
 *   https://doi.org/10.5880/fidgeo.2024.014; CC BY 4.0): each site's longitude, latitude and
 *   heat flow (`q`) as `[lon, lat, q]`. Read from the release's tab-separated table, inside its
 *   zip.
 *
 * - `ghfdb-kriged.bin` and `.json`: the same database's heat flow interpolated on a grid of half
 *   a degree by kriging (Petrunin et al., IHFC 2024 Global Heat Flow Database (GHFDB v2024):
 *   Quality-Assessed Measurements, Gridded Products and Kriging Interpolation,
 *   https://doi.org/10.5880/gfz.khag.2026.004; CC BY 4.0), over a wider box (10°W–30°E,
 *   50–72°N): float32 as GlobSed's, mW/m². Read from the release's CSV (longitude, latitude, Q).
 *
 * NOTICE.md beside them credits all three, as the licences ask.
 */

import fs from 'node:fs';
import zlib from 'node:zlib';

const OUTPUT = 'public/data/heat';
const BOX = { west: 0, east: 12, south: 54, north: 64 };

const GLOBSED_ASC =
  'https://www.ncei.noaa.gov/data/oceans/archive/arc0231/0305030/1.1/data/0-data/GlobSed/GlobSed_package3/ArcGIS_ascii/globsed-v3.asc';
const GLOBSED_CREDIT =
  'GlobSed v3 total sediment thickness: Straume, E. O., et al. (2019), GlobSed: Updated total sediment thickness in the world\u2019s oceans, Geochemistry, Geophysics, Geosystems, 20, https://doi.org/10.1029/2018GC008115. Data: NOAA National Centers for Environmental Information, https://doi.org/10.25921/xs0z-z845. CC0 1.0.';

const GHFDB_ZIP =
  'https://datapub.gfz.de/download/10.5880.FIDGEO.2024.014-VEueRf/GHFBD-R2024_v.2026-03.zip';
const GHFDB_CREDIT =
  'Global Heat Flow Data Assessment Group et al. (2024): The Global Heat Flow Database: Release 2024. V. 2026.03. GFZ Data Services. https://doi.org/10.5880/fidgeo.2024.014. CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/). Cropped to 0\u201312\u00b0E, 54\u201364\u00b0N; site, latitude, longitude and heat flow kept.';

const KRIGED_CSV =
  'https://datapub.gfz.de/download/10.5880.GFZ.KHAG.2026.004-Ncawui/2026-004_Petrunin-et-al_gridded-data/IHFC_2024_GHFDB_05x05_WGS1984_Kriging.csv';
const KRIGED_BOX = { west: -10, east: 30, south: 50, north: 72 };
const KRIGED_CREDIT =
  'Petrunin, A., et al. (2026): IHFC 2024 Global Heat Flow Database (GHFDB v2024): Quality-Assessed Measurements, Gridded Products and Kriging Interpolation. GFZ Data Services. https://doi.org/10.5880/gfz.khag.2026.004. CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/). The 0.5\u00b0 kriged grid, cropped to 10\u00b0W\u201330\u00b0E, 50\u201372\u00b0N.';

const inBox = (lon, lat) =>
  lon >= BOX.west - 1e-9 &&
  lon <= BOX.east + 1e-9 &&
  lat >= BOX.south - 1e-9 &&
  lat <= BOX.north + 1e-9;

// The grid's crop from NCEI's ESRI ASCII grid: its header, then a row of numbers a line from
// the north. Its nodes are cell-centred on whole twelfths of a degree (`xllcorner` is half a
// cell west of 180°W).
async function globsed() {
  const response = await fetch(GLOBSED_ASC);
  if (!response.ok) throw new Error(`GlobSed: ${response.status}`);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const header = {};
  const rows = [];
  let rest = '';
  let row = -1;
  let columns = null;
  let done = false;
  while (!done) {
    const chunk = await reader.read();
    if (chunk.done) break;
    rest += decoder.decode(chunk.value, { stream: true });
    let end;
    while ((end = rest.indexOf('\n')) >= 0) {
      const line = rest.slice(0, end).trim();
      rest = rest.slice(end + 1);
      if (!line) continue;
      if (row < 0 && /^[a-z]/i.test(line)) {
        const [name, value] = line.split(/\s+/);
        header[name.toLowerCase()] = Number(value);
        continue;
      }
      row++;
      const { ncols, nrows, xllcorner, yllcorner, cellsize } = header;
      const latitude =
        Math.round((yllcorner + cellsize * (nrows - row - 0.5)) * 12) / 12;
      if (latitude > BOX.north + 1e-9) continue;
      if (latitude < BOX.south - 1e-9) {
        done = true;
        break;
      }
      if (!columns) {
        columns = [];
        for (let i = 0; i < ncols; i++) {
          const longitude =
            Math.round((xllcorner + cellsize * (i + 0.5)) * 12) / 12;
          if (inBox(longitude, BOX.south)) columns.push(i);
        }
      }
      const values = line.split(/\s+/);
      rows.push({
        latitude,
        values: columns.map(i => {
          const value = Number(values[i]);
          return value === header.nodata_value ? NaN : value;
        }),
      });
    }
  }
  await reader.cancel().catch(() => {});
  const { xllcorner, cellsize } = header;
  const west =
    Math.round((xllcorner + cellsize * (columns[0] + 0.5)) * 12) / 12;
  const nx = columns.length;
  const ny = rows.length;
  const values = new Float32Array(nx * ny);
  let min = Infinity;
  let max = -Infinity;
  rows.forEach(({ values: line }, j) =>
    line.forEach((value, i) => {
      values[j * nx + i] = value;
      if (!Number.isNaN(value)) {
        min = Math.min(min, value);
        max = Math.max(max, value);
      }
    }),
  );
  fs.writeFileSync(
    `${OUTPUT}/globsed-north-sea.bin`,
    Buffer.from(values.buffer),
  );
  const meta = {
    name: 'Total sediment thickness (GlobSed v3)',
    units: 'm',
    west,
    north: rows[0].latitude,
    cell: 1 / 12,
    nx,
    ny,
    min,
    max,
    attribution: GLOBSED_CREDIT,
  };
  fs.writeFileSync(
    `${OUTPUT}/globsed-north-sea.json`,
    `${JSON.stringify(meta, null, 1)}\n`,
  );
  console.log(
    `globsed-north-sea: ${nx} × ${ny}, ${min.toFixed(0)}–${max.toFixed(0)} m`,
  );
}

// One file out of a zip, by the end of its name: its central directory read, its data inflated.
function unzip(zip, suffix) {
  let end = zip.length - 22;
  while (end >= 0 && zip.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0) throw new Error('not a zip');
  const count = zip.readUInt16LE(end + 10);
  let at = zip.readUInt32LE(end + 16);
  for (let n = 0; n < count; n++) {
    const method = zip.readUInt16LE(at + 10);
    const size = zip.readUInt32LE(at + 20);
    const nameLength = zip.readUInt16LE(at + 28);
    const extraLength = zip.readUInt16LE(at + 30);
    const commentLength = zip.readUInt16LE(at + 32);
    const local = zip.readUInt32LE(at + 42);
    const name = zip.toString('latin1', at + 46, at + 46 + nameLength);
    at += 46 + nameLength + extraLength + commentLength;
    if (!name.endsWith(suffix)) continue;
    const start =
      local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const data = zip.subarray(start, start + size);
    return method === 0 ? data : zlib.inflateRawSync(data);
  }
  throw new Error(`no ${suffix} in the zip`);
}

// The sites' heat flow from the release's table: comment lines (#), then five rows of what each
// column holds, a row of their names, and a site a row.
async function ghfdb() {
  const response = await fetch(GHFDB_ZIP);
  if (!response.ok) throw new Error(`GHFDB: ${response.status}`);
  const zip = Buffer.from(await response.arrayBuffer());
  const lines = unzip(zip, '.txt')
    .toString('latin1')
    .split(/\r?\n/)
    .filter(line => line && !line.startsWith('#'));
  const names = lines[5].split('\t');
  const column = name => {
    const at = names.indexOf(name);
    if (at < 0) throw new Error(`GHFDB: no column ${name}`);
    return at;
  };
  const q = column('q');
  const lat = column('lat_NS');
  const lon = column('long_EW');
  const points = [];
  for (const line of lines.slice(6)) {
    const cells = line.split('\t');
    const value = Number.parseFloat(cells[q]);
    const latitude = Number.parseFloat(cells[lat]);
    const longitude = Number.parseFloat(cells[lon]);
    if (![value, latitude, longitude].every(Number.isFinite)) continue;
    if (!inBox(longitude, latitude)) continue;
    points.push([
      Math.round(longitude * 1e4) / 1e4,
      Math.round(latitude * 1e4) / 1e4,
      value,
    ]);
  }
  const values = points.map(point => point[2]);
  const data = {
    name: 'Heat flow (Global Heat Flow Database, Release 2024)',
    units: 'mW/m\u00b2',
    min: Math.min(...values),
    max: Math.max(...values),
    attribution: GHFDB_CREDIT,
    fields: ['longitude', 'latitude', 'q'],
    points,
  };
  fs.writeFileSync(
    `${OUTPUT}/ghfdb-north-sea.json`,
    `{\n${Object.entries(data)
      .map(([key, value]) =>
        key === 'points'
          ? ` "points": [\n${value.map(p => `  ${JSON.stringify(p)}`).join(',\n')}\n ]`
          : ` ${JSON.stringify(key)}: ${JSON.stringify(value)}`,
      )
      .join(',\n')}\n}\n`,
  );
  console.log(
    `ghfdb-north-sea: ${points.length} sites, ${data.min}–${data.max} mW/m²`,
  );
}

// The kriged grid's crop from its CSV: a node a line, longitude, latitude and heat flow, half a
// degree apart.
async function kriged() {
  const response = await fetch(KRIGED_CSV);
  if (!response.ok) throw new Error(`Kriged heat flow: ${response.status}`);
  const lines = (await response.text()).split(/\r?\n/);
  const { west, east, south, north } = KRIGED_BOX;
  const cell = 0.5;
  const nx = Math.round((east - west) / cell) + 1;
  const ny = Math.round((north - south) / cell) + 1;
  const values = new Float32Array(nx * ny).fill(NaN);
  let found = 0;
  for (const line of lines.slice(1)) {
    const [lon, lat, q] = line.split(',').map(Number);
    if (!Number.isFinite(q)) continue;
    const i = Math.round((lon - west) / cell);
    const j = Math.round((north - lat) / cell);
    if (i < 0 || i >= nx || j < 0 || j >= ny) continue;
    values[j * nx + i] = q;
    found++;
  }
  let min = Infinity;
  let max = -Infinity;
  for (const value of values)
    if (!Number.isNaN(value)) {
      min = Math.min(min, value);
      max = Math.max(max, value);
    }
  fs.writeFileSync(`${OUTPUT}/ghfdb-kriged.bin`, Buffer.from(values.buffer));
  const meta = {
    name: 'Heat flow, kriged (GHFDB v2024, 0.5\u00b0)',
    units: 'mW/m\u00b2',
    west,
    north,
    cell,
    nx,
    ny,
    min,
    max,
    attribution: KRIGED_CREDIT,
  };
  fs.writeFileSync(
    `${OUTPUT}/ghfdb-kriged.json`,
    `${JSON.stringify(meta, null, 1)}\n`,
  );
  console.log(
    `ghfdb-kriged: ${nx} \u00d7 ${ny} (${found} nodes), ${min.toFixed(0)}\u2013${max.toFixed(0)} mW/m\u00b2`,
  );
}

const NOTICE = `# Heat map demo data

Cropped to 0–12°E, 54–64°N (the kriged grid to 10°W–30°E, 50–72°N) by \`npm run generate-heat-data\` (scripts/generate-heat-data.js).

## globsed-north-sea.bin, globsed-north-sea.json

Total sediment thickness, metres. ${GLOBSED_CREDIT}

## ghfdb-north-sea.json

Heat flow, mW/m². ${GHFDB_CREDIT}

## ghfdb-kriged.bin, ghfdb-kriged.json

Heat flow, mW/m², interpolated by kriging on a grid of half a degree. ${KRIGED_CREDIT}

The data was cropped and reduced to the fields named; nothing else was changed.
`;

fs.mkdirSync(OUTPUT, { recursive: true });
await globsed();
await ghfdb();
await kriged();
fs.writeFileSync(`${OUTPUT}/NOTICE.md`, NOTICE);
