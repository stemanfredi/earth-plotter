# Depths

Where the depth shading and the isobaths come from, why, and what they can
and cannot say. For whoever uses the map and wonders how far to trust a
line, and for whoever changes this part of the code.

## In one paragraph

The sea's depths come from two public grids. In European seas the page reads
EMODnet's; everywhere else, GEBCO's. Each is drawn as it is: no depth is
corrected, smoothed or invented by this project. A click on the water says
which grid the depth comes from and whether it was measured there or
estimated. Neither grid is a nautical chart, and nothing here is for
navigation.

## The two grids

| | GEBCO 2026 | EMODnet DTM 2024 |
|---|---|---|
| Covers | the world | 36° W to 43° E, north of 15° N; read here north of 30° N, and of 27° N in the Atlantic |
| Cell | 15 arc-seconds, about 460 m | 1/16 arc-minute, about 115 m |
| Made by | one global compilation of many sources | one compilation per European sea basin |
| Says of each cell | how its depth was obtained (a code) | whether it was interpolated (a flag) |

Both are read from the project's data host, as plain files
(`tools/gebco.mjs` and `tools/emodnet.mjs` build them).

## Why EMODnet in Europe

GEBCO builds its grid cell by cell from different kinds of source: soundings,
depths read from satellite images, values predicted from gravity. Where two
kinds meet and disagree, the grid has a step that the seabed does not have.
West of Salamis, cells read from satellite images say 14 m in water that
charts give as 40 m, beside sounded cells that say 55 m near a shore where
charts give 15 to 25 m. The isobaths, drawn faithfully from those cells,
traced the boundaries between sources instead of the seabed.

This is not one bad spot. On the shelf worldwide, two neighbouring GEBCO
cells differ by 10 m and by half their depth in under 1 % of pairs when both
come from the same kind of source, and in 8 to 14 % of pairs when they do
not.

EMODnet's grid is put together sea by sea, by people who know each sea's
data, and it is finer. Measured the same way over all its area, it has
about a fifth fewer such steps than GEBCO (0.65 % of neighbouring cells
against 0.82 %; in the Aegean 2.8 % against 3.4 %), though not everywhere:
on the south coast of Turkey and in the Levant it has slightly more. Fewer
steps is smoother, not proven truer; and how much of its shelf holds its
own soundings varies from over 40 % in the North Sea to 10 % in the Aegean. Compared with a nautical chart at six places from
Liguria to the Dodecanese, it was better than GEBCO at four and equal at
one; at the sixth, where neither has soundings, the two were wrong in
different ways.

## Why its grid whole

An earlier version took EMODnet's cells only where EMODnet has soundings,
and GEBCO's elsewhere. Mixing two grids cell by cell is what GEBCO itself
does, with the same result: seams, each found only by looking. It would also
have left Salamis as it was, since EMODnet has no soundings there: its
values are interpolated, and they follow the charts.

So the rule is one grid per region, taken whole. Wherever EMODnet has water,
its depth is drawn, measured or estimated alike.

## What "interpolated" means

EMODnet flags a cell as interpolated when no sounding falls inside it. The
value is then computed from what lies around: other soundings, depth
contours from charts, an older grid. It is not empty and not flat. An
interpolated gulf has a shape, with its own hollows and rises, and the
isobaths draw that shape like any other.

How good it is varies, and the data does not say. West of Salamis the
interpolated depths agree with the charts. In the Gulf of La Spezia they are
close in the middle and too shallow in a wide band towards the shores.
EMODnet publishes nothing that tells the two cases apart: the flag, the
source reference and the count of values are the same in both. A rule of
this project's own to tell them apart would be a guess about a guess, so
there is none. The depths stay EMODnet's, and the page says what they are.

## How a depth was obtained

One of four words, for every depth of both grids:

- **measured.** By echo sounder, lead line, laser: somebody was there.
- **from a satellite image.** Read from the water's colour: a few metres of
  clear water at most.
- **estimated.** Interpolated, or predicted from gravity, or taken from the
  contours of a chart.
- **not stated.** The publisher does not say.

The word follows a depth to where its publisher took it from:

- EMODnet names a **survey**: measured. Where it also flags the cell as
  interpolated (a tenth of the water of its area), measured if EMODnet counts at
  least one delivered value in the cell, else estimated.
- EMODnet names a **grid compiled by others** (GEBCO's of 2024, the Arctic's
  IBCAO): what GEBCO's type code says of the place, from the release of GEBCO that
  holds the value. Where EMODnet flags the cell as interpolated and counts no value
  in it (100,000 km², half of it Denmark's grid of 2024), estimated: GEBCO may have a
  sounding there, but this depth is not it. (GEBCO's own grid of 2024 apart: EMODnet
  flags all of it, and the code is of that very depth.)
- The depth is **GEBCO's**: its type code.

No information is never read as measured. An earlier version of the page
called surveyed every cell EMODnet does not flag as interpolated. North of 63° N
that was wrong over about 1.3 million km²: EMODnet took those depths from
IBCAO, which is partly predicted from gravity, and does not flag them.

What the count does not say: a delivered value may be a sounding, or a node of
a survey's own finished grid (Ireland's survey of 2000 to 2002 was delivered so,
and is flagged whole). EMODnet does not tell the two apart.

`tools/origin.mjs` makes the data, and says the rule again beside the code.

**A click on the water** gives the depth, the place, whose depth it is and the
word; on hatched water, *Depth not known*. *None here: from the water beside it* means that the grid has land where
the base map has sea: the depth is that of the water beside, fading to the shore.
In EMODnet's area the depth is GEBCO's only where EMODnet has no water
within about 600 m (some ports and lagoons, and coasts it leaves out).

## What the map says at rest

The same answer is on the map's face, by the same rule and from the same
cells (`site/origin.js`). `test/agree.mjs` checks that a line, a click and the
layer agree with the grids' own cells, at places known and at random.

- **The isobaths, from zoom 6.** No isobath is measured: every one is traced
  between depths. Solid means that the depths it is traced on were measured; broken,
  that they were not, or that nobody says: an approximate contour, as nautical
  charts call it and draw it (INT 1, I 31). In
  one sentence: a line is solid where at least half of the cells in a square
  of 16 pixels round it were measured, and a stretch under 24 pixels takes
  its neighbours' kind. Cell by cell the kinds change 57 times in 1000 pixels
  (the mean of ten views), and a third of the line lies in stretches too short
  to see; by the rule they change twice. The price: a part of the line says other
  than the one cell under it, most where measured and interpolated cells alternate
  (the Oslofjord). The click says the cell's own. Below zoom 6 the lines are plain,
  and closed ones smaller than 24 pixels are left out; to zoom 9 the same of those
  not measured, too short for two dashes. Where how a depth was measured could
  not be read, the line is broken and the legend says so.
  A box under *Isobaths* (*Broken where approximate*, ticked at first) draws them all
  solid instead.
- **Only what was measured, at every zoom.** The depths' colours where they were
  measured, paper where they were not, and in the legend how much of the sea
  in view is which. It is the picture for the oceans, where the lines say
  little: ship tracks, and the blank between them.

The shares are counted on the grids' own cells at every zoom. An earlier
version kept at each coarser level the commonest kind of the level below: in
the Tyrrhenian, where one column of cells in nine is flagged interpolated,
four levels of that called the whole sea estimated.

## Comparing the two grids

At the head of the *Sea* group, in Layers, is the one choice: *Depths in
Europe* from *EMODnet*, as described here, or from *GEBCO*, as everywhere
else and as the page drew them before. Each layer drawn from the depths
(*Depth shading*, *Isobaths*, *Only what was measured*) says its source behind its
⋯. The
shading, the isobaths, the depth on a click, a line's elevation profile and
*Only what was measured* all follow it, and a link keeps it. With GEBCO chosen the
depth shading's legend names GEBCO alone, and so do a click and the credits.

It is there so that the choice of grid can be checked by anyone, place by
place, and for the places where EMODnet's estimate is the poorer one.
The GIS export of a view in European seas holds both: GEBCO's cells, and
with EMODnet chosen the depths as drawn there too, from the page's store of
EMODnet's grid (a coarser level of it for a wide view).
There is no third choice for EMODnet's grid alone: what is drawn in European
seas is already that, but for the fallback and the fade to the shore, both
of which a click names.

## The shore

The grids' coastlines are not the base map's. The page cuts every depth to
the OpenStreetMap coastline, so that a line ends on the shore as drawn.
Between the last cell with water and that shore the depth fades to zero over
about a cell's width.

The coastline is not used as a measured depth of 0 m. Tested against
EMODnet's own soundings, a straight slope from the shore reads 5 to 7 m too
shallow in the first hundred metres, because the seabed drops at the
waterline faster than a slope; the fade drawn now reads 2 to 14 m too deep
there. A curved profile is better on steep coasts and worse on flat ones. No
single rule fits, so the simplest is kept, and the 5 m and 10 m lines close
to a steep shore are the least certain on the map.

Land below sea level is never tinted. Sea a grid calls land is drawn as the shore of the
grid's own water for about a cell beyond it (115 or 460 m); farther, it is
hatched grey, *dries, or depth not known*: tidal flats, harbours, reefs. Unknown is not
shallow, and an earlier version that drew 600 m of it in the shallowest class made
most of that class on the Wadden Sea and at Singapore a guess. The edge follows the share of
water among the cells round a place, so it is a curve and not the corners of cells. Inland water is classed once per water body, from the grid at its
shore: at sea level (limans, lagoons, harbour basins) it is drawn as the sea
is, where the grid has water of its own in it; lakes above it are hatched, with
no depth data. The Caspian's depths are measured from its surface
(−28 m), not from sea level.

## The isobaths' depths

The lines are at the depths nautical charts use, more of them as the map is
zoomed in: 3000 and 5000 m from zoom 2 (ridges, trenches, abyssal plains);
200 m (the shelf edge) and every 1000 m from zoom 4; 20, 50, 100 and 500 m
from zoom 6; 10, 30, 300, 1500 and 2500 m from zoom 8; 5 m from zoom 10.
They are traced on the depths as the grids have them, to zoom 12 (about 38 m
per pixel), half a metre deeper than their name: GEBCO is in whole metres, and on a flat shelf
a line at exactly 20 m would follow the edges of its cells. The nautical colours change at the same
half metre, so that a colour's edge lies on its isobath. They are cut to the coastline as the base map draws it at each zoom;
above zoom 14 both are magnified together. The depth shading and the relief go on
too, cut to the coastline of each zoom to 14: above zoom 12 they are magnified, not
finer. One depth is a square of about 15 pixels at zoom 14 in European seas, and
of about 60 elsewhere. A sea turning white there read as deep, or as no data.

## Where the two grids meet

EMODnet's grid reaches south to 15° N, but the page reads it only north of
30° N, and of 27° N in the Atlantic, to keep the Canaries. South of that, in
the Red Sea and off West Africa, not one of its shelf cells holds a sounding
of its own, and the two grids disagree more than anywhere else (over 39 % of
the shelf on the Banc d'Arguin). Those are clear, shallow waters, where
GEBCO's depths read from satellite images are at their best, so GEBCO is
kept there. On the south shore of the Mediterranean EMODnet has no soundings
either, but a sea is not cut in two.

At the edge of that area the two grids are blended over a quarter of a
degree, so that no line breaks there.

## What the lines cannot say

- **Position.** A cell is 115 m or 460 m wide. A line drawn from it cannot
  be placed better than that, however smooth it looks zoomed in.
- **Shoals.** A cell holds the mean depth over its area. A rock shallower
  than its surroundings and smaller than a cell is not there. Charts draw
  the shallowest sounding; these grids do not.
- **Datum.** EMODnet's depths, and GEBCO's surveyed depths in Europe, are
  from the lowest astronomical tide, as charts give them. Where tides are
  large the sea is usually deeper than drawn.
- **Truth.** No open nautical chart exists for most of Europe. The
  comparisons above were made by eye against a commercial chart viewer whose
  source is not stated.

## Beyond Europe

GEBCO's steps between sources remain wherever only GEBCO is read. Some
countries publish open grids of their own waters; each could replace GEBCO
in its region, whole, as EMODnet does (ROADMAP).
