# Roadmap

What is not done, and what has been decided about it. The page is the
reference for what it does; what was learned on the way is in
[docs/takeaways.md](docs/takeaways.md).

## Open

- **Inland water decided from its whole shore**, so that a lake or lagoon is
  the same at every zoom (the takeaway says what a version must do: read
  heights no finer than the view's, leave rivers per tile).
- **Smoothing where GEBCO's depths are estimated.** The *Depth sources* layer
  shows where depths are surveyed and where interpolated or predicted.
  Interpolated areas of sparse data can show the pattern of the data's own
  grid; smoothing only there would remove it without touching real detail.
  None seen so far: only if one appears.
- **The depths checked against charts, with numbers.** EMODnet was chosen
  over GEBCO in Europe on a count of steps over the whole area and on six
  places compared by eye with a chart viewer of unstated source
  (docs/depths.md). Two checks would say more, both large:
  - about 40 places taken by rule from where the two grids disagree most,
    the chart's soundings read off and both grids scored against them
    (Italy, Greece and Turkey have no open chart data, so by hand);
  - where hydrographic offices publish their soundings or contours openly
    (Norway, Finland and France are believed to: not verified), both grids
    scored against those. It can only show that nothing got worse where
    both grids already rest on surveys.
  NOAA's archive of crowdsourced soundings is no help in the Mediterranean:
  a day of it (1.1 million points) held none there.
- **Better depths beyond Europe.** In European seas the depths are EMODnet's
  (docs/depths.md says why, and why its grid is read whole). Elsewhere GEBCO's
  cells read from satellite images still draw steps beside sounded cells
  (north-west Australia and Newfoundland have most);
  national open grids (NOAA, Canada, Australia) could replace them region by
  region, each whole, as EMODnet does.
- **Smoke's retry only on the weekly run.** On a push, a failed smoke run
  is run again after a minute, and a pass on the retry is only a warning on
  the run. Provider failures are warnings on a push anyway, so the retry
  mostly covers checks of the page that fail now and then. The drawing
  tests run without the network (since 2026-10-31), the layout tests too
  (2026-11-06), neither retried; no fixed waits are left. Once the warning
  has stayed away for some weeks: retry only on the weekly run, so that such
  a check blocks a deploy until it is fixed.

## Offline areas

Built 2026-10-30 (Download › Offline areas); what is still open
(OpenFreeMap answered that the page's Origin identifies it as a User-Agent
would an app, and that saving within its limits, 3,000 tiles or 50 MB, 4
requests at a time, is fine):

- **OpenSeaMap's answer.** No tile policy published; its own offline page
  lists apps that cache its tiles. Asked; meanwhile the seamarks are saved
  two requests at a time, in the browser only: an area's file leaves them
  out.
- **Left out on purpose**: imagery (Esri's terms forbid it, EOX's are silent:
  asked; each national source would be read for it), forecasts and
  observations, the thematic layers, place search (its index cannot run in a
  page).

## Imagery

Built: Satellite is EOX's Sentinel-2 cloudless mosaics, one a year (2025 to
2018, and 2016; 2017 covers only Europe), 10 m everywhere; Esri's World
Imagery with the visitor's own ArcGIS key (docs/esri-key.md); and, from zoom
12, *National aerial photos*: the national imagery of France (with its overseas departments),
Switzerland, the Netherlands and Italy, each drawn inside its own country
(`site/ortho.js`, masks from `tools/coverage.mjs`). No open imagery of the
whole world is sharper than 10 m: sharper is national, one country at a time.

Why so: beyond their borders the services draw white (France, the
Netherlands, also at sea), older imagery of the neighbours (Switzerland) or
nothing (Italy), so every tile is cut to its country's OpenStreetMap
boundary, territorial sea included; at sea the services' own pure white is
cleared from a tile's edge, so harbours keep their imagery (land-only outlines
cut harbour basins away). Each country is credited where its coverage is in
view. The layer has its own switch and opacity under Satellite, to compare
it in place with Esri's or EOX's.

- **Next: more countries**, the same way. Open licences read, no key, tiles a
  browser can read in Web Mercator: Luxembourg (CC0, 10 cm), Liechtenstein
  (in SWISSIMAGE), Austria, Spain (25 cm), Czechia (12.5 cm), Bavaria
  (20 cm), Japan, Taiwan, New South Wales, the ACT, Massachusetts, Kentucky
  and Connecticut. Then those served as WMS: the other German states,
  Portugal, Wallonia, Brussels, Slovakia, the United States' lower 48 (NAIP,
  0.3–0.6 m, public domain), and a few states and cities more.
- **One mechanism with the land's official maps** (below): a national source
  described once (where it covers, its zooms, its credit and licence), for
  imagery and topographic overlays alike.
- **Left out**: sources for non-commercial use only (Tasmania, Cape Town),
  so that any copy may keep every source; those that need a question first
  (Estonia asks for a proxy, Hong Kong for its logo on the map, Slovenia's
  browser access unconfirmed, Denmark, Finland and Bulgaria only through
  intermediaries); those that need a key or a registration (Norway, Sweden,
  Latvia, New Zealand's LINZ, South Korea, China). LINZ's free key is meant
  for public pages: the first to add the way Esri's is, if it is wanted.
- **Later**: Satellite following the page's time, EOX's mosaic of the year
  set; Copernicus's 2 m mosaic of Europe (2021, view only) where nothing
  national is open, mainly the United Kingdom.

## Land and mountains

What walkers and climbers need from a map, against the open data a keyless
page can read (researched 2026-10-24). Coverage is by country: each layer
would say which.

- **Next**
  - Official topographic maps, slope classes and winter routes as overlays,
    by country: swisstopo (maps, slopes over 30° in four classes, ski-touring
    routes, hiking trails; free with attribution) and basemap.at (CC BY 4.0);
    IGN France once the licence of its own layers is read; Kartverket (CC BY
    4.0, zooms 12–20 for display only).
  - A line's ascent, descent and a walking time, from its elevation profile
    (which reads the land's heights too).
  - GPX in and out: routes and tracks read as lines, the drawing's lines
    written as GPX.
- **To research before deciding**
  - Avalanche danger: Euregio's bulletins (CAAML v6 JSON) and EAWS's warning
    regions (GeoJSON), both readable from a page. Licences not read yet, and
    the data is safety-critical: only with the bulletin's date always shown
    and a link to the official one.
  - Trail tiles from OpenStreetMap: grades, trail visibility, via ferrata,
    huts, drinking water and springs, which the base map's tiles leave out. A
    build like the seagrass one, much larger; Overpass cannot serve a public
    map.
  - Print with a grid: a paper map at a set scale, with a coordinate grid.
  - Detailed elevation in Switzerland (swissALTI3D, 0.5 and 2 m,
    cloud-optimised GeoTIFF): its catalogue says "proprietary" where the
    open-data terms say free; to reconcile first. Swiss grid: reprojected in
    the page or in a build.
- **Not planned**: weather forecasts (open only as model files, GRIB or
  NetCDF, which need a build and a server-like pipeline); hut availability and
  current route conditions (no open source); OpenTopoMap (an intermediary).

## Sea: ideas, each with what holds it back

- **Seabed habitats (EUSeaMap 2025, MSFD broad habitat types).** EMODnet
  Seabed Habitats' WMS draws a tile in minutes or not at all and its tile
  cache keeps nothing (2026-10-22), so a live layer would stay blank. The
  data is 2.4 million polygons: built into tiles and published like the
  seagrass, if that build proves worth it, or live if the service speeds up.
- **Detailed world vessel density, by vessel type.** The world layer is the
  World Bank's own tiles: all vessels, coarse. Its data (World Bank and IMF,
  2015–2021, 0.005°, CC BY 4.0, by vessel class) comes as GeoTIFFs only: tiles
  would be built from them and published with the site (zooms 0–7, an
  estimated 150–250 MB). EMODnet's density by ship type and EMSA's route
  density come as GeoTIFFs and OGC services too (CC BY 4.0); Global Fishing
  Watch has fishing effort behind a free token; raw AIS for national waters:
  Marine Cadastre (US), the Danish Maritime Authority.
- **GMTDS world density, monthly to 2024** (NGA, by MapLarge): keyless and
  readable from a page, but its terms conflict (CC BY 4.0 for authorised
  downloads, services by request, site terms forbidding public display).
  Only with written permission.
- **NOAA charts (US waters)** as an overlay; **survey-grade depths in US
  waters (NOAA BlueTopo)**, GeoTIFFs in local UTM projections, which need a
  reader and reprojection in the page.
- **The base map from OpenStreetMap's own vector tiles** instead of
  OpenFreeMap: the same data, another schema (no sea names), limited capacity.
- **Place search from Nominatim** instead of Photon: its usage policy rules
  out search as you type.
- **Tides** (found 2026-11-06, two ways): EOT20 (DGFI-TUM, CC BY 4.0,
  SEANOE 10.17882/79489), the constituents of a global tide model, 66°S–66°N,
  built once into a Zarr store beside GEBCO's, so the page predicts the tide
  for any place and date itself; or Open-Meteo's sea level with tides
  (Copernicus SMOC, from 2022, ten days ahead; keyless, CORS, free for a
  site without ads or subscriptions, CC BY 4.0, under 10,000 calls a day per
  visitor). Both from mean sea level, not chart datum, and weak near the
  coast. NOAA's (US only) refused an automated check.
- **A wind forecast**: the wind layer is a satellite observation, a day late;
  Copernicus Marine has no wind forecast. Open-Meteo's forecast API (ECMWF,
  ICON, GFS; terms as for its tides above) is keyless and CORS, as points,
  not tiles: a forecast for a point or an area, not a layer.
- **Magnetic bearings**: bearings are true; magnetic ones need a declination
  model by place and year (WMM).

## Statistics of an area

What the layers say about a place over time: how high the waves are and how
often, the calm spells, the storms, the seasons, against the normal of the
place. Decided 2026-11-06: as **maps**, layers like the others, before any
report of its own. What makes the series readable from a page:
docs/takeaways.md.

1. **Normals: done** (Ocean data › Normals). Left out: the climatologies'
   mean wave period (Tm02, another period than Waves' peak period), the
   Mediterranean's standard deviations, the Black Sea's wave power (a 2023
   anomaly).
2. **Indicator maps built by the project** (parked 2026-11-06), published
   beside GEBCO's depths, a click giving the cell's values: per month, the
   share of time below 1, 1.5 and 2 m and the chance of 12 and 24 hours in
   a row below them; per year, the heights expected once in 10 and 50
   years, the mean wave power, the trend. A tool reads the hindcasts once;
   its download is the cost, of the order of 100 GB a region for the wave
   height, again each year.
3. **Now against normal**: the forecast's wave height as a percentile of
   the place's same month ("a one-in-twenty November day"), from 2.
4. **The water's indicators**: marine heatwave days a year (Hobday's
   definition), the trend of sea temperature, chlorophyll's season.
5. **A report of a drawn area**: a period and a threshold of one's own, the
   storms with their dates, a wave rose, read in the page; its cost said
   before reading.
6. **What does not change**, for a drawn area: its sea surface, its depths
   by band, how much of them is surveyed, seabed substrate, vessel density,
   zones, cables and wind farms inside.

The reader and the statistics, written for 2 and 5: branch `stats-series`.

What each must say: the model's cell (4.2 km does not see a harbour; cells
by the shore have no value), the product and its period, the seam where a
hindcast gives way to the forecast's analysis; no return period longer than
twice the years of maxima. Directions are averaged as angles; hours in a
row are not independent, so storms are counted as events (a new storm only
after 48 hours below the threshold).

Also found, for later: Open-Meteo's ERA5 waves from 1940 (0.5°); EMODnet
Physics' buoys (ERDDAP, CORS, CC BY) beside the model near the area;
IBTrACS's cyclone tracks (NOAA, CSV; licence to read).

## Images

Pictures laid on the map (docs/drawing-ui.md §11). Left out, each a step of its own:

- **A datum per image** for typed positions: older charts on ED50 or Roma 40
  are about 100 m off near Taranto if typed as WGS 84 (the card says so). A
  conversion is good to a few metres only with each country's parameters.
- **A magnifier while placing**: the picture is sharp at any zoom, so zooming
  does its work; a loupe at the pointer would save the zooming in and out.
- **A pin snapped to the frame's corner** or a grid crossing (lines found in
  the picture near the click).
- **A drawing with its pictures in one file** (a zip of the GeoJSON and the
  pictures), to move a drawing between browsers whole: a second file type.
- **Pinning with a finger, tried on a phone**: the targets are sized for it,
  not yet tried on a device.
- Curved fits (rubber-sheeting through every pin): left out on purpose, as
  they make any pins agree and so hide a wrong one.

## Drawing

- **A drawing as a viewer page**: a standalone HTML file holding the map and
  the elements visible at that moment, with a box to show and hide them and
  no editing, to show a drawing to someone without the app (a link never
  carries a drawing).
- **Counts and lengths as a spreadsheet**: one row per element (kind, name,
  group, properties, length, area) and a sheet of the totals the app already
  shows, by group or by any property; XLSX with the zip writer, or CSV.
- **Clip to sea**: a switch on a point and on an area, for the map only, so
  radii, sectors and areas are drawn only where they cover the sea, cut at the
  coast the map draws; the inspector would show the whole area and its part
  at sea; exports keep the whole shapes. The coast must be fetched for the
  element's box at a zoom fit for its size and unioned from tile pieces, and
  the sea polygon reader lives in the clipping worker: a step's worth of work
  for a display nicety.
