// Placing an image on the map (images.js; drawing-ui.md §11), as on tracing paper: the picture over the
// map, see-through, drawn at the screen's resolution; dragged roughly into place (a square at each corner
// scales it, a round handle on a stalk above it turns it, the turn said and put back to 0 in the card),
// then pinned: a spot of the picture clicked becomes a pin (a crosshair, its number beside it: what is
// dragged), dragged to where that spot is on the map or given its position typed (a chart's corner, a
// crossing of its grid: exact by definition); Alt-dragged, the pin takes another spot of the picture,
// its position kept. One pin holds the picture there and a drag of it turns and scales it about the pin;
// two fix it; three or more fit a scan's skew; from four each pin says how far it lands from its
// position; from five, a perspective may be chosen, each fit's agreement shown. Its crop is set here too
// (Crop: a handle at each corner, what lies outside dimmed). Undo and Redo (Ctrl+Z, Ctrl+Shift+Z) step
// through the placing; Done makes it one change of the drawing, Cancel (Esc) leaves it as it was.
//
// Until two pins hold it, two ghost pins at the picture's corners keep where it was dragged (on Done,
// its placement by eye: images.js roughOf). After each change the ghosts follow the fit, so that adding
// or taking away a pin never moves the picture.

import { h } from '../dom.js';
import { fmtPos, parseLatLon } from '../format.js';
import { pieceBlob } from '../imagestore.js';
import { matrixOf, mul3, apply3, piecesFor, drawPieces, pieceCache } from '../imagepaint.js';
import { fitOf, toLonLat, toPixel, toMercator, missesOf, roughOf, turnOf, scaleOf, cropToPins, placementOf, MAX_PINS, PERSPECTIVE_PINS } from './images.js';
import { mercator, unmercator, D2R, CIRC } from '../geo.js';

const STALK_SRC = 'image-placing-stalk'; // the turning handle's stalk, a map layer
const SHOWN_PIECES = 64; // decoded pieces kept for the view while placing (a large screen needs ~40)
const STALK = 28; // px: the turning handle beyond the picture's top
const UNDO_STEPS = 200;

// The map that shows while placing, as padding in px from the map's edges: not under the side panels
// nor the bar, nor the card (top right; on a phone, the lower half); 40 px at the top for the turning
// handle. Where a new picture starts, and what Place on a placed one zooms to (imagepanel.js).
export function room(map) {
  const box = map.getContainer().getBoundingClientRect(), shown = (id) => { const e = document.getElementById(id); return e && !e.hidden && e.offsetWidth ? e.getBoundingClientRect() : null; };
  const side = shown('side'), props = shown('props'), phone = innerWidth < 720, bar = document.getElementById('bar')?.getBoundingClientRect().bottom ?? box.top;
  return { left: Math.max(0, (side && !phone ? side.right : box.left) - box.left) + 10, right: Math.max(0, box.right - (props && !phone ? props.left : box.right)) + (phone ? 10 : 380),
    top: Math.max(0, bar - box.top) + 40, bottom: phone ? box.height / 2 : 30 };
}

// Resolves to { pins, rough, fit, crop, opacity }, or null (Cancel). The image's tiles stay hidden
// meanwhile (imagepanel.js): the picture is shown here, in a canvas over the map's (under the marks),
// drawn again at each frame of the map from the pieces at its screen's resolution, as sharp moving as
// still (the coarsest level first, what is finer over it as it comes).
export async function placeOnMap({ map, drawing, Marker, im, rec }) {
  const W = im.width, H = im.height;
  const CORNER_PX = [[0, 0], [W, 0], [W, H], [0, H]], TOP = [W / 2, 0], MIDDLE = [W / 2, H / 2];
  // what placing changes, as one state: what Undo steps back to
  let st = { pins: im.pins.map((p) => ({ px: [...p.px], at: [...p.at] })), ghosts: [{ px: [0, 0] }, { px: [W, H] }], fit: im.fit, crop: im.crop?.map((p) => [...p]) ?? null };
  // where it starts: as placed (by pins or by eye), else in the middle of the view, filling most of it, north up
  const start = placementOf(im);
  if (start) st.ghosts.forEach((g) => { g.at = toLonLat(start, g.px); });
  else {
    const { left, right, top, bottom } = room(map), box = map.getContainer().getBoundingClientRect();
    const [x0, y1] = mercator(map.unproject([left, top]).toArray()), [x1, y0] = mercator(map.unproject([box.width - right, box.height - bottom]).toArray());
    const s = 0.9 * Math.min((x1 - x0) / W, (y1 - y0) / H), cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    st.ghosts.forEach((g) => { g.at = unmercator([cx + s * (g.px[0] - W / 2), cy - s * (g.px[1] - H / 2)]); });
  }
  const dist2 = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2;
  const farGhost = () => (dist2(st.ghosts[0].px, st.pins[0].px) > dist2(st.ghosts[1].px, st.pins[0].px) ? st.ghosts[0] : st.ghosts[1]);
  const kind = () => (st.fit === 'perspective' && st.pins.length >= PERSPECTIVE_PINS ? 'perspective' : 'affine');
  const fit = () => { const n = st.pins.length; return n >= 2 ? fitOf(st.pins, kind()) : fitOf(n ? [st.pins[0], farGhost()] : st.ghosts); };
  const settle = () => { const f = fit(); if (f) st.ghosts.forEach((g) => { g.at = toLonLat(f, g.px); }); };
  // the ghosts (and with one pin, the pin) moved by dx, dy metres of Web Mercator
  const shift = (list, dx, dy) => list.forEach((p) => { const [x, y] = mercator(p.at); p.at = unmercator([x + dx, y + dy]); });
  // the ghosts placed so that the picture's pixel ap lies at am (Web Mercator), s metres a pixel, turned t°
  const turnTo = (ap, am, s, t) => {
    const c = Math.cos(t * D2R), si = Math.sin(t * D2R);
    st.ghosts.forEach((g) => { const vx = s * (g.px[0] - ap[0]), vy = -s * (g.px[1] - ap[1]); g.at = unmercator([am[0] + vx * c + vy * si, am[1] - vx * si + vy * c]); });
  };

  // ---- undo, redo: the state before each change ---------------------------------------------------
  const undos = [], redos = [];
  const snap = () => JSON.stringify(st);
  const step = () => { undos.push(snap()); if (undos.length > UNDO_STEPS) undos.shift(); redos.length = 0; }; // before a change
  const back = (from, to) => { if (!from.length) return; to.push(snap()); st = JSON.parse(from.pop()); rebuildPins(); update(); };
  const undo = () => back(undos, redos), redo = () => back(redos, undos);

  // ---- the view: the picture at the screen's resolution, over the map --------------------------------
  let opacity = im.opacity; // the image's own: what the card's slider sets is kept
  const view = h('canvas', { class: 'placeview' }), vg = view.getContext('2d');
  view.style.opacity = opacity;
  map.getCanvas().after(view); // over the map, under the marks
  const shownPieces = pieceCache(SHOWN_PIECES), COARSE = rec.levels - 1;
  const load = (l, i, j) => shownPieces.load(`${l}/${i}/${j}`, async () => createImageBitmap(await pieceBlob(im.file.sha256, l, i, j))).then(() => map.triggerRepaint(), () => {});
  // Web Mercator metres → the canvas's px: exact from three points (the map's projection is affine in them)
  function screenMatrix(r) {
    const c = map.getCenter(), m0 = mercator([c.lng, c.lat]), d = 1000;
    const p0 = map.project(c), p1 = map.project(unmercator([m0[0] + d, m0[1]])), p2 = map.project(unmercator([m0[0], m0[1] + d]));
    const a = (p1.x - p0.x) / d, b = (p2.x - p0.x) / d, e = (p1.y - p0.y) / d, f = (p2.y - p0.y) / d;
    return [r * a, r * b, r * (p0.x - a * m0[0] - b * m0[1]), r * e, r * f, r * (p0.y - e * m0[0] - f * m0[1]), 0, 0, 1];
  }
  function frame() {
    const r = devicePixelRatio || 1, cw = map.getCanvas().clientWidth, ch = map.getCanvas().clientHeight, w = Math.round(cw * r), hh = Math.round(ch * r);
    if (view.width !== w || view.height !== hh) { view.width = w; view.height = hh; view.style.width = `${cw}px`; view.style.height = `${ch}px`; }
    vg.setTransform(1, 0, 0, 1, 0, 0);
    vg.clearRect(0, 0, w, hh);
    const m = mul3(screenMatrix(r), matrixOf(fit()));
    const { l, list } = piecesFor(rec, m, w, hh), pieces = [];
    const coarse = shownPieces.get(`${COARSE}/0/0`); // the whole picture, coarse: always there under the rest
    if (coarse) pieces.push([COARSE, 0, 0, coarse]); else load(COARSE, 0, 0);
    if (l < COARSE) for (const [i, j] of list) { const b = shownPieces.get(`${l}/${i}/${j}`); if (b) pieces.push([l, i, j, b]); else load(l, i, j); }
    drawPieces(vg, m, pieces);
    const crop = shownCrop();
    if (crop) { // what the crop leaves out, dimmed; its outline dashed
      const path = (pts) => pts.forEach((p, k) => { const [x, y] = apply3(m, p); if (k) vg.lineTo(x, y); else vg.moveTo(x, y); });
      vg.beginPath(); path(CORNER_PX); vg.closePath(); path(crop); vg.closePath();
      vg.fillStyle = 'rgba(20, 30, 40, 0.45)'; vg.fill('evenodd');
      vg.beginPath(); path(crop); vg.closePath();
      vg.setLineDash([6 * r, 4 * r]); vg.lineWidth = 1.5 * r; vg.strokeStyle = '#b0127a'; vg.stroke(); vg.setLineDash([]);
    }
  }
  map.on('render', frame);

  // ---- keys: Shift and Alt held (a marker's drag carries none); Undo, Redo, Esc -------------------------
  let shiftKey = false, altKey = false;
  const held = (e) => { shiftKey = e.shiftKey; altKey = e.altKey; };
  window.addEventListener('keydown', held); window.addEventListener('keyup', held);
  window.addEventListener('blur', () => { shiftKey = altKey = false; });

  // ---- the marks: pins; while no pin holds it, the corners' squares and the turning handle; crop handles --
  const markers = [];
  const cornerMarks = CORNER_PX.map((_, k) => new Marker({ element: h('div', { class: `pinhandle c${k}`, title: 'Drag to scale' }), draggable: true }));
  const turnMark = new Marker({ element: h('div', { class: 'pinturn', title: 'Drag to turn (Shift: 15° steps)' }), draggable: true });
  const handles = [...cornerMarks, turnMark];
  let handlesOn = false, grabbed = null; // grabbed: the mark being dragged (not moved under the pointer)
  const stalkEnd = (f) => {
    const t = turnOf(f) * D2R, [x, y] = toMercator(f, TOP), len = (STALK * CIRC) / (512 * 2 ** map.getZoom());
    return [toLonLat(f, TOP), unmercator([x + len * Math.sin(t), y + len * Math.cos(t)])];
  };
  map.addSource(STALK_SRC, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  map.addLayer({ id: STALK_SRC, type: 'line', source: STALK_SRC, paint: { 'line-color': '#b0127a', 'line-width': 1.5 } });
  function placeHandles() {
    const f = fit(), on = !st.pins.length && !cropping;
    const ends = on ? stalkEnd(f) : null;
    map.getSource(STALK_SRC)?.setData({ type: 'FeatureCollection', features: on ? [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: ends } }] : [] });
    if (on) {
      cornerMarks.forEach((m, k) => { if (m !== grabbed) m.setLngLat(toLonLat(f, CORNER_PX[k])); });
      if (turnMark !== grabbed) turnMark.setLngLat(ends[1]);
    }
    if (on !== handlesOn) { handles.forEach((m) => (on ? m.addTo(map) : m.remove())); handlesOn = on; } // added once: adding a marker again ends its drag
    placeCropMarks();
  }
  map.on('zoom', placeHandles); // the stalk's length is in pixels
  cornerMarks.forEach((m, k) => {
    let o = null, u = null, t = 0;
    m.on('dragstart', () => {
      step(); grabbed = m;
      const f = fit(), opx = CORNER_PX[(k + 2) % 4], dx = CORNER_PX[k][0] - opx[0], dy = -(CORNER_PX[k][1] - opx[1]), r = turnOf(f) * D2R;
      t = turnOf(f); o = { px: opx, at: toMercator(f, opx) };
      u = [dx * Math.cos(r) + dy * Math.sin(r), -dx * Math.sin(r) + dy * Math.cos(r)]; // the diagonal at a scale of 1, turned as the picture
    });
    m.on('drag', () => {
      const ll = m.getLngLat(), [x, y] = mercator([ll.lng, ll.lat]);
      const s = ((x - o.at[0]) * u[0] + (y - o.at[1]) * u[1]) / (u[0] ** 2 + u[1] ** 2); // the pointer along the diagonal: proportions kept
      if (s > 0) { turnTo(o.px, o.at, s, t); update(true); }
    });
    m.on('dragend', () => { grabbed = null; update(); });
  });
  turnMark.on('dragstart', () => { step(); grabbed = turnMark; });
  turnMark.on('drag', () => {
    const f = fit(), c = toMercator(f, MIDDLE), ll = turnMark.getLngLat(), [x, y] = mercator([ll.lng, ll.lat]);
    let t = Math.atan2(x - c[0], y - c[1]) / D2R;
    if (shiftKey) t = Math.round(t / 15) * 15;
    turnTo(MIDDLE, c, scaleOf(f), t); update(true);
  });
  turnMark.on('dragend', () => { grabbed = null; update(); });

  // a pin: a crosshair on its spot (letting clicks through), its number up and to the right, what is
  // dragged: to its place on the map; with Alt, to another spot of the picture (the picture held still
  // meanwhile; then it moves so that the new spot lies at the pin's position)
  function addMarker(i) {
    const no = h('span', { class: 'pinno', title: 'Drag to where this spot is on the map (Alt-drag: pin another spot of the picture instead)' }, String(i + 1));
    const m = new Marker({ element: h('div', { class: 'pinmark' }, no), draggable: true }).setLngLat(st.pins[i].at).addTo(map);
    let was = null, alt = null; // alt: the fit the picture is held at while a pin's spot is moved
    m.on('dragstart', () => {
      step(); grabbed = m;
      const p = st.pins[markers.indexOf(m)];
      was = mercator(p.at);
      alt = altKey ? fit() : null;
      m.getElement().classList.toggle('respot', !!alt);
    });
    m.on('drag', () => {
      if (alt) return; // the crosshair alone goes to the new spot
      const p = st.pins[markers.indexOf(m)], ll = m.getLngLat(), now = mercator([ll.lng, ll.lat]);
      if (st.pins.length === 1) shift(st.ghosts, now[0] - was[0], now[1] - was[1]); // one pin: the picture goes with it
      was = now; p.at = [ll.lng, ll.lat];
      update(true);
    });
    m.on('dragend', () => {
      grabbed = null;
      m.getElement().classList.remove('respot');
      if (alt) {
        const p = st.pins[markers.indexOf(m)], ll = m.getLngLat(), px = toPixel(alt, mercator([ll.lng, ll.lat]));
        if (onPicture(px)) {
          if (st.pins.length === 1) { const [x, y] = toMercator(alt, px), [X, Y] = mercator(p.at); shift(st.ghosts, X - x, Y - y); } // the picture moved as it is, the new spot to the pin
          p.px = [Math.round(px[0] * 10) / 10, Math.round(px[1] * 10) / 10];
        } else undos.pop(); // off the picture: nothing changed
        alt = null;
      }
      settle(); update();
    });
    markers.push(m);
  }
  function rebuildPins() {
    markers.splice(0).forEach((m) => m.remove());
    st.pins.forEach((_, i) => addMarker(i));
  }
  rebuildPins();

  // ---- the crop: its handles while cropping (dragged over the picture), the outline always shown -------
  let cropping = false;
  const shownCrop = () => st.crop ?? (cropping ? CORNER_PX : null);
  const cropMarks = [];
  function placeCropMarks() {
    const want = cropping ? shownCrop() : [];
    if (cropMarks.length !== want.length) {
      cropMarks.splice(0).forEach((m) => m.remove());
      want.forEach((_, k) => {
        const m = new Marker({ element: h('div', { class: 'crophandle', title: 'Drag onto the frame' }), draggable: true });
        m.on('dragstart', () => { step(); grabbed = m; st.crop ??= CORNER_PX.map((p) => [...p]); });
        m.on('drag', () => {
          const ll = m.getLngLat(), px = toPixel(fit(), mercator([ll.lng, ll.lat]));
          st.crop[k] = [Math.round(Math.max(0, Math.min(W, px[0])) * 10) / 10, Math.round(Math.max(0, Math.min(H, px[1])) * 10) / 10]; // on the picture
          map.triggerRepaint();
        });
        m.on('dragend', () => { grabbed = null; update(); });
        cropMarks.push(m.setLngLat(toLonLat(fit(), want[k])).addTo(map));
      });
    }
    const f = fit();
    cropMarks.forEach((m, k) => { if (m !== grabbed) m.setLngLat(toLonLat(f, want[k])); });
  }

  // ---- the picture dragged; a click on it pins that spot --------------------------------------------
  const pxAt = (ll) => toPixel(fit(), mercator([ll.lng, ll.lat]));
  const onPicture = (px) => px[0] >= 0 && px[1] >= 0 && px[0] <= W && px[1] <= H;
  let grab = null;
  const down = (e) => {
    if (st.pins.length >= 2 || (e.originalEvent.touches?.length ?? 1) > 1) return; // two pins hold it: a drag moves the map
    if (e.originalEvent.target?.closest?.('.maplibregl-marker')) return; // a pin or a handle: its own drag
    const px = pxAt(e.lngLat);
    if (!onPicture(px)) return;
    e.preventDefault(); // not the map's pan
    grab = { px, from: mercator([e.lngLat.lng, e.lngLat.lat]), moved: false };
  };
  const move = (e) => {
    if (!grab) return;
    if (!grab.moved) { step(); grab.moved = true; }
    const now = mercator([e.lngLat.lng, e.lngLat.lat]);
    if (!st.pins.length) { shift(st.ghosts, now[0] - grab.from[0], now[1] - grab.from[1]); grab.from = now; } else {
      // turned and scaled about the pin: the spot grabbed follows the pointer
      const f = fitOf([st.pins[0], { px: grab.px, at: [e.lngLat.lng, e.lngLat.lat] }]);
      if (f) st.ghosts.forEach((g) => { g.at = toLonLat(f, g.px); });
    }
    update(true);
  };
  const up = () => { if (grab) { const moved = grab.moved; grab = null; if (moved) update(); } };
  const click = (e) => {
    if (cropping || e.originalEvent.target?.closest?.('.maplibregl-marker')) return;
    const px = pxAt(e.lngLat);
    if (!onPicture(px) || st.pins.length >= MAX_PINS) return;
    step();
    st.pins.push({ px: [Math.round(px[0] * 10) / 10, Math.round(px[1] * 10) / 10], at: [e.lngLat.lng, e.lngLat.lat] });
    addMarker(st.pins.length - 1);
    settle(); update();
  };
  const events = { mousedown: down, touchstart: down, mousemove: move, touchmove: move, mouseup: up, touchend: up, click };
  for (const [k, f] of Object.entries(events)) map.on(k, f);

  // ---- the card: what to do now, the turn, the pins, the fit, the crop, Done -------------------------
  const m1 = (v) => (v < 10 ? v.toFixed(1) : String(Math.round(v)));
  const hint = h('p', { class: 'note' }), list = h('ol', { class: 'pins' });
  const datum = h('p', { class: 'note' }, 'Positions on WGS 84. A chart on another datum (ED50, Roma 40) would be about 100 m off: check the datum note under its title.');
  // the turn, while no two pins decide it: said to a tenth of a degree, and put back to 0 (about the
  // picture's middle, or about its pin)
  const turnText = h('span', {}), zeroBtn = h('button', { type: 'button', class: 'small', title: 'Not turned: its top to the north', onclick: () => {
    step();
    const f = fit();
    if (st.pins.length) turnTo(st.pins[0].px, mercator(st.pins[0].at), scaleOf(f), 0); else turnTo(MIDDLE, toMercator(f, MIDDLE), scaleOf(f), 0);
    update();
  } }, '↺ 0°');
  const turnRow = h('div', { class: 'turn' }, turnText, zeroBtn);
  // the fit, from five pins: each one's agreement, the one pressed used
  const fitBtns = ['affine', 'perspective'].map((k) => h('button', { type: 'button', onclick: () => { if (st.fit === k) return; step(); st.fit = k; settle(); update(); } }));
  const fitRow = h('div', { class: 'seg fitchoice', role: 'group', 'aria-label': 'Fit' }, fitBtns);
  // the crop
  const cropBtn = h('button', { type: 'button', onclick: () => { cropping = !cropping; update(); } });
  const toPinsBtn = h('button', { type: 'button', onclick: () => { step(); st.crop = cropToPins(st.pins); update(); } }, 'Crop to the pins');
  const wholeBtn = h('button', { type: 'button', onclick: () => { step(); st.crop = null; update(); } }, 'Whole picture');
  const cropRow = h('div', { class: 'fbuttons cropbtns' }, cropBtn, toPinsBtn, wholeBtn);
  const undoBtn = h('button', { type: 'button', class: 'small', title: 'Undo (Ctrl+Z)', 'aria-label': 'Undo', onclick: undo }, '↶');
  const redoBtn = h('button', { type: 'button', class: 'small', title: 'Redo (Ctrl+Shift+Z)', 'aria-label': 'Redo', onclick: redo }, '↷');
  const slider = h('input', { type: 'range', min: 0.1, max: 1, step: 0.05, value: opacity, 'aria-label': 'Opacity',
    oninput: (e) => { opacity = +e.target.value; view.style.opacity = opacity; } });
  const doneBtn = h('button', { type: 'button', class: 'done' }, 'Done'), cancelBtn = h('button', { type: 'button' }, 'Cancel');
  const card = h('div', { class: 'placecard', role: 'dialog', 'aria-label': `Placing ${im.name || 'the image'}` },
    h('div', { class: 'placehead' }, h('h2', {}, `Placing ${im.name || 'the image'}`), undoBtn, redoBtn),
    hint, turnRow, list, fitRow, datum, cropRow,
    h('label', { class: 'opacity' }, h('span', {}, 'Opacity'), slider),
    h('div', { class: 'fbuttons' }, doneBtn, cancelBtn));
  map.getContainer().append(card);
  function renderTurn() {
    turnRow.hidden = st.pins.length >= 2;
    if (turnRow.hidden) return;
    const t = ((turnOf(fit()) + 540) % 360) - 180, a = Math.abs(t);
    turnText.textContent = a < 0.05 ? 'Not turned' : `Turned ${a.toFixed(1)}° ${t > 0 ? 'clockwise' : 'anticlockwise'}`;
    zeroBtn.disabled = a < 0.05;
  }
  // which pin to check: the worst, named alone only when it stands clear of the next (a wrong pin
  // also raises the misses of the pins whose check keeps it: with few pins two can look alike)
  const outlier = (ms) => {
    const order = ms.map((v, i) => [v, i]).sort((a, b) => b[0] - a[0]), [[w, i], [w2, j]] = order;
    if (w < 2) return ''; // within a couple of metres: nothing to check
    return w > 1.5 * w2 + 1 ? ` Pin ${i + 1} disagrees most: check where it is, or its position.` : ` Pins ${i + 1} and ${j + 1} disagree most: check both.`;
  };
  function renderCard() {
    const n = st.pins.length, m = missesOf(st.pins, kind()), misses = m?.misses ?? null; // from five pins (six in perspective), each against the others without it
    const worst = misses ? misses.indexOf(Math.max(...misses)) : -1;
    hint.textContent = cropping ? 'Drag the crop’s corners onto the frame: only what lies inside will show. Crop again when done.'
      : n === 0 ? 'Drag the picture roughly into place: its corners scale it, the round handle turns it. Then click a spot on it that you can find on the map, or whose position you know (a corner of a chart’s frame), to pin it.'
        : n === 1 ? 'Drag pin 1 by its number to where its spot is on the map, or type its position. A drag of the picture now turns and scales it about the pin. Then pin a second spot, far from the first.'
          : n === 2 ? 'Two pins hold it. Pin two more, far apart (a chart’s four corners are best): then each says how far it lands from its position.'
            : n === 3 ? 'Pin one more, far from the others: it checks them.'
              : Math.max(...misses) < 0.05 ? 'Now drag each pin to where its spot is on the map, or type its position.'
                : m.without ? `The pins agree within ${m1(Math.max(...misses))} m, each against the others.${outlier(misses)}`
                  : `The pins agree within ${m1(Math.max(...misses))} m. ${n === 4 && kind() === 'affine' ? 'Four pins' : 'These pins'} cannot tell which is off: one more, far from the others, measures each against the rest.`;
    list.replaceChildren(...st.pins.map((p, i) => {
      const input = h('input', { type: 'text', value: fmtPos(p.at[1], p.at[0]), 'aria-label': `Pin ${i + 1}: its position`, spellcheck: 'false',
        onchange: () => {
          const ll = parseLatLon(input.value);
          if (!ll) { input.setAttribute('aria-invalid', 'true'); return; }
          step();
          const [x0, y0] = mercator(p.at), [x1, y1] = mercator([ll.lon, ll.lat]);
          if (st.pins.length === 1) shift(st.ghosts, x1 - x0, y1 - y0);
          p.at = [ll.lon, ll.lat];
          settle(); update();
          if (!map.getBounds().contains(p.at)) map.easeTo({ center: p.at });
        } });
      return h('li', { class: i === worst && m?.without ? 'worst' : '' }, h('span', { class: 'pinno' }, String(i + 1)), input,
        misses ? h('span', { class: 'miss', title: m.without ? 'How far it lands from its position, placed by the other pins without it' : 'How far it lands from its position, placed by all the pins (one more pin measures each against the others)' }, `${m1(misses[i])} m`) : null,
        h('button', { type: 'button', class: 'small', 'aria-label': `Remove pin ${i + 1}`, onclick: () => {
          step();
          settle(); // the ghosts where the picture is now: it does not move
          st.pins.splice(i, 1); markers.splice(i, 1)[0].remove();
          markers.forEach((mk, k) => { mk.getElement().querySelector('.pinno').textContent = String(k + 1); });
          update();
        } }, '×'));
    }));
    // the fit, from five pins: both agreements, the one used pressed
    fitRow.hidden = n < PERSPECTIVE_PINS;
    if (!fitRow.hidden) {
      ['affine', 'perspective'].forEach((k, i) => {
        const mk = missesOf(st.pins, k), w = mk ? Math.max(...mk.misses) : null;
        fitBtns[i].textContent = `${k === 'affine' ? 'Straight' : 'Perspective'}${w == null ? '' : ` · within ${m1(w)} m`}`;
        fitBtns[i].setAttribute('aria-pressed', String(kind() === k));
        fitBtns[i].title = k === 'affine' ? 'Shift, scale, turn and skew: a scan or a photo taken square on' : 'A keystone too: a scan fed askew, a photo taken at an angle';
      });
    }
    cropBtn.textContent = cropping ? 'Crop: done' : st.crop ? 'Crop…' : 'Crop…';
    cropBtn.setAttribute('aria-pressed', String(cropping));
    toPinsBtn.disabled = !cropToPins(st.pins);
    wholeBtn.hidden = !st.crop;
    undoBtn.disabled = !undos.length; redoBtn.disabled = !redos.length;
    if (drawing.suspended) drawing.onChange('draft'); // the bar's Undo and Redo too
  }
  // drawn again after a change; dragging: the card left as it is until it stops
  function update(dragging = false) {
    map.triggerRepaint(); // the view drawn again with the map's next frame
    markers.forEach((mk, i) => { if (mk !== grabbed) mk.setLngLat(st.pins[i].at); });
    placeHandles();
    renderTurn();
    if (!dragging) renderCard();
  }

  if (drawing.tool) drawing.back();
  drawing.suspended = { undo, redo, canUndo: () => undos.length > 0, canRedo: () => redos.length > 0 }; // the bar's and the dock's Undo and Redo step through the placing
  drawing.onChange('draft');
  update();
  return new Promise((resolve) => {
    // Esc: Cancel; Ctrl+Z, Ctrl+Shift+Z (Ctrl+Y): the placing's own undo and redo, not the drawing's
    const key = (e) => {
      const typing = e.target.closest?.('input');
      if (e.key === 'Escape' && !typing) { e.preventDefault(); end(null); return; }
      if (typing || !(e.ctrlKey || e.metaKey) || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === 'z' || k === 'y') { e.preventDefault(); e.stopImmediatePropagation(); if (k === 'y' || e.shiftKey) redo(); else undo(); }
    };
    function end(answer) {
      for (const [k, f] of Object.entries(events)) map.off(k, f);
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('keydown', held); window.removeEventListener('keyup', held);
      map.off('zoom', placeHandles);
      markers.forEach((m) => m.remove()); handles.forEach((m) => m.remove()); cropMarks.forEach((m) => m.remove()); card.remove();
      map.off('render', frame); view.remove();
      if (map.getLayer(STALK_SRC)) map.removeLayer(STALK_SRC);
      if (map.getSource(STALK_SRC)) map.removeSource(STALK_SRC);
      drawing.suspended = null;
      drawing.onChange('draft'); // the bar's Undo and Redo the drawing's again
      resolve(answer);
    }
    window.addEventListener('keydown', key, true);
    cancelBtn.onclick = () => end(null);
    // Done: the pins; with fewer than two, the placement by eye too (no pin invented)
    doneBtn.onclick = () => { settle(); end({ pins: st.pins, rough: st.pins.length >= 2 ? null : roughOf(fit(), W, H), fit: kind(), crop: st.crop, opacity }); };
  });
}
