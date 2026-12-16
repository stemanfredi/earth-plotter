// Placing an image on the map (images.js; drawing-ui.md §11), as on tracing paper: the picture over
// the map, see-through; dragged roughly into place (its corners scale it, a handle on a stalk above it
// turns it, the turn said and put back to 0 in the card), then
// pinned: a spot of the picture clicked becomes a pin, dragged to where that spot is on the map or
// given its position typed (a chart's corner, a crossing of its grid: exact by definition). One pin
// holds the picture there and a drag of it turns and scales it about the pin; two fix it; three or more
// fit a scan's skew, and from four each pin says how far it disagrees with the others.
//
// Until two pins hold it, two ghost pins at the picture's corners keep where it was dragged (on Done,
// its placement by eye: images.js roughOf). After each change the ghosts follow the fit, so that
// adding or taking away a pin never moves the picture.

import { h } from '../dom.js';
import { fmtPos, parseLatLon } from '../format.js';
import { pieceBlob } from '../imagestore.js';
import { matrixOf, mul3, piecesFor, drawPieces, pieceCache } from '../imagepaint.js';
import { fitOf, toLonLat, toPixel, toMercator, placementOf, missesOf, roughOf, turnOf, scaleOf, MAX_PINS } from './images.js';
import { mercator, unmercator, D2R, CIRC } from '../geo.js';

const STALK_SRC = 'image-placing-stalk'; // the turning handle's stalk, a map layer
const SHOWN_PIECES = 64; // decoded pieces kept for the view while placing (a large screen needs ~40)

// The map that shows while placing, as padding in px from the map's edges: not under the side panels
// nor the bar, nor the card (top right; on a phone, the lower half); 40 px at the top for the turning
// handle. Where a new picture starts, and what Place on a placed one zooms to (imagepanel.js).
export function room(map) {
  const box = map.getContainer().getBoundingClientRect(), shown = (id) => { const e = document.getElementById(id); return e && !e.hidden && e.offsetWidth ? e.getBoundingClientRect() : null; };
  const side = shown('side'), props = shown('props'), phone = innerWidth < 720, bar = document.getElementById('bar')?.getBoundingClientRect().bottom ?? box.top;
  return { left: Math.max(0, (side && !phone ? side.right : box.left) - box.left) + 10, right: Math.max(0, box.right - (props && !phone ? props.left : box.right)) + (phone ? 10 : 380),
    top: Math.max(0, bar - box.top) + 40, bottom: phone ? box.height / 2 : 30 };
}

// The picture is shown while placed in a canvas over the map's (under the pins and handles), drawn
// again at each frame of the map from the pieces at its screen's resolution: as sharp moving as still,
// at any zoom (the coarsest level first, what is finer over it as it comes). Its tiles stay hidden
// meanwhile (imagepanel.js). Resolves to { pins, rough, opacity }, or null (Cancel).
export async function placeOnMap({ map, drawing, Marker, im, rec }) {
  const W = im.width, H = im.height;
  const pins = im.pins.map((p) => ({ px: [...p.px], at: [...p.at] }));
  const ghosts = [{ px: [0, 0] }, { px: [W, H] }];
  // where it starts: as placed (by pins or by eye), else in the middle of the view, filling most of it, north up
  const start = placementOf(im);
  if (start) ghosts.forEach((g) => { g.at = toLonLat(start, g.px); });
  else {
    const { left, right, top, bottom } = room(map), box = map.getContainer().getBoundingClientRect();
    const [x0, y1] = mercator(map.unproject([left, top]).toArray()), [x1, y0] = mercator(map.unproject([box.width - right, box.height - bottom]).toArray());
    const s = 0.9 * Math.min((x1 - x0) / W, (y1 - y0) / H), cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    ghosts.forEach((g) => { g.at = unmercator([cx + s * (g.px[0] - W / 2), cy - s * (g.px[1] - H / 2)]); });
  }
  const dist2 = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2;
  const farGhost = () => (dist2(ghosts[0].px, pins[0].px) > dist2(ghosts[1].px, pins[0].px) ? ghosts[0] : ghosts[1]);
  const fit = () => fitOf(pins.length >= 2 ? pins : pins.length ? [pins[0], farGhost()] : ghosts);
  const settle = () => { const f = fit(); if (f) ghosts.forEach((g) => { g.at = toLonLat(f, g.px); }); };
  // every ghost (and with one pin, the pin) moved by dx, dy metres of Web Mercator
  const shift = (list, dx, dy) => list.forEach((p) => { const [x, y] = mercator(p.at); p.at = unmercator([x + dx, y + dy]); });

  // ---- the view: the picture at the screen's resolution, over the map ----------------------------
  let opacity = im.opacity; // the image's own: what the card's slider sets is kept
  const view = h('canvas', { class: 'placeview' }), vg = view.getContext('2d');
  view.style.opacity = opacity;
  map.getCanvas().after(view); // over the map, under the markers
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
  }
  map.on('render', frame);

  // ---- a similarity (no pin, or one): its turn and scale, set about a spot ----------------------
  // turn: degrees clockwise from north to the picture's up; scale: metres of Web Mercator a pixel
  // the ghosts placed so that the picture's pixel ap lies at am (Web Mercator), scale s, turned t°
  const turnTo = (ap, am, s, t) => {
    const c = Math.cos(t * D2R), si = Math.sin(t * D2R);
    ghosts.forEach((g) => { const vx = s * (g.px[0] - ap[0]), vy = -s * (g.px[1] - ap[1]); g.at = unmercator([am[0] + vx * c + vy * si, am[1] - vx * si + vy * c]); });
  };
  let shiftKey = false; // Shift held: a turn in 15° steps (a marker's drag carries no keys)
  const keys = (e) => { shiftKey = e.shiftKey; };
  window.addEventListener('keydown', keys); window.addEventListener('keyup', keys);

  // ---- the marks: a pin each (its number); while no pin holds it, a square at each corner (scales it
  // about the opposite one) and a handle on a stalk above its top (turns it about its middle) -------
  const markers = [];
  const CORNER_PX = [[0, 0], [W, 0], [W, H], [0, H]], TOP = [W / 2, 0], MIDDLE = [W / 2, H / 2];
  const cornerMarks = CORNER_PX.map((_, k) => new Marker({ element: h('div', { class: `pinhandle c${k}`, title: 'Drag to scale' }), draggable: true }));
  const turnMark = new Marker({ element: h('div', { class: 'pinturn', title: 'Drag to turn (Shift: 15° steps)' }), draggable: true });
  const handles = [...cornerMarks, turnMark];
  let handlesOn = false, held = null; // held: the mark being dragged (not moved under the pointer)
  const STALK = 28; // px: the turning handle beyond the picture's top
  const stalkEnd = (f) => {
    const t = turnOf(f) * D2R, [x, y] = toMercator(f, TOP), len = (STALK * CIRC) / (512 * 2 ** map.getZoom());
    return [toLonLat(f, TOP), unmercator([x + len * Math.sin(t), y + len * Math.cos(t)])];
  };
  map.addSource(STALK_SRC, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  map.addLayer({ id: STALK_SRC, type: 'line', source: STALK_SRC, paint: { 'line-color': '#b0127a', 'line-width': 1.5 } });
  function placeHandles() {
    const f = fit(), on = !pins.length;
    const ends = on ? stalkEnd(f) : null;
    map.getSource(STALK_SRC)?.setData({ type: 'FeatureCollection', features: on ? [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: ends } }] : [] });
    if (on) {
      cornerMarks.forEach((m, k) => { if (m !== held) m.setLngLat(toLonLat(f, CORNER_PX[k])); });
      if (turnMark !== held) turnMark.setLngLat(ends[1]);
    }
    if (on !== handlesOn) { handles.forEach((m) => (on ? m.addTo(map) : m.remove())); handlesOn = on; } // added once: adding a marker again ends its drag
  }
  map.on('zoom', placeHandles); // the stalk's length is in pixels
  cornerMarks.forEach((m, k) => {
    let o = null, u = null, t = 0;
    m.on('dragstart', () => {
      held = m;
      const f = fit(), opx = CORNER_PX[(k + 2) % 4], dx = CORNER_PX[k][0] - opx[0], dy = -(CORNER_PX[k][1] - opx[1]), r = turnOf(f) * D2R;
      t = turnOf(f); o = { px: opx, at: toMercator(f, opx) };
      u = [dx * Math.cos(r) + dy * Math.sin(r), -dx * Math.sin(r) + dy * Math.cos(r)]; // the diagonal at a scale of 1, turned as the picture
    });
    m.on('drag', () => {
      const ll = m.getLngLat(), [x, y] = mercator([ll.lng, ll.lat]);
      const s = ((x - o.at[0]) * u[0] + (y - o.at[1]) * u[1]) / (u[0] ** 2 + u[1] ** 2); // the pointer along the diagonal: proportions kept
      if (s > 0) { turnTo(o.px, o.at, s, t); update(true); }
    });
    m.on('dragend', () => { held = null; update(); });
  });
  turnMark.on('dragstart', () => { held = turnMark; });
  turnMark.on('drag', () => {
    const f = fit(), c = toMercator(f, MIDDLE), ll = turnMark.getLngLat(), [x, y] = mercator([ll.lng, ll.lat]);
    let t = Math.atan2(x - c[0], y - c[1]) / D2R;
    if (shiftKey) t = Math.round(t / 15) * 15;
    turnTo(MIDDLE, c, scaleOf(f), t); update(true);
  });
  turnMark.on('dragend', () => { held = null; update(); });

  // drawn again after a change; dragging: the card left as it is until it stops
  function update(dragging = false) {
    map.triggerRepaint(); // the view drawn again with the map's next frame
    markers.forEach((m, i) => m.setLngLat(pins[i].at));
    placeHandles();
    renderTurn();
    if (!dragging) renderCard();
  }
  function addMarker(i) {
    const m = new Marker({ element: h('div', { class: 'pinmark' }, String(i + 1)), draggable: true }).setLngLat(pins[i].at).addTo(map);
    let was = null;
    m.on('dragstart', () => { was = mercator(pins[markers.indexOf(m)].at); });
    m.on('drag', () => {
      const p = pins[markers.indexOf(m)], ll = m.getLngLat(), now = mercator([ll.lng, ll.lat]);
      if (pins.length === 1) shift(ghosts, now[0] - was[0], now[1] - was[1]); // one pin: the picture goes with it
      was = now; p.at = [ll.lng, ll.lat];
      update(true);
    });
    m.on('dragend', () => { settle(); update(); });
    markers.push(m);
  }
  pins.forEach((_, i) => addMarker(i));

  // ---- the picture dragged; a click on it pins that spot ------------------------------------------
  const pxAt = (ll) => toPixel(fit(), mercator([ll.lng, ll.lat]));
  const onPicture = (px) => px[0] >= 0 && px[1] >= 0 && px[0] <= W && px[1] <= H;
  let grab = null;
  const down = (e) => {
    if (pins.length >= 2 || (e.originalEvent.touches?.length ?? 1) > 1) return; // two pins hold it: a drag moves the map
    if (e.originalEvent.target?.closest?.('.maplibregl-marker')) return; // a pin or a handle: its own drag
    const px = pxAt(e.lngLat);
    if (!onPicture(px)) return;
    e.preventDefault(); // not the map's pan
    grab = { px, from: mercator([e.lngLat.lng, e.lngLat.lat]) };
  };
  const move = (e) => {
    if (!grab) return;
    const now = mercator([e.lngLat.lng, e.lngLat.lat]);
    if (!pins.length) { shift(ghosts, now[0] - grab.from[0], now[1] - grab.from[1]); grab.from = now; } else {
      // turned and scaled about the pin: the spot grabbed follows the pointer
      const f = fitOf([pins[0], { px: grab.px, at: [e.lngLat.lng, e.lngLat.lat] }]);
      if (f) ghosts.forEach((g) => { g.at = toLonLat(f, g.px); });
    }
    update(true);
  };
  const up = () => { if (grab) { grab = null; update(); } };
  const click = (e) => {
    const px = pxAt(e.lngLat);
    if (!onPicture(px) || pins.length >= MAX_PINS) return;
    pins.push({ px: [Math.round(px[0] * 10) / 10, Math.round(px[1] * 10) / 10], at: [e.lngLat.lng, e.lngLat.lat] });
    addMarker(pins.length - 1);
    settle(); update();
  };
  const events = { mousedown: down, touchstart: down, mousemove: move, touchmove: move, mouseup: up, touchend: up, click };
  for (const [k, f] of Object.entries(events)) map.on(k, f);

  // ---- the card: what to do now, the pins, Done ---------------------------------------------------
  const hint = h('p', { class: 'note' }), list = h('ol', { class: 'pins' });
  const datum = h('p', { class: 'note' }, 'Positions on WGS 84. A chart on another datum (ED50, Roma 40) would be about 100 m off: check the datum note under its title.');
  // the turn, while no two pins decide it: said to a tenth of a degree, and put back to 0 (about the
  // picture's middle, or about its pin)
  const turnText = h('span', {}), zeroBtn = h('button', { type: 'button', class: 'small', title: 'Not turned: its top to the north', onclick: () => {
    const f = fit();
    if (pins.length) turnTo(pins[0].px, mercator(pins[0].at), scaleOf(f), 0); else turnTo(MIDDLE, toMercator(f, MIDDLE), scaleOf(f), 0);
    update();
  } }, '↺ 0°');
  const turnRow = h('div', { class: 'turn' }, turnText, zeroBtn);
  function renderTurn() {
    turnRow.hidden = pins.length >= 2;
    if (turnRow.hidden) return;
    const t = ((turnOf(fit()) + 540) % 360) - 180, a = Math.abs(t);
    turnText.textContent = a < 0.05 ? 'Not turned' : `Turned ${a.toFixed(1)}° ${t > 0 ? 'clockwise' : 'anticlockwise'}`;
    zeroBtn.disabled = a < 0.05;
  }
  const slider = h('input', { type: 'range', min: 0.1, max: 1, step: 0.05, value: opacity, 'aria-label': 'See-through',
    oninput: (e) => { opacity = +e.target.value; view.style.opacity = opacity; } });
  const doneBtn = h('button', { type: 'button', class: 'done' }, 'Done'), cancelBtn = h('button', { type: 'button' }, 'Cancel');
  const card = h('div', { class: 'placecard', role: 'dialog', 'aria-label': `Placing ${im.name || 'the image'}` },
    h('h2', {}, `Placing ${im.name || 'the image'}`), hint, turnRow, list, datum,
    h('label', { class: 'opacity' }, h('span', {}, 'Opacity'), slider),
    h('div', { class: 'fbuttons' }, doneBtn, cancelBtn));
  map.getContainer().append(card);
  const m1 = (v) => (v < 10 ? v.toFixed(1) : String(Math.round(v)));
  // which pin to check: the worst, named alone only when it stands clear of the next (a wrong pin
  // also raises the misses of the pins whose check keeps it: with few pins two can look alike)
  const outlier = (ms) => {
    const order = ms.map((v, i) => [v, i]).sort((a, b) => b[0] - a[0]), [[w, i], [w2, j]] = order;
    if (w < 2) return ''; // within a couple of metres: nothing to check
    return w > 1.5 * w2 + 1 ? ` Pin ${i + 1} disagrees most: check where it is, or its position.` : ` Pins ${i + 1} and ${j + 1} disagree most: check both.`;
  };
  function renderCard() {
    const n = pins.length, m = missesOf(pins), misses = m?.misses ?? null; // with five pins or more, each against the others without it
    const worst = misses ? misses.indexOf(Math.max(...misses)) : -1;
    hint.textContent = n === 0 ? 'Drag the picture roughly into place: its corners scale it, the handle above it turns it. Then click a spot on the picture that you can find on the map, or whose position you know (a corner of a chart’s frame), to pin it.'
      : n === 1 ? 'Drag the pin to where that spot is on the map, or type its position. A drag of the picture now turns and scales it about the pin. Then pin a second spot, far from the first.'
        : n === 2 ? 'Two pins hold it. Pin two more, far apart (a chart’s four corners are best): the picture then fits a scan’s skew, and each pin says how far it disagrees with the others.'
          : n === 3 ? 'Pin one more, far from the others: it checks them.'
            : Math.max(...misses) < 0.05 ? 'Now drag each pin to where its spot is on the map, or type its position.'
            : m.without ? `The pins agree within ${m1(Math.max(...misses))} m, each against the others.${outlier(misses)}`
              : `The pins agree within ${m1(Math.max(...misses))} m. Four pins cannot tell which is off: a fifth, far from the others, measures each against the rest.`;
    list.replaceChildren(...pins.map((p, i) => {
      const input = h('input', { type: 'text', value: fmtPos(p.at[1], p.at[0]), 'aria-label': `Pin ${i + 1}: its position`, spellcheck: 'false',
        onchange: () => {
          const ll = parseLatLon(input.value);
          if (!ll) { input.setAttribute('aria-invalid', 'true'); return; }
          const [x0, y0] = mercator(p.at), [x1, y1] = mercator([ll.lon, ll.lat]);
          if (pins.length === 1) shift(ghosts, x1 - x0, y1 - y0);
          p.at = [ll.lon, ll.lat];
          settle(); update();
          if (!map.getBounds().contains(p.at)) map.easeTo({ center: p.at });
        } });
      return h('li', { class: i === worst && m?.without ? 'worst' : '' }, h('span', { class: 'pinno' }, String(i + 1)), input,
        misses ? h('span', { class: 'miss', title: m.without ? 'How far it lands from its position, placed by the other pins without it' : 'How far it lands from its position, placed by all the pins (a fifth pin measures each against the others)' }, `${m1(misses[i])} m`) : null,
        h('button', { type: 'button', class: 'small', 'aria-label': `Remove pin ${i + 1}`, onclick: () => {
          settle(); // the ghosts where the picture is now: it does not move
          pins.splice(i, 1); markers.splice(i, 1)[0].remove();
          markers.forEach((m, k) => { m.getElement().textContent = String(k + 1); });
          update();
        } }, '×'));
    }));
  }

  drawing.suspended = true;
  if (drawing.tool) drawing.back();
  update();
  return new Promise((resolve) => {
    const key = (e) => { if (e.key === 'Escape' && !e.target.closest?.('input')) { e.preventDefault(); end(null); } };
    function end(answer) {
      for (const [k, f] of Object.entries(events)) map.off(k, f);
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('keydown', keys); window.removeEventListener('keyup', keys);
      map.off('zoom', placeHandles);
      markers.forEach((m) => m.remove()); handles.forEach((m) => m.remove()); card.remove();
      map.off('render', frame); view.remove();
      if (map.getLayer(STALK_SRC)) map.removeLayer(STALK_SRC);
      if (map.getSource(STALK_SRC)) map.removeSource(STALK_SRC);
      drawing.suspended = false;
      resolve(answer);
    }
    window.addEventListener('keydown', key, true);
    cancelBtn.onclick = () => end(null);
    // Done: the pins; with fewer than two, the placement by eye too (no pin invented)
    doneBtn.onclick = () => { settle(); end({ pins, rough: pins.length >= 2 ? null : roughOf(fit(), W, H), opacity }); };
  });
}
