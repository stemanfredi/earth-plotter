// The catalogue: every data source, what each menu item shows and where it comes from (ITEMS,
// GROUPS), and the datasets behind them. style.js builds the map's style from it.

import { HOSTS } from './hosts.js';

// zooms more than one module keeps to: the base map's tiles stop at OMT_MAX (the map magnifies them
// above); the seamarks and the land contours start at their own (the map's zoom)
export const OMT_MAX = 14, SEAMARKS_MIN = 9, CONTOURS_MIN = 9;
// the isobaths' tiles stop with the base map's: each is cut, in vector space, with the sea polygons
// of the base map's tile at its own zoom (clip.js isobaths), so a line ends on the shore as the map
// draws it, and above 14 both are magnified together
export const ISOBATH_MAX = OMT_MAX;

// the land's elevation (SRTM); the sea's depths are GEBCO's (gebco.js). Both cut to the OSM
// coastline (clip.js), up to these zooms of 256 px tiles, magnified above. Sea 15: a tile at z shows at map
// zoom z − 1 and is cut with the OSM coastline of that zoom, whose last tiles are zoom 14's (OMT_MAX). The
// depths themselves have no more detail from DEPTH_DATA_MAX: what reads them as data (an export, a line's
// profile) stops there. Land 12: the DEM's own last zoom
export const DEM_TILES = `${HOSTS.terrain}/terrarium/{z}/{x}/{y}.png`;
// its sources and their credits (Mapzen Terrain Tiles): one address, for the map's credit and an area's file
export const DEM_CREDITS = 'https://github.com/tilezen/joerd/blob/master/docs/attribution.md';
export const DEM_SEA_MAX = OMT_MAX + 1, DEPTH_DATA_MAX = 13, DEM_LAND_MAX = 12;
// the isobaths are traced at this zoom at most, the data's last detail:
// a tile above it is the lines of its tile at this zoom, cut with the coastline of its own
export const ISOBATH_TRACE = DEPTH_DATA_MAX - 1;
export const OMT_TILEJSON = `${HOSTS.openfreemap}/planet`;

// Shipping density from EMODnet Human Activities (WMS, keyless, CORS), on a 1 km grid over
// EU and neighbouring seas. Two datasets, each with ship types (keys prefixed 't', because
// integer-like object keys such as '10' would be sorted ahead of 'all'), a period and the
// colour stops the service publishes (GetLegendGraphic, format=application/json).
const STOPS = [[0, '#0b2c7a'], [0.5, '#20998f'], [2, '#00db00'], [5, '#ffff00'], [10, '#eda113'], [20, '#dd3a1b'], [100, '#9b1800']];
const months = (from, to) => { // 'YYYY-MM' inclusive, newest first
  const out = [];
  for (let [y, m] = to.split('-').map(Number); `${y}-${String(m).padStart(2, '0')}` >= from; m === 1 ? (y--, m = 12) : m--) out.push(`${y}-${String(m).padStart(2, '0')}`);
  return out;
};
const MONTHS = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
export const DENSITY = {
  // EMODnet vessel density: hours ships spend per km², annual averages of monthly totals
  traffic: {
    unit: 'h/km² per month',
    types: { all: 'All ship types', t09: 'Cargo', t10: 'Tanker', t08: 'Passenger', t01: 'Fishing', t05: 'Pleasure craft',
      t04: 'Sailing', t06: 'High-speed craft', t07: 'Tug and towing', t02: 'Service', t03: 'Dredging, underwater ops',
      t11: 'Military, law enforcement', t00: 'Other', t12: 'Unknown' },
    periods: [2024, 2023, 2022, 2021, 2020, 2019, 2018, 2017].map(String),
    defaultPeriod: '2023', // 2024 is thinner: the AIS provider lost satellite data from June 2024
    periodLabel: (p) => (p === '2024' ? `${p} (incomplete)` : p),
    layer: (type) => `vesseldensity_${type.replace(/^t/, '')}avg`, time: (p) => `${p}-01-01`, stops: STOPS,
  },
  // EMSA route density: number of ship routes crossing each 1 km cell, monthly totals
  routes: {
    unit: 'routes per 1 km cell per month',
    types: { all: 'All ship types', t01: 'Cargo', t04: 'Tanker', t03: 'Passenger', t02: 'Fishing', t05: 'Other' },
    periods: months('2019-01', '2026-10'), // newest month in the WMS on 2026-11-04; npm run data-check reports newer ones
    get defaultPeriod() { return this.periods[0]; },
    periodLabel: (p) => `${MONTHS[+p.slice(5) - 1]} ${p.slice(0, 4)}`,
    layer: (type) => `routedensity_${type.replace(/^t/, '')}`, time: (p) => `${p}-01`, stops: STOPS,
  },
};
// a WMS layer as 256 px Web Mercator tiles; more: further parameters (&time=…)
const wms = (base, layers, style = '', more = '') => [`${base}?service=WMS&version=1.3.0&request=GetMap&layers=${layers}&styles=${style}`
  + `&crs=EPSG:3857&bbox={bbox-epsg-3857}&width=256&height=256&format=image/png&transparent=true${more}`];
export const HA_WMS = `${HOSTS.emodnetHumanActivities}/wms`;
export const HA_CREDIT = '<a href="https://emodnet.ec.europa.eu/en/human-activities">EMODnet Human Activities</a>';
export const densityTiles = (id, type, period) => wms(HA_WMS, DENSITY[id].layer(type), '', `&time=${DENSITY[id].time(period)}T00:00:00.000Z`);

// EMODnet layers drawn by EMODnet's own services (tiles, WMS), as they come: item → variant → tiles.
// Depth (EMODnet Bathymetry's model, about 115 m in European waters: the styles that leave land to
// the chart), seabed substrate (EMODnet Geology, 1:250k, Folk classes: its legend from the
// service, each item's legend), and what is built, sunk or set aside at sea (EMODnet Human Activities).
const GEOLOGY_WMS = `${HOSTS.emodnetGeology}/geoserver/gtk/wms`;
const MR_WMS = `${HOSTS.vliz}/geoserver/MarineRegions/wms`;
// Marine Regions' zones, drawn landward first, with their fills (its legends name each "Single symbol")
const MR_ZONES = [['eez_internal_waters', 'Internal waters', '#3D9EFF'], ['eez_archipelagic_waters', 'Archipelagic waters', '#7ABDFF'],
  ['eez_12nm', 'Territorial sea (12 NM)', '#0B6A67'], ['eez_24nm', 'Contiguous zone (24 NM)', '#0D827E']];
const FOLK = { folk5: 'folk_5_substrate_class', folk7: 'folk_7_substrate_class' }; // the substrate's styles by variant
// An item drawn from its provider's tiles says so on its entry: tiles (per variant), tileMaxzoom (the
// zoom its tiles stop at; 18 as WMS, any), credit (its attribution; EMODnet Human Activities' when
// none), faint (a variant drawn lighter than the item's opacity), and for kind 'classes' legend(variant):
// the URL of its service's legend, the URLs of several, or the classes themselves
// EMODnet's DTM 2024 as a multiscale Zarr store built by tools/emodnet.mjs and published on the
// project's data host: the sea's depths in European seas at every zoom (gebco.js), GEBCO's beyond. How
// each depth was obtained, and whose it is, is one store's to say (ORIGIN, below).
// EMODNET_AREA: where the page reads it, boxes [west, south, east, north] that overlap by a degree
// where they meet (gebco.js measures how deep inside a point is in each): north of 30° N, and in the
// Atlantic north of 27° N (the Canaries). Its grid goes on to 15° N, but there (the Red Sea, the coast
// of West Africa) not one cell of its shelf is its own survey, and the two grids disagree most: GEBCO's
export const EMODNET = `${HOSTS.geodata}/emodnet-2024/elevation.zarr`;
export const EMODNET_AREA = [[-36, 30, 43, 90], [-36, 27, -5, 31]];
// the grids the sea's depths can be read from in European seas, the first by default: EMODnet's, or
// GEBCO's there too, as everywhere else (to compare the two: docs/depths.md). [key, label, what it is]
export const GRIDS = [['emodnet', 'EMODnet', 'EMODnet\'s grid, about 115 m'], ['gebco', 'GEBCO', 'GEBCO\'s grid, about 460 m, as everywhere else']];
// GEBCO 2026 (15″ cells, the world) as a multiscale Zarr store, built by tools/gebco.mjs and
// published on the project's data host: the sea's depths (gebco.js, clip.js); its type identifier grid beside it (tid.zarr)
export const GEBCO = `${HOSTS.geodata}/gebco-2026/elevation.zarr`;
export const GEBCO_TID = `${HOSTS.geodata}/gebco-2026/tid.zarr`;
// how each of those depths was obtained, as shares of its cell (origin.js), a store beside each grid's, on its cells; a folder
// named by its release, as every dataset's: the host's files are kept for a year, a refresh is a new folder
const ORIGINS = `${HOSTS.geodata}/depth-origins-2026-12-28`;
export const ORIGIN_EMODNET = `${ORIGINS}/emodnet-2024.zarr`, ORIGIN_GEBCO = `${ORIGINS}/gebco-2026.zarr`;
export const ORIGIN = { emodnet: ORIGIN_EMODNET, gebco: ORIGIN_GEBCO };
// a place counts as measured from this share of the cells round it, per cent (half)
export const MEASURED_MIN = 50;
// the isobaths say what was measured from this zoom: below it nearly every stretch is shorter than two dashes, and
// Only what was measured (depthsource) says it instead. From CELLS_MIN the shading reads each grid's own cells
export const KINDS_MIN = 6, CELLS_MIN = 9;
// what Only what was measured draws over the depths where nobody measured: paper, a chart's blank. The land is darker while it shows
// (LAND_BY_PAPER; a colour difference of 9 between the two, CIEDE2000): in the land's own colour an unmeasured sea read as land
export const PAPER = '#fbf9f3', LAND_BY_PAPER = '#e6dcc4';
// how a depth was obtained. EMODnet's store has it for each of its cells (class; 0 no depth), and whose the depth is: with GEBCOS
// added, GEBCO's, where EMODnet has no water near
export const MEASURED = 1, SATELLITE = 2, ESTIMATED = 3, UNSTATED = 4, GEBCOS = 4;
export const CLASS_WORDS = [null, 'measured', 'from a satellite image', 'estimated', 'not stated'];
// the class of GEBCO's type identifier codes: 10–15 echo sounders, lidar, soundings, 17 several of them; 16 a depth read from a
// satellite image (a direct measurement to GEBCO, but a few metres at most: its own class); 40–48 interpolated, predicted from
// gravity, or known indirectly (48: loggers carried by diving animals), as GEBCO groups them; 70–72 other grids, unknown.
// 0 land and 127 no data: none
export const classOfCode = (c) => (!(c > 0) || c === 127 ? 0 : (c >= 10 && c <= 15) || c === 17 ? MEASURED : c === 16 ? SATELLITE : c >= 40 && c <= 48 ? ESTIMATED : UNSTATED);
// EMODnet Seabed Habitats' seagrass (2025, Europe) as vector tiles, built by tools/seagrass.mjs and
// published on the project's data host: its WMS takes a minute or more a tile. One layer, "seagrass": meadows (polygons)
// and survey points, each of one class (property c)
export const SEAGRASS = `${HOSTS.geodata}/seagrass-2025`;
export const SEAGRASS_ZOOMS = [7, 13]; // the zooms its tiles exist at; above, the last magnified
// OpenStreetMap's breakwaters and groynes, which the base map's tiles leave out (OpenMapTiles has piers
// alone), as vector tiles built by tools/breakwaters.mjs and published on the project's data host: one
// zoom of them, magnified above. One layer, "breakwaters": areas and lines, property k (breakwater, groyne)
export const BREAKWATERS = `${HOSTS.geodata}/breakwaters-2026-12`;
export const BREAKWATERS_Z = 12;
// The world's submarine telecom cables, TeleGeography's map of September 2022 (the last under an open
// licence), as vector tiles built by tools/cables.mjs and published on the project's data host: zooms 0
// to CABLES_Z, magnified above (its lines are schematic). One layer, "cables": lines, properties name,
// p (1: only planned then) and c, its colour in CABLE_COLOURS: cables that run close differ, the colour
// means no more than that
export const CABLES = `${HOSTS.geodata}/cables-2022`;
export const CABLES_Z = 5;
export const CABLE_COLOURS = ['#a3238e', '#d95f02', '#1b7a3d', '#c2182b', '#5b3a9e', '#8a5a00', '#00808a', '#3a3a3a'], CABLE_DASH = [4, 3]; // planned: dashed
// Every dataset the page reads from our data host, once: the weekly data check (tools/data-check.mjs)
// asks each for what the page reads first, so a folder renamed, not uploaded or deleted is seen within
// a week, and a unit test (catalog.test.mjs) fails if an address on the host is missing here. kind:
// 'zarr', a store (its description and a chunk); 'tiles', index-listed tiles (the index and a tile
// it lists). The national imagery's coverage (ortho.js COVERAGE) is checked country by country there
export const DATA_HOST = [
  { name: 'GEBCO depths', url: GEBCO, kind: 'zarr' }, { name: 'GEBCO depth sources', url: GEBCO_TID, kind: 'zarr' },
  { name: 'EMODnet depths', url: EMODNET, kind: 'zarr' },
  { name: 'GEBCO depth origins', url: ORIGIN_GEBCO, kind: 'zarr' }, { name: 'EMODnet depth origins', url: ORIGIN_EMODNET, kind: 'zarr' },
  { name: 'Seagrass', url: SEAGRASS, kind: 'tiles' }, { name: 'Breakwaters', url: BREAKWATERS, kind: 'tiles' },
  { name: 'Cables', url: CABLES, kind: 'tiles' },
];
export const SEAGRASS_CLASSES = [
  { c: 'posidonia', label: 'Posidonia oceanica', colour: '#1e6b3a' },
  { c: 'matte', label: 'Dead Posidonia (matte)', colour: '#a08a5e' },
  { c: 'cymodocea', label: 'Cymodocea', colour: '#8bc34a' },
  { c: 'zostera', label: 'Zostera (eelgrass)', colour: '#1f9e8f' },
  { c: 'other', label: 'Other or not named', colour: '#9aa36a' },
];
// a classed layer's legend for a variant: the URL of its WMS's JSON legend, or the URLs of several
// (legend.js wmsClasses), or its classes [{ label, colour, … }] where the service gives them as
// pictures only
const haLegend = (...layers) => layers.map((l) => `${HA_WMS}?service=WMS&request=GetLegendGraphic&version=1.0.0&format=application/json&layer=${l}`);
// names shortened where the service's own are too long to read in a legend
export const CLASS_LABELS = {
  'Wreck showing any portion of hull or superstructure': 'Hull or superstructure showing',
  'Wreck showing mast/masts': 'Masts showing', 'Distributed remains of wreck': 'Scattered remains',
};
// EOX's Sentinel-2 cloudless mosaics, one a year, newest first (the first is Satellite's default):
// 2016 and 2017 are CC BY 4.0; from 2018 CC BY-NC-SA 4.0, for non-commercial use only (EOX's FAQ and
// its WMTS capabilities). Variant keys eoxYY, as links have always carried them (eox16, eox24).
// 2016 and 2018..2025 are global; 2017 is Europe-only (blank elsewhere), so it is left out.
export const EOX_YEARS = [...Array.from({ length: 8 }, (_, i) => 2025 - i), 2016];
export const eoxKey = (year) => `eox${String(year).slice(2)}`;
export const eoxOpen = (year) => year < 2018; // CC BY: any use, commercial included
export const eoxData = (year) => (year === 2018 ? '2017 & 2018' : `${year}`); // the Sentinel-2 years in it, as EOX credits them

// National aerial imagery (orthophotos), drawn over Satellite from ORTHO_MIN, each cut to its
// country (ortho.js, with the masks tools/coverage.mjs builds): their services answer beyond their
// borders with white or with older imagery. parts: the tile addresses, drawn in order (Italy: its
// three flights, oldest first, each transparent outside its own); osm: the OpenStreetMap boundary
// relations its coverage is built from (France: the metropole and its five overseas departments, the
// whole being too large for one request); bounds: the only area asked, where the boundary holds more
// than the service covers (the Netherlands' also holds its Caribbean islands); src, lic: the layer's ⋯;
// white: its service paints white where it has no imagery (at sea, beyond its border), cleared by the page;
// partBounds: where each part has imagery at all, [w, s, e, n] (from its capabilities): not asked beyond
export const ORTHO_MIN = 12;
// the masks each country is cut with are OpenStreetMap's boundaries (tools/coverage.mjs): ODbL asks for
// its notice where they are used, so it goes with each country's credit
const CUT = ', cut to its borders © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';
export const ORTHO = [
  { id: 'fr', maxzoom: 19, white: true, osm: [1403916, 1401835, 1891495, 1260551, 1785276, 1259885],
    src: 'IGN BD ORTHO (France and its overseas departments)', lic: 'Licence Ouverte 2.0 (IGN)', credit: `BD ORTHO © <a href="https://geoservices.ign.fr/bdortho">IGN</a>, Licence Ouverte 2.0${CUT}`,
    parts: [`${HOSTS.ign}/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=ORTHOIMAGERY.ORTHOPHOTOS&STYLE=normal&TILEMATRIXSET=PM&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}&FORMAT=image/jpeg`] },
  { id: 'ch', maxzoom: 20, osm: [51701],
    src: 'swisstopo SWISSIMAGE (Switzerland)', lic: 'free use with attribution (swisstopo)', credit: `SWISSIMAGE © <a href="https://www.swisstopo.admin.ch">swisstopo</a>${CUT}`,
    parts: [`${HOSTS.swisstopo}/1.0.0/ch.swisstopo.swissimage/default/current/3857/{z}/{x}/{y}.jpeg`] },
  { id: 'nl', maxzoom: 20, white: true, osm: [47796], bounds: [3.3, 50.7, 7.3, 53.6],
    src: 'Beeldmateriaal Nederland via PDOK (the Netherlands)', lic: 'CC BY 4.0 (PDOK)', credit: `Luchtfoto <a href="https://www.beeldmateriaal.nl">Beeldmateriaal Nederland</a> (PDOK), CC BY 4.0${CUT}`,
    parts: [`${HOSTS.pdok}/hwh/luchtfotorgb/wmts/v1_0?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=Actueel_orthoHR&STYLE=&FORMAT=image/jpeg&tileMatrixSet=OGC:1.0:GoogleMapsCompatible&tileMatrix={z}&tileRow={y}&tileCol={x}`] },
  { id: 'it', maxzoom: 18, osm: [365331],
    src: 'AGEA 2022–2024 (Italy)', lic: 'CC BY 4.0 (AGEA)', credit: `Ortofoto <a href="https://geoportale.agea.gov.it">AGEA</a> 2022–2024, CC BY 4.0${CUT}`,
    partBounds: [[7.35, 35.32, 18.82, 44.87], [8.9, 39.75, 17.1, 47.14], [6.55, 37.81, 18.26, 46.76]],
    parts: [2022, 2023, 2024].map((year) => `${HOSTS.agea}/image/rest/services/AgEA/Ortofoto_AgEA_${year}/ImageServer/WMTS/tile/1.0.0/AgEA_Ortofoto_AgEA_${year}/default/GoogleMapsCompatible/{z}/{y}/{x}.jpgpng`) },
];
export const eoxTiles = (year) => `${HOSTS.eox}/wmts/1.0.0/${year === 2016 ? 's2cloudless' : `s2cloudless-${year}`}_3857/default/g/{z}/{y}/{x}.jpg`;

export const GIBS = {
  terra: { label: 'True colour · MODIS Terra', layer: 'MODIS_Terra_CorrectedReflectance_TrueColor', level: 9, ext: 'jpg' },
  viirs: { label: 'True colour · VIIRS NOAA-20', layer: 'VIIRS_NOAA20_CorrectedReflectance_TrueColor', level: 9, ext: 'jpg' },
};
export function gibsTiles(key, date) {
  const g = GIBS[key];
  return [`${HOSTS.gibs}/wmts/epsg3857/best/${g.layer}/default/${date}/GoogleMapsCompatible_Level${g.level}/{z}/{y}/{x}.${g.ext}`];
}
// NASA publishes each layer after its own delay (true colour: within a day):
// GIBS DescribeDomains lists the dates a layer has between from and to (YYYY-MM-DD)
export function gibsDomainUrl(key, from, to) {
  const g = GIBS[key];
  return `${HOSTS.gibs}/wmts/epsg3857/best/1.0.0/${g.layer}/default/GoogleMapsCompatible_Level${g.level}/all/${from}--${to}.xml`;
}
// the newest date in a DescribeDomains reply: <Domain>start/end/P1D[,start/end/P1D…]</Domain>
export function domainEnd(xml) {
  const ends = [...(/<Domain>([^<]*)<\/Domain>/.exec(xml)?.[1] || '').matchAll(/\d{4}-\d{2}-\d{2}\/(\d{4}-\d{2}-\d{2})/g)].map((m) => m[1]);
  return ends.length ? ends.sort().at(-1) : null;
}

// ---- Copernicus Marine (WMTS, keyless, CORS) --------------------------------------------
// Each item shows one variable; its parts are datasets drawn in order into one tile (cmems.js):
// the global model, then the regional one over it where it has data (Mediterranean 4.2 km), so
// the detail is regional and the coverage global, in one layer with one opacity. Colour ranges
// are fixed, so a colour means the same at every hour; legends come from the service.
const GLO_WAV = 'GLOBAL_ANALYSISFORECAST_WAV_001_027/cmems_mod_glo_wav_anfc_0.083deg_PT3H-i_202411';
const MED_WAV = 'MEDSEA_ANALYSISFORECAST_WAV_006_017/cmems_mod_med_wav_anfc_4.2km_PT1H-i_202311';
const GLO_CUR = 'GLOBAL_ANALYSISFORECAST_PHY_001_024/cmems_mod_glo_phy_anfc_merged-uv_PT1H-i_202211';
const MED_CUR = 'MEDSEA_ANALYSISFORECAST_PHY_006_013/cmems_mod_med_phy-cur_anfc_4.2km-2D_PT1H-m_202511';
const WIND = 'WIND_GLO_PHY_L4_NRT_012_004/cmems_obs-wind_glo_phy_nrt_l4_0.125deg_PT1H_202207';
// water properties: daily means, at depth (the 3D datasets) or one value per point (2D)
const GLO_TEM = 'GLOBAL_ANALYSISFORECAST_PHY_001_024/cmems_mod_glo_phy-thetao_anfc_0.083deg_P1D-m_202406';
const GLO_SAL = 'GLOBAL_ANALYSISFORECAST_PHY_001_024/cmems_mod_glo_phy-so_anfc_0.083deg_P1D-m_202406';
const GLO_2D = 'GLOBAL_ANALYSISFORECAST_PHY_001_024/cmems_mod_glo_phy_anfc_0.083deg_P1D-m_202406';
const MED_TEM = 'MEDSEA_ANALYSISFORECAST_PHY_006_013/cmems_mod_med_phy-tem_anfc_4.2km_P1D-m_202511';
const MED_SAL = 'MEDSEA_ANALYSISFORECAST_PHY_006_013/cmems_mod_med_phy-sal_anfc_4.2km_P1D-m_202511';
const MED_MLD = 'MEDSEA_ANALYSISFORECAST_PHY_006_013/cmems_mod_med_phy-mld_anfc_4.2km_P1D-m_202511';
// satellite observations, daily
const GLO_SST = 'SST_GLO_SST_L4_NRT_OBSERVATIONS_010_001/METOFFICE-GLO-SST-L4-NRT-OBS-SST-V2';
const MED_SST = 'SST_MED_SST_L4_NRT_OBSERVATIONS_010_004/SST_MED_SST_L4_NRT_OBSERVATIONS_010_004_a_V2_202311';
const MED_SSTA = 'SST_MED_SST_L4_NRT_OBSERVATIONS_010_004/SST_MED_SSTA_L4_NRT_OBSERVATIONS_010_004_b_202607';
const GLO_CHL = 'OCEANCOLOUR_GLO_BGC_L4_NRT_009_102/cmems_obs-oc_glo_bgc-plankton_nrt_l4-gapfree-multi-4km_P1D_202311';
const MED_CHL = 'OCEANCOLOUR_MED_BGC_L4_NRT_009_142/cmems_obs-oc_med_bgc-plankton_nrt_l4-gapfree-multi-1km_P1D_202207';
const SLA = 'SEALEVEL_GLO_PHY_L4_NRT_008_046/cmems_obs-sl_glo_phy-ssh_nrt_allsat-l4-duacs-0.125deg_P1D_202506';
// water quality: biogeochemistry models, daily, at depth
const GLO_BIO = 'GLOBAL_ANALYSISFORECAST_BGC_001_028/cmems_mod_glo_bgc-bio_anfc_0.25deg_P1D-m_202311';
const GLO_CAR = 'GLOBAL_ANALYSISFORECAST_BGC_001_028/cmems_mod_glo_bgc-car_anfc_0.25deg_P1D-m_202311';
const GLO_NUT = 'GLOBAL_ANALYSISFORECAST_BGC_001_028/cmems_mod_glo_bgc-nut_anfc_0.25deg_P1D-m_202311';
const MED_BIO = 'MEDSEA_ANALYSISFORECAST_BGC_006_014/cmems_mod_med_bgc-bio_anfc_4.2km_P1D-m_202511';
const MED_CAR = 'MEDSEA_ANALYSISFORECAST_BGC_006_014/cmems_mod_med_bgc-car_anfc_4.2km_P1D-m_202511';
const MED_NUT = 'MEDSEA_ANALYSISFORECAST_BGC_006_014/cmems_mod_med_bgc-nut_anfc_4.2km_P1D-m_202511';
// normals: what the hindcasts (multi-year reanalyses) say a place is like, by calendar month or
// over all years. Each monthly climatology holds 12 maps in one stand-in year of its own (1993 in
// the Mediterranean, 2004 or 2006 in the world's): drawn at the month of the map's time (month).
// The 99th percentiles of wave height are one map each, with no time (still), regional both: the IBI
// one (Iberia, Biscay, Ireland: 1980–2023) first, the Mediterranean's (1993–2019) over it.
const GLO_WAV_CLIM = 'GLOBAL_MULTIYEAR_WAV_001_032/cmems_mod_glo_wav_my_0.2deg-climatology_P1M-m_202311';
const MED_WAV_CLIM = 'MEDSEA_MULTIYEAR_WAV_006_012/cmems_mod_med_wav_my_4.2km-climatology_P1M-m_202311';
const GLO_PHY_CLIM = 'GLOBAL_MULTIYEAR_PHY_001_030/cmems_mod_glo_phy_my_0.083deg-climatology_P1M-m_202311';
const MED_PHY_CLIM = 'MEDSEA_MULTIYEAR_PHY_006_004/cmems_mod_med_phy_my_4.2km-climatology_P1M-m_202211';
const IBI_WAV_P99 = 'IBI_OMI_SEASTATE_extreme_var_swh_mean_and_anomaly/ibi_omi_seastate_extreme_var_swh_mean_and_anomaly_202511';
const MED_WAV_P99 = 'MEDSEA_OMI_SEASTATE_extreme_var_swh_mean_and_anomaly/medsea_omi_seastate_extreme_var_swh_mean_and_anomaly_202112';
// item → variant → { label, unit, range, cmap, vector (arrows drawn by the service: 'solidAndVector' over the colours,
//   'vector' alone, coloured by speed; what the variant can draw: colours, arrows or both, see drawsOf),
//   parts: [dataset/variable],
//   daily (daily means), depth (drawn at the depth chosen, each dataset at its nearest level),
//   log (logarithmic colours), offset (added to the data's values for the legend: Kelvin → °C),
//   month (a climatology: drawn at the calendar month of the map's time), still (one map: no time),
//   labels (the entry's name in the colours' and the arrows' menus, where it is in both) }
// Ranges serve the global and the regional model alike, so a colour means the same everywhere.
// No sea level: the models' sea surface height (zos) carries each model's own mean offset (the
// Mediterranean model reads −0.4 m in the Mediterranean and +0.8 m in its Atlantic box beside it),
// which the tile service cannot subtract, so its colours changed at model edges for no physical reason.
// colour scales shared by a layer and its normal, so that a colour means the same in both
const SCALE = {
  waveHeight: { unit: 'm', range: [0, 6], cmap: 'amp' }, temperature: { unit: '°C', range: [0, 30], cmap: 'thermal' },
  salinity: { unit: 'PSU', range: [32, 40], cmap: 'haline' }, mld: { unit: 'm', range: [0, 200], cmap: 'plasma' }, current: { unit: 'm/s', range: [0, 1.5], cmap: 'speed' },
};
export const CMEMS = {
  waves: {
    height: { label: 'Significant wave height', ...SCALE.waveHeight, parts: [`${GLO_WAV}/VHM0`, `${MED_WAV}/VHM0`] },
    period: { label: 'Peak wave period', unit: 's', range: [0, 16], cmap: 'tempo', parts: [`${GLO_WAV}/VTPK`, `${MED_WAV}/VTPK`] },
  },
  currents: { surface: { label: 'Surface current', labels: { colour: 'Current speed', arrows: 'Currents' }, ...SCALE.current, vector: 'solidAndVector', parts: [`${GLO_CUR}/sea_water_velocity`, `${MED_CUR}/sea_water_velocity`] } },
  sst: {
    measured: { label: 'Sea surface temperature', unit: '°C', range: [273.15, 303.15], offset: -273.15, cmap: 'thermal', daily: true, parts: [`${GLO_SST}/analysed_sst`, `${MED_SST}/analysed_sst`] },
    anomaly: { label: 'Sea surface temperature anomaly', unit: '°C', range: [-3, 3], cmap: 'balance', daily: true, parts: [`${MED_SSTA}/sst_anomaly`] },
  },
  chl: { observed: { label: 'Chlorophyll', unit: 'mg/m³', range: [0.01, 10], log: true, cmap: 'algae', daily: true, parts: [`${GLO_CHL}/CHL`, `${MED_CHL}/CHL`] } },
  sla: { observed: { label: 'Sea level anomaly', unit: 'm', range: [-0.3, 0.3], cmap: 'balance', daily: true, parts: [`${SLA}/sla`] } },
  bgc: {
    o2: { label: 'Dissolved oxygen', unit: 'mmol/m³', range: [0, 350], cmap: 'matter', daily: true, depth: true, parts: [`${GLO_BIO}/o2`, `${MED_BIO}/o2`] },
    ph: { label: 'pH', unit: '', range: [7.6, 8.2], cmap: 'viridis', daily: true, depth: true, parts: [`${GLO_CAR}/ph`, `${MED_CAR}/ph`] },
    no3: { label: 'Nitrate', unit: 'mmol/m³', range: [0.01, 30], log: true, cmap: 'matter', daily: true, depth: true, parts: [`${GLO_NUT}/no3`, `${MED_NUT}/no3`] },
    nppv: { label: 'Primary production', unit: 'mg C/m³/day', range: [0, 10], cmap: 'algae', daily: true, depth: true, parts: [`${GLO_BIO}/nppv`, `${MED_BIO}/nppv`] },
  },
  temperature: {
    depth: { label: 'Temperature', ...SCALE.temperature, daily: true, depth: true, parts: [`${GLO_TEM}/thetao`, `${MED_TEM}/thetao`] },
    bottom: { label: 'Bottom temperature', ...SCALE.temperature, daily: true, parts: [`${GLO_2D}/tob`, `${MED_TEM}/bottomT`] },
  },
  salinity: { depth: { label: 'Salinity', ...SCALE.salinity, daily: true, depth: true, parts: [`${GLO_SAL}/so`, `${MED_SAL}/so`] } },
  mld: { depth: { label: 'Mixed layer depth', ...SCALE.mld, daily: true, parts: [`${GLO_2D}/mlotst`, `${MED_MLD}/mlotst`] } },
  // normals: the same colour ranges as the layers they are the normal of, so that a colour means the same
  normalwaves: {
    height: { label: 'Normal wave height', ...SCALE.waveHeight, month: true, parts: [`${GLO_WAV_CLIM}/VHM0`, `${MED_WAV_CLIM}/VHM0`] },
    severe: { label: 'Severe wave height (99th percentile)', unit: 'm', range: [0, 8], cmap: 'amp', still: true, parts: [`${IBI_WAV_P99}/swh_percentile99_mean`, `${MED_WAV_P99}/swh_percentile99_mean`] },
  },
  normalwater: {
    temperature: { label: 'Normal temperature', ...SCALE.temperature, month: true, depth: true, parts: [`${GLO_PHY_CLIM}/thetao`, `${MED_PHY_CLIM}/thetao_avg`] },
    bottom: { label: 'Normal bottom temperature', ...SCALE.temperature, month: true, parts: [`${GLO_PHY_CLIM}/bottomT`, `${MED_PHY_CLIM}/bottomT_avg`] },
    salinity: { label: 'Normal salinity', ...SCALE.salinity, month: true, depth: true, parts: [`${GLO_PHY_CLIM}/so`, `${MED_PHY_CLIM}/so_avg`] },
    mld: { label: 'Normal mixed layer depth', ...SCALE.mld, month: true, parts: [`${GLO_PHY_CLIM}/mlotst`, `${MED_PHY_CLIM}/mlotst_avg`] },
  },
  normalcurrents: {
    current: { label: 'Normal current', labels: { colour: 'Normal current speed', arrows: 'Normal currents' }, ...SCALE.current, vector: 'solidAndVector', month: true, depth: true,
      parts: [`${GLO_PHY_CLIM}/sea_water_velocity`, `${MED_PHY_CLIM}/sea_water_velocity`] },
  },
  // wind as arrows alone, over the chart and the waves: thermal starts dark, so light winds stay visible
  wind: { observed: { label: 'Wind (satellite)', unit: 'm/s', range: [0, 25], cmap: 'thermal', vector: 'vector', parts: [`${WIND}/wind`] } },
};
// what a variant can draw: ['colour'], ['arrows'] or both (its colours, its arrows coloured by speed)
export const drawsOf = (v) => ({ solidAndVector: ['colour', 'arrows'], vector: ['arrows'] })[v.vector] || ['colour'];

// depths offered for the 3D variables, metres below the surface (0: the model's top level)
export const CMEMS_DEPTHS = [0, 10, 20, 50, 100, 200, 500, 1000];
// ---- menu -------------------------------------------------------------------
// exclusive: items in the group behave as radio buttons.
// minzoom: below it the item is greyed out with a hint and draws nothing.
// europe: its data covers European seas only (its name says so): greyed out, no legend, while the view is elsewhere (EUROPE).
// opacity: default value of the item's slider (absent = no slider).
// variants: alternatives inside one item; only the chosen variant's layers draw.
// tick: of two variants, the one that only adds to the other: a box to tick, not a menu; ticked at first if it is the first.
// section: in the Ocean data group, the heading its entries go under in the menus.
export const GROUPS = [
  // the foundation first (the base, the sea's depths and marks, then what is known of its bed), then what lies on it, then what is written over it
  { id: 'base', label: 'Base', exclusive: true },
  { id: 'sea', label: 'Sea' },
  // the layers that change with time, chosen in two menus: one for colours, one for arrows
  // (app.js); their sections head the menus' entries
  { id: 'data', label: 'Ocean data', sections: ['Sea state', 'Water column', 'Satellite', 'Normals'] },
  { id: 'shipping', label: 'Shipping' },
  { id: 'uses', label: 'Uses & areas' }, // EMODnet Human Activities
  { id: 'land', label: 'Land' },
  { id: 'labels', label: 'Labels & grid' },
];
// one of the base's choices: an item of an exclusive group, but not one drawn over another (overlay)
export const isBase = (it) => !!GROUPS.find((g) => g.id === it.group)?.exclusive && !it.overlay;

// what most of one provider's layers share: their licence and where to read more
// a Copernicus Marine product's page, which its licence asks to cite: each layer's ⋯ links to its global
// product's (the regional ones are named in its source)
const product = (id) => `https://data.marine.copernicus.eu/product/${id}/description`;
const COPERNICUS = { lic: 'Copernicus Marine Service licence: free, attribution required ("Generated using E.U. Copernicus Marine Service Information"; the products are named above)', url: 'https://marine.copernicus.eu' };
const EMODNET_LIC = 'EMODnet open data, CC BY 4.0: attribution required';
const GEBCO_LIC = 'GEBCO terms: free to use and redistribute, with attribution';
// where the depths' two grids, their choice and their limits are explained: the depth layers' ⋯ links to it
const DEPTHS_DOC = ['How the depths are made', 'https://github.com/stemanfredi/earth-plotter/blob/main/docs/depths.md'];
// where a Europe-only layer (europe: true) may have something to draw, generously: [west, south, east, north]
export const EUROPE = [-45, 20, 70, 90];
const HUMAN_ACTIVITIES = { lic: EMODNET_LIC, url: 'https://emodnet.ec.europa.eu/en/human-activities' };
const OSM = { lic: 'ODbL · © OpenStreetMap contributors', url: 'https://openfreemap.org' };

export const ITEMS = [
  { id: 'chart', group: 'base', label: 'Chart', on: true,
    info: { ...OSM, src: 'OpenStreetMap via OpenFreeMap (OpenMapTiles schema)', res: 'Coastline from OSM water polygons; generalised below zoom 7' } },
  { id: 'sat', group: 'base', label: 'Satellite', kind: 'imagery', opacity: 1,
    // first = default; Esri's only with the visitor's own key (esri.js), EOX's newest until it is accepted
    variants: { ...Object.fromEntries(EOX_YEARS.map((y) => [eoxKey(y), `Sentinel-2 ${y} · ${eoxOpen(y) ? 'CC BY' : 'non-commercial'}`])), esri: 'Esri World Imagery · your key' },
    // what its ⋯ says of the variant drawn (app.js: Esri's only once a key is accepted)
    infoOf: (variant) => {
      if (variant === 'esri') {
        return { src: 'Esri World Imagery, with your own ArcGIS key: Esri and its data providers, as the credits name them (Powered by Esri)',
          lic: 'Esri\'s terms of use, under your own ArcGIS account; not kept offline',
          res: 'About 0.3–1 m in most places, sharper where local aerial photos were contributed; the dates vary by place',
          url: 'https://www.arcgis.com/home/item.html?id=10df2279f9684e4a9f6a7f08febac2a9' };
      }
      const y = EOX_YEARS.find((v) => eoxKey(v) === variant) ?? EOX_YEARS[0];
      return { src: `EOxCloudless ${y} by EOX IT Services GmbH: a cloud-free mosaic of the world from Copernicus Sentinel-2 data of ${eoxData(y)}`,
        lic: eoxOpen(y) ? 'CC BY 4.0' : 'CC BY-NC-SA 4.0: non-commercial use only',
        res: '10 m: coastlines, fields, rivers and roads, not single buildings', url: 'https://cloudless.eox.at' };
    } },
  // over Satellite (whichever is chosen), not one of the base's choices: its own switch and opacity, to
  // compare the two; drawn only inside each country (ortho.js)
  { id: 'aerial', group: 'base', label: 'National aerial photos', overlay: 'sat', on: true, opacity: 1, minzoom: ORTHO_MIN,
    info: { src: `Each country's own aerial photos, inside its borders: ${ORTHO.map((o) => o.src).join(', ')}`,
      lic: `${ORTHO.map((o) => o.lic).join('; ')}. Cut to each country with OpenStreetMap's boundaries (ODbL)`,
      res: '8–25 cm: single buildings, cars and boats. Flown every one to three years; Italy\'s in three parts, 2022, 2023 and 2024. From zoom 12' } },

  // the three layers drawn from the sea's depths: the grid read in European seas is chosen once, at the
  // head of their group (GRIDS; app.js gridRow)
  { id: 'depth', group: 'sea', label: 'Depth shading', on: true, opacity: 1, kind: 'gebco',
    variants: { atlas: 'Darker = deeper (atlas)', nautical: 'Darker = shallower (nautical chart)' },
    info: { src: 'GEBCO 2026 Grid (GEBCO Compilation Group); in European seas EMODnet Bathymetry\'s DTM 2024', lic: `${GEBCO_LIC} · EMODnet: CC BY 4.0`, res: 'GEBCO\'s cells are about 460 m (15 arc-seconds), worldwide; EMODnet\'s, in European seas, about 115 m. Much of the seabed is interpolated, not surveyed: a click on the water says how the depth there was obtained, and Only what was measured shows it. In tidal European seas the depths are from lowest astronomical tide, as on charts. Hatched grey: no depth is known (lakes, some harbours), or the grid has land where the map has sea, as on tidal flats. Above zoom 12 the colours are magnified, not finer: one depth fills a square of about 15 px in European seas at zoom 14, of 60 elsewhere. Not for navigation', url: 'https://www.gebco.net', more: DEPTHS_DOC } },
  { id: 'depthsource', group: 'sea', label: 'Only what was measured', opacity: 1, kind: 'origin',
    info: { src: 'GEBCO 2026 type identifier grid (GEBCO Compilation Group); in European seas EMODnet Bathymetry\'s DTM 2024: the survey each cell names, its flag of interpolated cells and its count of values', lic: `${GEBCO_LIC} · EMODnet: CC BY 4.0`, res: 'The depths\' colours where they were measured, paper where they were not, worldwide. Measured: echo sounders, lidar, soundings. From a satellite image: read from the water\'s colour, a few metres at most, and less in turbid water, where a 10 m harbour can read 3 m. Estimated: interpolated, or predicted from satellite gravity. Not stated: taken from another grid that does not say. In European seas a cell is measured where EMODnet names a survey and has a value of it in the cell; where EMODnet took its depth from another grid, GEBCO\'s account of the place, but estimated where EMODnet interpolated it with no value in the cell. The shares in the legend are of the sea as drawn. Counted on the grids\' own cells at every zoom: a ship\'s track thinner than a pixel is drawn as faint as it is thin. A measured cell is a mean too: rocks smaller than it are not there. GEBCO\'s codes go in the GIS export', url: 'https://www.gebco.net', more: DEPTHS_DOC } },
  { id: 'isobaths', group: 'sea', label: 'Isobaths', on: true, opacity: 1, minzoom: 2, kind: 'isobaths',
    variants: { kinds: 'Broken where approximate', plain: 'Solid everywhere' }, tick: 'kinds',
    info: { src: 'Contoured in your browser from the depth shading\'s depths: GEBCO 2026, and EMODnet 2024 in European seas (maplibre-contour)', lic: 'As GEBCO and EMODnet', res: 'At the depths nautical charts use, more of them as you zoom in: 3000 and 5000 m from zoom 2, down to 5 m from zoom 10. An isobath is never measured itself: it is traced between depths. From zoom 6 it is solid where at least half of the cells in a square of 16 px round it were measured, broken, an approximate contour, elsewhere (depths estimated, read from a satellite image, or not stated); stretches under 24 px take their neighbours\' kind; to zoom 9, broken rings under 24 px across are left out. Solid lines too are as coarse as the grid beneath: a cell is a mean over about 460 m worldwide (about 115 m in European seas), and rocks smaller than it are not there. Cut to the OSM coastline, so the lines end on the shore. Not for navigation', url: 'https://github.com/onthegomap/maplibre-contour', more: DEPTHS_DOC } },
  { id: 'searelief', group: 'sea', label: 'Seabed relief', opacity: 0.45,
    info: { src: 'Shaded in your browser from the depth shading\'s depths: GEBCO 2026, and EMODnet 2024 in European seas', lic: 'As GEBCO and EMODnet', res: 'As fine as the depths beneath, worldwide. The grids\' own scars are in it: ship tracks, the edges of surveys. Above zoom 12 magnified, not finer', url: 'https://www.gebco.net', more: DEPTHS_DOC } },
  { id: 'seamarks', group: 'sea', label: 'Seamarks', minzoom: SEAMARKS_MIN, opacity: 1,
    info: { src: 'OpenSeaMap seamark overlay', lic: 'CC BY-SA 2.0 · OpenSeaMap contributors', res: 'Crowd-sourced; completeness varies. Not an official chart', url: 'https://openseamap.org' } },
  { id: 'substrate', group: 'sea', label: 'Seabed substrate (Europe)', europe: true, opacity: 0.8, kind: 'classes',
    variants: { folk5: 'Folk 5 classes', folk7: 'Folk 7 classes' },
    tiles: Object.fromEntries(Object.entries(FOLK).map(([v, style]) => [v, wms(GEOLOGY_WMS, 'seabed_substrate_250k', style)])), credit: '<a href="https://emodnet.ec.europa.eu/en/geology">EMODnet Geology</a>',
    legend: (variant) => `${GEOLOGY_WMS}?service=WMS&request=GetLegendGraphic&version=1.0.0&format=application/json&layer=seabed_substrate_250k&style=${FOLK[variant]}`,
    info: { src: 'EMODnet Geology seabed substrate (WMS)', lic: EMODNET_LIC, res: '1:250 000, European seas; what the seabed is made of (mud, sand, coarse sediment, mixed, rock), in Folk classes. Compiled from national surveys: varies by country', url: 'https://emodnet.ec.europa.eu/en/geology' } },
  { id: 'seagrass', group: 'sea', label: 'Seagrass (Europe)', europe: true, opacity: 0.8, minzoom: SEAGRASS_ZOOMS[0], kind: 'classes', legendSub: 'meadows; dots: where surveys found it',
    legend: () => SEAGRASS_CLASSES.map(({ label, colour }) => ({ label, colour })),
    info: { src: 'EMODnet Seabed Habitats, seagrass cover (Essential Ocean Variable), 2025: maps of meadows and survey points from national agencies, OSPAR and research', lic: `${EMODNET_LIC} (its Caribbean part, CC BY-NC, is left out)`, res: 'European seas, from zoom 7; as mapped by each survey, so complete in some places (French and Italian coasts) and absent in others. The species from each map\'s own habitat names. Anchoring on Posidonia oceanica is banned or restricted in much of the Mediterranean: check the local rules', url: 'https://emodnet.ec.europa.eu/en/seabed-habitats' } },
  { id: 'traffic', group: 'shipping', label: 'Vessel density (Europe)', europe: true, opacity: 0.85, kind: 'density',
    variants: DENSITY.traffic.types,
    info: { src: 'EMODnet Human Activities vessel density (Cogea), from AIS bought from CLS, ORBCOMM and vesseltracker.com', lic: 'EMODnet open data, no access constraints; attribution requested', res: '1 km grid, annual averages of hours per km² per month, 2017–2024. EU and neighbouring seas only. 2024 is incomplete (satellite AIS lost from June). Not real time', url: 'https://emodnet.ec.europa.eu/en/human-activities' } },
  { id: 'worlddensity', group: 'shipping', label: 'Vessel density (world)', opacity: 0.85, kind: 'classes', legendSub: 'AIS positions per cell, 2015–2020',
    tiles: { all: [`${HOSTS.arcgisTiles}/tiles/iQ1dY19aHwbSDYIF/arcgis/rest/services/Shipping_density_all_vessels_2015_to_2020/MapServer/tile/{z}/{y}/{x}`] }, tileMaxzoom: 10, // the World Bank's tiles (with the IMF): world, all vessels, coarse
    credit: '<a href="https://datacatalog.worldbank.org/search/dataset/0037580">World Bank Group, IMF</a> (CC BY 4.0)',
    // AIS positions per cell, as the World Bank's tile service colours them (its legend's swatches)
    legend: () => [['< 100 k', '#1b0c42'], ['100–250 k', '#4c0c6b'], ['250–500 k', '#791c6e'], ['0.5–1 M', '#a62d61'], ['1–5 M', '#cf4447'],
      ['5–10 M', '#ee6925'], ['10–15 M', '#fc9b06'], ['15–25 M', '#f8d13c'], ['25–60 M', '#fdffa5']].map(([label, colour]) => ({ label, colour })),
    info: { src: 'World Bank Group and IMF, Global Shipping Traffic Density (all vessels), from the World Bank\'s tile service', lic: 'CC BY 4.0', res: 'World, Jan 2015 to Feb 2021 (the tiles say 2015–2020), all vessels: AIS positions counted per cell, aggregated for drawing (the service says to 0.5°). Coarser than the data: for the oceans\' lanes; in European seas Vessel density is finer. Not real time', url: 'https://datacatalog.worldbank.org/search/dataset/0037580' } },
  { id: 'routes', group: 'shipping', label: 'Route density (Europe)', europe: true, opacity: 0.85, kind: 'density',
    variants: DENSITY.routes.types,
    info: { src: 'EMSA route density, via EMODnet Human Activities: ship tracks rebuilt from terrestrial and satellite AIS, counting the routes that cross each cell', lic: 'CC BY 4.0 · European Maritime Safety Agency (EMSA)', res: '1 km grid, monthly totals since January 2019, about 3 months behind. EU and neighbouring seas only. Counts passages, not time spent (see Vessel density for hours)', url: 'https://www.emsa.europa.eu/related-operational-projects/traffic-density-maps.html' } },
  { id: 'wrecks', group: 'uses', label: 'Wrecks', opacity: 1, minzoom: 9, kind: 'classes',
    tiles: { all: wms(HA_WMS, 'wwshipwrecks') }, legend: () => haLegend('wwshipwrecks'), credit: `${HA_CREDIT} (wrecks: UKHO)`,
    info: { ...HUMAN_ACTIVITIES, src: 'UK Hydrographic Office worldwide wreck locations, via EMODnet Human Activities', res: 'Wrecks as charted by the UKHO, worldwide; positions of varying accuracy. From zoom 9: they crowd the map below' } },
  { id: 'cables', group: 'uses', label: 'Cables (Europe)', europe: true, opacity: 1, kind: 'classes', legendSub: 'colour: who reported it', variants: { telecom: 'Telecommunication', power: 'Power' },
    tiles: { telecom: wms(HA_WMS, 'telecablesactual'), power: wms(HA_WMS, 'powercables') },
    // EMODnet draws each cable in the colour of who reported it (its WMS legend: telecom cables red,
    // with a centre line of that colour; power cables in greys)
    legend: (variant) => (variant === 'power'
      ? [['Norway (NVE)', '#1e1e1e'], ['Netherlands', '#666666'], ['France (SHOM)', '#999999'], ['Germany (BSH)', '#000000']].map(([label, colour]) => ({ label, colour, line: true }))
      : [['Germany (BSH)', '#00dc00'], ['Spain (CICA)', '#e6e600'], ['Malta', '#ff78ff'], ['Netherlands', '#fafafa'], ['France (SHOM)', '#00e6e6'],
        ['France (SIGCables)', '#ff8c00'], ['UK (OGA)', '#3737ff']].map(([label, colour]) => ({ label, colour, line: true, casing: '#ff0000' }))),
    info: { ...HUMAN_ACTIVITIES, src: 'EMODnet Human Activities, from national authorities and operators', res: 'Submarine cables, in service and out of use, as each country reports them: routes, not surveyed positions. Telecommunication: red, with a centre line in the colour of who reported it (Germany, Spain, Malta, Netherlands, France, UK). Power: only where reported, Norwegian, Dutch, French and German waters; none elsewhere (the Mediterranean\'s, the Baltic\'s) yet' } },
  { id: 'worldcables', group: 'uses', label: 'Cables (world, 2022)', opacity: 1, kind: 'classes', legendSub: 'schematic; colours only tell them apart',
    variants: { plain: 'No names on the map', names: 'Names on the map' }, tick: 'names', // a click names one either way (app.js)
    legend: () => [{ label: 'In service', colour: CABLE_COLOURS[0], line: true }, { label: 'Planned in 2022', colour: CABLE_COLOURS[0], line: true, dash: CABLE_DASH }],
    info: { src: 'TeleGeography, Submarine Cable Map, as of 2 September 2022, cut into tiles at geodata.earthplotter.org (lines and names only)', lic: 'CC BY-NC-SA 3.0: non-commercial use only, attribution required, adaptations under the same licence', res: 'World, telecommunication cables: click one for its name and its whole course. Schematic: what each cable joins and roughly which way it goes, not where it lies. Not updated since: later cables are missing, some shown may be retired since, some planned never laid. For European seas see Cables (Europe)', url: 'https://www.submarinecablemap.com' } },
  { id: 'pipelines', group: 'uses', label: 'Pipelines (Europe)', europe: true, opacity: 1, kind: 'classes', legendSub: 'status',
    tiles: { all: wms(HA_WMS, 'pipelines') }, legend: () => haLegend('pipelines'),
    info: { ...HUMAN_ACTIVITIES, src: 'EMODnet Human Activities', res: 'Oil, gas and other pipelines, European seas' } },
  { id: 'platforms', group: 'uses', label: 'Offshore installations (Europe)', europe: true, opacity: 1, kind: 'classes', legendSub: 'status',
    tiles: { all: wms(HA_WMS, 'platforms') }, legend: () => haLegend('platforms'),
    info: { ...HUMAN_ACTIVITIES, src: 'EMODnet Human Activities, from OSPAR and national authorities', res: 'Oil and gas platforms and other installations, European seas' } },
  { id: 'windfarms', group: 'uses', label: 'Wind farms (Europe)', europe: true, opacity: 1, kind: 'classes', legendSub: 'status',
    tiles: { all: wms(HA_WMS, 'windfarmspoly,windfarms') }, legend: () => haLegend('windfarmspoly', 'windfarms'), // a layer drawn from several (areas and points): the classes of each, once
    info: { ...HUMAN_ACTIVITIES, src: 'EMODnet Human Activities', res: 'Offshore wind farms (areas and points), planned to in production, European seas' } },
  { id: 'military', group: 'uses', label: 'Military areas (Europe)', europe: true, opacity: 1, kind: 'classes',
    tiles: { all: wms(HA_WMS, 'militaryareaspoly,militaryareas') }, legend: () => haLegend('militaryareaspoly', 'militaryareas'),
    info: { ...HUMAN_ACTIVITIES, src: 'EMODnet Human Activities, from national authorities', res: 'Firing, exercise and other military areas, European seas; consult the official notices before entering' } },
  { id: 'protected', group: 'uses', label: 'Protected areas (Europe)', europe: true, opacity: 1, kind: 'classes', variants: { natura: 'Natura 2000', mpa: 'Regional sea conventions MPAs' },
    tiles: { natura: wms(HA_WMS, 'natura2000areas'), mpa: wms(HA_WMS, 'marineprotectedareas') }, legend: (variant) => haLegend({ natura: 'natura2000areas', mpa: 'marineprotectedareas' }[variant]),
    info: { ...HUMAN_ACTIVITIES, src: 'EMODnet Human Activities: Natura 2000 (EEA), MPAs of the regional sea conventions', res: 'Marine protected areas, European seas' } },
  { id: 'maritime', group: 'uses', label: 'Maritime zones', opacity: 0.8, kind: 'classes', variants: { limits: 'Limits between countries', zones: 'Zones (12 and 24 NM)' },
    // Marine Regions (VLIZ): the limits as lines, or the zones they bound as fills, in its own styles; the
    // zones at 80% would hide the sea beneath them: drawn lighter
    tiles: { limits: wms(MR_WMS, 'MarineRegions:eez_boundaries'), zones: wms(MR_WMS, MR_ZONES.map(([l]) => `MarineRegions:${l}`).join(',')) }, faint: { zones: 0.5 },
    credit: '<a href="https://www.marineregions.org">Marine Regions</a> (VLIZ, CC BY 4.0)',
    // the limits from its legend (line types, dashed as drawn); the zones as its fills
    legend: (variant) => (variant === 'zones' ? MR_ZONES.map(([, label, fill]) => ({ label, colour: `${fill}55` })) // as drawn: its 80%, at half
      : `${MR_WMS}?service=WMS&request=GetLegendGraphic&version=1.0.0&format=application/json&layer=eez_boundaries`),
    info: { src: 'Marine Regions (Flanders Marine Institute, VLIZ): Maritime Boundaries v12 and the zones from it, v4 (2023)', lic: 'CC BY 4.0 · VLIZ. Its terms: for scientific, educational and research purposes only; not for legal, economic (the exploration of natural resources) or navigational use', res: 'World. Limits between countries: the lines between neighbours\' waters, as treaties, court rulings and joint regimes set them; where none does, a median line VLIZ computed, or the claims and disputes as they stand; and the baselines the zones are measured from. Zones: internal and archipelagic waters, the territorial sea (to 12 NM) and the contiguous zone (to 24 NM), whose outer edges are those limits. Compiled from public sources: not legal boundaries. Not for navigation', url: 'https://www.marineregions.org' } },

  { id: 'coastline', group: 'land', label: 'Coastline', on: true,
    info: { src: 'OSM water polygons via OpenFreeMap; piers from its tiles; breakwaters and groynes from OpenStreetMap, cut into tiles at geodata.earthplotter.org (the base map\'s tiles have none)', lic: 'ODbL · © OpenStreetMap contributors', res: 'Detailed at zoom ≥ 10 where OSM is well mapped; generalised below. Piers, breakwaters and groynes from zoom 12, on the chart (over Satellite the imagery shows them); the breakwaters as of the tiles\' build (December 2026)', url: 'https://osmdata.openstreetmap.de/data/water-polygons.html' } },
  { id: 'relief', group: 'land', label: 'Relief shading', on: true, opacity: 0.3,
    info: { src: 'Hillshade from the Terrarium DEM', lic: 'As DEM', res: 'SRTM 30 m, land only: the DEM is cut to the OSM coastline', url: 'https://registry.opendata.aws/terrain-tiles/' } },
  { id: 'contours', group: 'land', label: 'Land contours', minzoom: CONTOURS_MIN, opacity: 1,
    info: { src: 'Contoured in your browser from the Terrarium DEM', lic: 'As DEM', res: 'SRTM 30 m; interval by zoom', url: 'https://github.com/onthegomap/maplibre-contour' } },
  { id: 'roads', group: 'land', label: 'Roads', on: true, minzoom: 6, opacity: 1,
    info: { ...OSM, src: 'OpenStreetMap via OpenFreeMap', res: 'Minor roads appear from zoom 12' } },
  { id: 'buildings', group: 'land', label: 'Buildings', on: true, minzoom: 13, opacity: 1,
    info: { ...OSM, src: 'OpenStreetMap via OpenFreeMap', res: 'Footprints as mapped in OSM; coverage varies by country' } },

  // Copernicus Marine: one hour for all, forecasts about 9 days ahead (cmems.js)
  { id: 'waves', group: 'data', section: 'Sea state', label: 'Waves', opacity: 0.85, kind: 'cmems',
    info: { ...COPERNICUS, url: product('GLOBAL_ANALYSISFORECAST_WAV_001_027'), src: 'Copernicus Marine Service: Mediterranean wave forecast (MEDSEA_ANALYSISFORECAST_WAV_006_017) over the global one (GLOBAL_ANALYSISFORECAST_WAV_001_027)', res: 'Mediterranean 4.2 km, hourly; elsewhere 1/12° (~9 km), every 3 hours. Model analysis and forecast, about 9 days ahead. Not for navigation' } },
  { id: 'currents', group: 'data', section: 'Sea state', label: 'Currents', opacity: 0.85, kind: 'cmems',
    info: { ...COPERNICUS, url: product('GLOBAL_ANALYSISFORECAST_PHY_001_024'), src: 'Copernicus Marine Service: Mediterranean physics forecast (MEDSEA_ANALYSISFORECAST_PHY_006_013) over the global surface currents (GLOBAL_ANALYSISFORECAST_PHY_001_024, with tides and wave drift)', res: 'Surface, hourly. Mediterranean 4.2 km (with tides); elsewhere 1/12° (~9 km). Arrows show the direction the water flows. Model forecast, about 9 days ahead' } },
  { id: 'wind', group: 'data', section: 'Sea state', label: 'Wind', opacity: 0.85, kind: 'cmems',
    info: { ...COPERNICUS, url: product('WIND_GLO_PHY_L4_NRT_012_004'), src: 'Copernicus Marine Service: global ocean wind from satellite scatterometers, blended with a weather model (WIND_GLO_PHY_L4_NRT_012_004)', res: '0.125° (~14 km), hourly, 10 m above the sea. An observation, not a forecast: published about a day late. The time shown goes no later than its latest observation. Arrows show where the wind blows to' } },

  { id: 'temperature', group: 'data', section: 'Water column', label: 'Temperature', opacity: 0.85, kind: 'cmems',
    info: { ...COPERNICUS, url: product('GLOBAL_ANALYSISFORECAST_PHY_001_024'), src: 'Copernicus Marine Service: Mediterranean physics forecast (MEDSEA_ANALYSISFORECAST_PHY_006_013) over the global one (GLOBAL_ANALYSISFORECAST_PHY_001_024)', res: 'Potential temperature, daily means. Mediterranean 4.2 km, 141 levels; elsewhere 1/12° (~9 km), 50 levels: each at its level nearest the depth chosen. Model analysis and forecast, about 9 days ahead' } },
  { id: 'salinity', group: 'data', section: 'Water column', label: 'Salinity', opacity: 0.85, kind: 'cmems',
    info: { ...COPERNICUS, url: product('GLOBAL_ANALYSISFORECAST_PHY_001_024'), src: 'Copernicus Marine Service: Mediterranean physics forecast (MEDSEA_ANALYSISFORECAST_PHY_006_013) over the global one (GLOBAL_ANALYSISFORECAST_PHY_001_024)', res: 'Practical salinity (PSU), daily means, at the level nearest the depth chosen. Mediterranean 4.2 km; elsewhere 1/12° (~9 km). Model analysis and forecast' } },
  { id: 'mld', group: 'data', section: 'Water column', label: 'Mixed layer depth', opacity: 0.85, kind: 'cmems',
    info: { ...COPERNICUS, url: product('GLOBAL_ANALYSISFORECAST_PHY_001_024'), src: 'Copernicus Marine Service: Mediterranean physics forecast (MEDSEA_ANALYSISFORECAST_PHY_006_013) over the global one (GLOBAL_ANALYSISFORECAST_PHY_001_024)', res: 'Depth of the well-mixed surface layer (density criterion), daily means. Shallow in summer, deep in winter. Mediterranean 4.2 km; elsewhere 1/12°. Model analysis and forecast' } },

  { id: 'sst', group: 'data', section: 'Satellite', label: 'Sea surface temperature', opacity: 0.85, kind: 'cmems',
    info: { ...COPERNICUS, url: product('SST_GLO_SST_L4_NRT_OBSERVATIONS_010_001'), src: 'Copernicus Marine Service: satellite sea surface temperature, Mediterranean (SST_MED_SST_L4_NRT_OBSERVATIONS_010_004) over the global OSTIA analysis (SST_GLO_SST_L4_NRT_OBSERVATIONS_010_001)', res: 'Daily, gap-filled from several satellites. Mediterranean 1/16° (~4 km); elsewhere 0.05° (~5 km). Anomaly: against the 1991–2020 climatology of the day, Mediterranean only (marine heatwaves show in red). The time shown goes no later than its latest day' } },
  { id: 'chl', group: 'data', section: 'Satellite', label: 'Chlorophyll', opacity: 0.85, kind: 'cmems',
    info: { ...COPERNICUS, url: product('OCEANCOLOUR_GLO_BGC_L4_NRT_009_102'), src: 'Copernicus Marine Service: ocean colour, gap-free, Mediterranean (OCEANCOLOUR_MED_BGC_L4_NRT_009_142) over the global one (OCEANCOLOUR_GLO_BGC_L4_NRT_009_102)', res: 'Chlorophyll-a, daily, cloud gaps filled. Mediterranean 1 km; elsewhere 4 km. Logarithmic colours. Only the last two weeks or so are kept. The time shown goes no later than its latest day' } },
  { id: 'sla', group: 'data', section: 'Satellite', label: 'Sea level anomaly', opacity: 0.85, kind: 'cmems',
    info: { ...COPERNICUS, url: product('SEALEVEL_GLO_PHY_L4_NRT_008_046'), src: 'Copernicus Marine Service: satellite altimetry, all missions merged (SEALEVEL_GLO_PHY_L4_NRT_008_046)', res: 'Sea surface height above its 1993–2012 mean, daily, 0.125° (~14 km). Eddies and large-scale highs and lows; tides and storm surge removed. The time shown goes no later than its latest day' } },
  { id: 'bgc', group: 'data', section: 'Water column', label: 'Water quality', opacity: 0.85, kind: 'cmems',
    info: { ...COPERNICUS, url: product('GLOBAL_ANALYSISFORECAST_BGC_001_028'), src: 'Copernicus Marine Service: Mediterranean biogeochemistry forecast (MEDSEA_ANALYSISFORECAST_BGC_006_014) over the global one (GLOBAL_ANALYSISFORECAST_BGC_001_028)', res: 'Daily means at the level nearest the depth chosen. Mediterranean 4.2 km; elsewhere 0.25° (~28 km). Nitrate in logarithmic colours. Model analysis and forecast, about 9 days ahead' } },
  // normals: from the hindcasts, the month of the map's time (or one map for all years)
  { id: 'normalwaves', group: 'data', section: 'Normals', label: 'Normal waves', opacity: 0.85, kind: 'cmems',
    info: { ...COPERNICUS, url: product('GLOBAL_MULTIYEAR_WAV_001_032'), src: 'Copernicus Marine Service: monthly climatologies of the Mediterranean wave reanalysis (MEDSEA_MULTIYEAR_WAV_006_012) over the global one (GLOBAL_MULTIYEAR_WAV_001_032); the 99th percentile of wave height, Mediterranean (MEDSEA_OMI_SEASTATE_extreme_var_swh_mean_and_anomaly) over Iberia, Biscay and Ireland (IBI_OMI_SEASTATE_extreme_var_swh_mean_and_anomaly)', res: 'Normal: the mean wave height of the calendar month of the time shown, over many years (Mediterranean 1993–2016, 4.2 km; elsewhere 0.2°, ~22 km), in the colours of Waves. Severe: the height exceeded 1% of the time, the mean of each year\'s 99th percentile (Mediterranean 1993–2019; Iberia, Biscay and Ireland 1980–2023); none elsewhere. A model run over the past, not observations' } },
  { id: 'normalwater', group: 'data', section: 'Normals', label: 'Normal water', opacity: 0.85, kind: 'cmems',
    info: { ...COPERNICUS, url: product('GLOBAL_MULTIYEAR_PHY_001_030'), src: 'Copernicus Marine Service: monthly climatologies of the Mediterranean physics reanalysis (MEDSEA_MULTIYEAR_PHY_006_004) over the global one (GLOBAL_MULTIYEAR_PHY_001_030)', res: 'The mean of the calendar month of the time shown, over many years, in the colours of the layers it is the normal of: temperature and salinity at the level nearest the depth chosen, bottom temperature, mixed layer depth. Mediterranean 4.2 km; elsewhere 1/12° (~9 km). A model run over the past, not observations' } },
  { id: 'normalcurrents', group: 'data', section: 'Normals', label: 'Normal currents', opacity: 0.85, kind: 'cmems',
    info: { ...COPERNICUS, url: product('GLOBAL_MULTIYEAR_PHY_001_030'), src: 'Copernicus Marine Service: monthly climatologies of the Mediterranean physics reanalysis (MEDSEA_MULTIYEAR_PHY_006_004) over the global one (GLOBAL_MULTIYEAR_PHY_001_030)', res: 'The mean current of the calendar month of the time shown, over many years, at the level nearest the depth chosen: the steady flow, without tides; a mean of directions that vary is weaker than the currents of a day. Mediterranean 4.2 km; elsewhere 1/12° (~9 km). Arrows show the direction the water flows' } },

  { id: 'gibs', group: 'data', section: 'Satellite', label: 'NASA daily', opacity: 0.9, kind: 'gibs',
    info: { src: 'NASA EOSDIS GIBS (WMTS)', lic: 'NASA open data; attribution requested', res: 'True colour, 250 m, to zoom 9. A picture of the day as the satellite saw it: clouds and swath gaps are real. The time shown goes no later than its newest published day', url: 'https://www.earthdata.nasa.gov/engage/open-data-services-software/earthdata-developer-portal/gibs-api' } },

  { id: 'legend', group: 'labels', label: 'Legends', on: true,
    info: { src: 'Drawn from the same colour stops as the map; Copernicus from the colour maps its service publishes; vessel and route density from the stops their WMS publishes; the other EMODnet layers from their services\' own legends, the World Bank\'s from its tile service\'s', lic: '—', res: 'Shown bottom left for every colour layer that is drawn; the PNG has them as shown', url: '' } },
  { id: 'places', group: 'labels', label: 'Place names', on: true,
    info: { ...OSM, src: 'OpenStreetMap via OpenFreeMap', res: 'English name where tagged, else local name' } },
  { id: 'seanames', group: 'labels', label: 'Sea names', on: true,
    info: { ...OSM, src: 'OpenStreetMap via OpenFreeMap', res: 'Oceans, seas, bays, straits as tagged in OSM' } },
  { id: 'boundaries', group: 'labels', label: 'Boundaries', on: true,
    info: { ...OSM, src: 'OpenStreetMap via OpenFreeMap', res: 'Administrative boundaries, national to provincial. Lines OpenStreetMap tags as maritime (territorial seas, economic zones) are not drawn (Maritime zones, under Uses & areas, has them from Marine Regions); where a country draws its provinces out to sea (Indonesia, to 12 NM), those limits are, as mapped' } },
  { id: 'graticule', group: 'labels', label: 'Graticule', on: true,
    info: { src: 'Computed in your browser (WGS 84)', lic: '—', res: 'Spacing adapts to zoom, down to 1′. With the map north-up, longitudes are labelled along the top edge and latitudes along the left', url: '' } },
];

// Depth colour schemes ([depth m, colour] stops, shared by the depth shading and its legend). atlas: darker = deeper, as on atlases and
// ocean maps (default), blended, so that gentle shapes show (the banks of the North Sea; flat steps lost them). nautical: darker =
// shallower, as on nautical charts (IHO S-52), where shallow water is the hazard, and in bands as there, each colour from its depth to
// the next one's, their edges on isobaths. No green in either: on charts it is the ground that dries.
export const DEPTH_SCHEMES = {
  atlas: [[0, '#dceefa'], [5, '#cfe6f7'], [20, '#bcdbf2'], [50, '#a5cdec'], [200, '#86b9e2'], [2000, '#5189c4'], [6000, '#335f97']],
  nautical: [[0, '#3f9fdc'], [2, '#63b7ec'], [5, '#86caf3'], [10, '#a9daf8'], [20, '#c6e7fb'], [50, '#def1fc'], [200, '#e9f5fd'], [2000, '#eef8fe']],
};
export const DEPTH_BANDS = new Set(['nautical']);
// Isobaths, in one table: the depths nautical charts draw contours at (INT 1), each from the map
// zoom it first shows at. Zooming in adds lines and never takes one away; shallow water first, where
// draught and anchoring matter (5–50 m), then the shelf (100) and its edge (200); deep water stays
// sparse, where lines on steep slopes would merge into bands. At world scale (zoom 2–3) only 3000 and
// 5000 m: they outline ridges, trenches and abyssal plains, and none of them hugs a coast. None at 75 or 150 m: no decision
// changes there, and on wide gentle shelves, where those lines would fall, the coarse model cannot
// place them (an error of 10 m in depth on a 0.1% slope moves a line 10 km).
// From it: what each zoom traces (ISOBATH_STEPS, maplibre-contour in app.js) and draws (style.js).
// [depth m, from zoom]
const ISOBATHS = [
  [5, 10], [10, 8], [20, 6], [30, 8], [50, 6], [100, 6], [200, 4], [300, 8], [500, 6],
  [1000, 4], [1500, 8], [2000, 4], [2500, 8], [3000, 2], [5000, 2], ...[4000, 6000, 7000, 8000, 9000, 10000, 11000].map((d) => [d, 4]),
];
// thicker lines: the shelf (100 m) and every 1000 m
export const isMajorIsobath = (d) => d === 100 || d % 1000 === 0;
// the zooms where lines are added, and the depths drawn from each: [[zoom, depths]]
export const ISOBATH_ZOOMS = [...new Set(ISOBATHS.map(([, z]) => z))].sort((a, b) => a - b)
  .map((z) => [z, ISOBATHS.filter(([, z0]) => z0 <= z).map(([d]) => d)]);
// what maplibre-contour traces from each of those zooms: every `step` m, the largest step that holds
// all the depths drawn (the style draws only those): { zoom: [step] }
const gcd = (a, b) => (b ? gcd(b, a % b) : a);
export const ISOBATH_STEPS = Object.fromEntries(ISOBATH_ZOOMS.map(([z, ds]) => [z, [ds.reduce(gcd)]]));
// every depth an isobath is drawn at, at some zoom
export const DEPTH_LEVELS = ISOBATHS.map(([d]) => d);

// the isobath of a depth is traced this much deeper (metres), and the bands of colour change there too (style.js depthRamp): GEBCO is
// in whole metres, so on a flat shelf whole groups of cells read exactly −20, and a 20 m line at 20.0 traced their edges
// cell by cell; a whole metre stands for ±0.5 m, and with the half added no flat lies on a line, which crosses the
// slope between values instead: the shallow side a line encloses is never smaller
export const EDGE_M = 0.5;
// water whose depth nobody gives (lakes; sea the grids call land: it dries, or they do not know): never white, which reads as
// deep, nor the shallowest class; grey with a hatch, since the grey alone is the colour of 10 to 50 m to a red-green
// colour-blind reader. [the ground, the hatch]
export const NO_DEPTH = '#e5e9ec', NO_DEPTH_HATCH = '#bcc6ce', NO_DEPTH_WORDS = 'dries, or depth not known';
// value the sea tiles carry there (clip.js), and on the hatch's lines; depthRamp paints them. Just above the
// surface: between it and the sea's depths beside it the colours pass from the shallowest to grey with no gap
export const NO_DEPTH_M = 10, NO_DEPTH_HATCH_M = 16;
