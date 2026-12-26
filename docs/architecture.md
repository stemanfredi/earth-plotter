# Architecture

A map of the code and the reasons for its shape. It names where each idea
lives, not what every file does: the code says that, with the reason for each
rule in a comment beside it.

## The shape in one paragraph

One static page, `site/`, served as it is. MapLibre draws a style that is
built at load from a catalogue of layers; a few layers are not fetched as
they are but made in the page, in a worker, from raw data. A drawing module
owns everything the user draws, as a document with its own file format. Two
exports describe the view from one snapshot of the page's state. Nothing
runs anywhere else: no backend and no build. No layer needs a key, but one
optional choice: Esri's imagery takes the visitor's own (docs/esri-key.md).

## Ideas that shape it

**The catalogue drives the page.** `site/catalog.js` is the one list of
layers: what each shows, where its tiles or data come from, its licence and
credits, its variants and periods. The menu, the map style (`site/style.js`),
the legends, the credits on screen and in the exports, and the tests all read
it. The Layers panel is built from it and from the state once; a change of view reloads. Adding a layer is adding an entry; a layer that needs its own behaviour
(time, depth, values as data) is a *kind*, a small object in `site/app.js`
that says what it does with the state.

**Every host in one place.** `site/hosts.js` lists every address the page may
reach. The catalogue builds its addresses from it, and the page's security
policy is generated from it (`tools/deps.mjs`), and a copy of the site
changes one line. The policy (a meta tag: GitHub Pages sends no headers)
holds for the page only; the workers, which fetch most tiles, are outside
it, so what keeps them on the listed hosts is that every address is built
from this file.

**One coastline.** Depth shading, isobaths, relief and land contours are
drawn from elevation tiles that the page cuts to the OpenStreetMap coastline
before MapLibre sees them (`site/clip.js`, in a Web Worker so the map stays
responsive). The sea's tiles are sampled from GEBCO's grid, and in European
seas from EMODnet's, whole (`site/gebco.js`, reading Zarr stores the project
publishes; which grid, and why: [depths.md](depths.md)); the land's come from
a public DEM. Inland water is classified per water body from the elevation along its
shore: at sea level, a lake with no depth, or a sea with its own surface
(the Caspian). The depths are drawn as the grids have them, no filter; the
isobaths trace them half a metre shallower, so that a flat of whole metres
is never traced cell by cell. The isobaths are traced from the depths uncut,
at the zoom where the data has its last detail, and cut in vector space
against the sea polygons of the base map's own tile at each zoom
(`site/isobaths.js`): the raster says how deep, the vector says where the
sea is, and a line ends on the shore as the map draws it.

**The map says how it knows.** How each depth was obtained is read from a
store beside each grid (`site/origin.js`: the share of a cell's water that was
measured, counted on the grid's own cells at every level), from the same level as
the depths (`readAt` in `site/clip.js`: one level of the grids for the shading,
the isobaths and the relief; from zoom 9 the grids' own cells) and drawn on the
map's face: isobaths solid or broken, *Only what was measured* as paper over what nobody measured. All are made in the
clipping worker with the tiles they belong to
([depths.md](depths.md#what-the-map-says-at-rest)).

**Depths as data, not pictures.** Depth layers that come as images from their
providers are not used for the sea, because their land is baked in and cannot
be cut away. Reading the grid itself (`site/zarr.js`, a small Zarr reader
with Blosc) is also what lets the GIS export write real values, and a click
on the sea say its depth and how it was obtained.

**Geodesic measurement.** Every length, bearing and area is computed on the
WGS 84 ellipsoid (`site/geodesy.js`, GeographicLib). Lines are drawn as
densified geodesics, so the line on screen is the path the numbers describe.
The map is Web Mercator, so the scale bar is exact only at the centre
latitude, and the scale bar says so ("≈", in orange) when the scale varies
across the view.

**The user's pictures stay in the browser.** A picture laid on the map (a
scanned chart, a photo) is cut once, in a worker, into a pyramid of pieces kept
in IndexedDB (`site/imagestore.js`, `imagecut-worker.js`), known by its file's
SHA-256; the drawing keeps only where it lies: its pins or a placement by eye,
the fit (affine, or perspective from five pins), the crop (`site/draw/images.js`;
the file: [drawing-format.md](drawing-format.md) §7.7). One painter
(`site/imagepaint.js`) draws the pieces through any placement, a perspective in
cells within a quarter of a pixel: in two workers for the map's tiles, made at
twice their size (`imagetiles.js`, `imagetile-worker.js`), and on the page,
redrawn with each frame, while a picture is placed (`site/draw/placemap.js`).
How well the pins agree is measured with each pin left out of the fit it is
checked against, so that a wrong pin shows its own error.

**The drawing is a document.** `site/draw/` holds what the user draws as
plain data under the five rules of The model ([drawing-format.md](drawing-format.md),
which is also its file's contract). Operations on it are pure functions
(`document.js`, `attach.js`, `generator.js`), tested in Node; the map, the
panel and the file are views of it. Undo and the selection are the store's
(`store.js`); drawings are saved in the browser as they change (`saving.js`)
and never sent.

**Display-only is kept apart from geometry.** What changes how a line is
drawn without changing where it is (an offset beside its path) is a look,
applied when the map's features are built (`features.js`), never written
into positions. Lengths and exports always come from the real geometry.

**One snapshot for every export.** The PNG and the GIS zip say what the map
shows from a single capture of the page's state (`snapshot` in
`site/app.js`): the view, the time and depth, each layer drawn with its
state, the credits. `site/gis.js` assembles the zip (a georeferenced picture,
each vector layer clipped to the view, elevation and data values as GeoTIFF,
a STAC item); `site/png.js` the picture with its text fields. Readers of the
files learn the same facts as a viewer of the screen.

**Offline: whoever fetches, stores.** The service worker (`site/sw.js`)
keeps the page's own files, and answers the saved hosts' requests from the
offline areas that are complete. It records nothing: an area is saved by the
page (`site/offline.js`), which stores its own downloads (fonts, base tiles,
seamarks) and runs a clipping worker of its own that stores every file it
reads, held to each provider's limits, one tab at a time.

**Visible failures.** A source that fails is marked in the Layers tab
instead of leaving blank tiles that could be read as data. An export that
fails, or leaves out values it could not read, says so in the note. A
drawing file that cannot be read says why.

**Privacy by construction.** No request carries a referrer but Esri's, which
send the page's origin only when the visitor has given a key: its check, then
the tiles once it is accepted (`site/esri.js`); the security
policy limits the page to its own files and the listed hosts (its workers
build their addresses from the same list); libraries are
the page's own files, so no CDN sees a visit. What leaves the browser is said
once, in the page's About dialog (`site/index.html`); the README sums it up.

## Where to look

| For | Start at |
|---|---|
| The page, the time line, the elevation profile's reads | `site/app.js` |
| The page's state in the URL: read, written, checked | `site/address.js` |
| Every host the page reaches; how it fetches (no cookies, no referrer but Esri's, caches) | `site/hosts.js`, `site/net.js` |
| Formatting: angles, distances, depths, the scale | `site/format.js` |
| Legends: ramps, classes, colour maps | `site/legend.js` |
| Search: places and typed coordinates | `site/search.js` |
| The UI's basics: elements, menus and dialogs, fields, keys, icons | `site/dom.js`, `menu.js`, `fields.js`, `keys.js`, `icons.js` |
| The frame: the bar, the side panels, a phone's sheet | `site/frame.js` |
| A layer: its sources, variants, legend, credits | `site/catalog.js`, then `site/style.js` |
| Elevation tiles, the coastline cut, inland water; isobaths | `site/clip.js`, `site/gebco.js`, `site/isobaths.js` |
| How a depth was obtained: the lines' two kinds, the layer Only what was measured, a click | `site/origin.js`, `splitByKind` in `site/isobaths.js` |
| Copernicus layers, their times and depths | `site/cmems.js`, `site/values.js` |
| Satellite: Esri's imagery and the visitor's key; the national aerial photos, cut to each country | `site/esri.js`, `site/ortho.js` |
| Readers and writers: Zarr, GeoTIFF, zip (both ways), PNG (written) | `site/zarr.js`, `site/geotiff.js`, `site/zip.js`, `site/png.js` |
| The exports | `site/gis.js`, `site/export.js`, `site/vector.js`, `snapshot` in `site/app.js` |
| The user's images: placement, pixels kept in the browser, tiles, the panel, placing on the map | `site/draw/images.js`, `site/imagestore.js` (with `imagecut-worker.js`), `site/imagepaint.js`, `site/imagetiles.js` (with `imagetile-worker.js`), `site/draw/imagepanel.js`, `placemap.js` |
| The drawing's model, file and rules | `site/draw/document.js`, `file.js` (with `check.js`), `generator.js` |
| Links, snapping, placing, outlines, a line's trace and totals, labels, drags | `site/draw/attach.js`, `snap.js`, `place.js`, `outlines.js`, `lines.js`, `labels.js`, `drag.js` |
| Undo, the selection, saving in the browser | `site/draw/store.js`, `saving.js` |
| Copy and paste; the Library's items; the Draw tab | `site/draw/clipboard.js`, `library.js`, `drawtab.js` |
| The drawing on the map and in the panel | `site/draw/drawing.js` (with `drafting.js`, `dragging.js`, `boxing.js`), `layers.js`, `features.js`, `panel.js` (with `forms.js`, `lineview.js`, `rows.js`, `grid.js`), `tree.js` |
| The bar's tools and its file group (Open, Download, Copy link) | `site/draw/tools.js`, `files.js` |
| A line's elevation profile | `site/draw/profile.js`, `profileFor` in `site/app.js` |
| Geodesy and map maths | `site/geodesy.js`, `site/geo.js` |
| The page's files and the offline areas kept for use without a connection | `site/sw.js`, `site/offline.js` |
| The data builds | `tools/gebco.mjs`, `tools/emodnet.mjs`, `tools/seagrass.mjs`, `tools/breakwaters.mjs`, `tools/cables.mjs`, `tools/coverage.mjs` |
| The tests | `test/`: each says what it covers at its top |
