// The drawing's images (images.js) in the Layers panel and on the map: a group "Images" (the panel's last) with a row
// each (its switch; behind its ⋯ its opacity, Place…, crop to the pins, Rename, Remove, its file), and
// Add image…; each placed image a raster layer over the base map and its depth shading, under every
// other layer (the first in the list on top). The pixels: imagestore.js, cut by imagecut-worker.js,
// drawn by imagetiles.js.

import { h, store } from '../dom.js';
import { icon, UI_ICON } from '../icons.js';
import { note, askText, ask } from '../menu.js';
import { newId } from './document.js';
import { addImage, imageOf, fitOf, footprint, metresPerPixel, toLonLat, placementOf, fitKind, missesOf, cropToPins } from './images.js';
import { imageRecord } from '../imagestore.js';
import { show, hide, TILE_PX } from '../imagetiles.js';
import { placeOnMap, room } from './placemap.js';
import { CIRC, D2R } from '../geo.js';

const OPEN = 'earthplotter.images.open'; // the group open, kept in this browser as the other groups are
const BEFORE = 'gebco-tid'; // the first layer over the base map and the depth shading (style.js)
const layerId = (id) => `image-${id}`;
// a short text for what a layer draws (its file, pins, crop): a new one when that changes
const hashOf = (t) => { let x = 2166136261; for (let i = 0; i < t.length; i++) x = Math.imul(x ^ t.charCodeAt(i), 16777619); return (x >>> 0).toString(36); };

// cuts files one at a time (imagecut-worker.js)
let worker = null, queue = Promise.resolve();
function cut(file, progress) {
  const run = () => new Promise((resolve, reject) => {
    worker ??= new Worker(new URL('../imagecut-worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }) => { if (data.progress != null) progress(data.progress); else if (data.error) reject(new Error(data.error)); else resolve(data); };
    worker.onerror = (e) => { worker.terminate(); worker = null; reject(new Error(e.message || 'the picture could not be read')); };
    worker.postMessage({ file });
  });
  const p = queue.then(run, run);
  queue = p.catch(() => {});
  return p;
}

export function createImages(map, drawing, Marker) {
  const recs = new Map(); // sha256 → its record (imagestore.js), or null: not in this browser
  const recOf = async (sha) => { if (!recs.has(sha)) recs.set(sha, (await imageRecord(sha).catch(() => null)) ?? null); return recs.get(sha); };
  const onMap = new Map(); // image id → the key its layer draws (imagetiles.js show)
  const opened = new Set(); // the rows whose ⋯ is open
  let busy = ''; // what is being prepared, said under the list

  // ---- the map ------------------------------------------------------------------------------------
  // the image being placed (placemap.js): drawn with the fit being made, uncropped, see-through;
  // hidden while dragged (its preview alone) { id, fit, dragging, opacity }
  let placing = null;
  let seq = 0;
  async function sync() {
    const n = ++seq, ims = drawing.doc.images;
    await Promise.all(ims.map((im) => recOf(im.file.sha256)));
    if (n !== seq || !map.getLayer(BEFORE)) return; // a newer change; the style not there yet (load: sync again)
    const want = new Map();
    for (const im of ims) {
      const rec = recs.get(im.file.sha256), p = placing?.id === im.id ? placing : null;
      let fit = rec && (p ? p.fit : placementOf(im));
      if (!fit) continue;
      if (fit.kind === 'perspective') fit = fitOf(im.pins); // tiles draw affines only, for now: the pins' affine
      const clip = !p && im.crop ? im.crop : null;
      want.set(im.id, { im, rec, fit, clip, visible: p ? !p.dragging : im.visible, opacity: p ? p.opacity : im.opacity,
        key: p?.dragging && onMap.has(im.id) ? onMap.get(im.id) : `${im.id}~${hashOf(JSON.stringify([im.file.sha256, fit, clip]))}` }); // dragged: its tiles kept, hidden
    }
    for (const [id, key] of onMap) {
      if (want.get(id)?.key === key) continue;
      if (map.getLayer(layerId(id))) map.removeLayer(layerId(id));
      if (map.getSource(layerId(id))) map.removeSource(layerId(id));
      hide(key); onMap.delete(id);
    }
    for (const { im, rec, fit, clip, visible, opacity, key } of want.values()) {
      if (!onMap.has(im.id)) {
        show(key, { sha: im.file.sha256, rec, fit, clip });
        const at = (clip ?? [[0, 0], [im.width, 0], [im.width, im.height], [0, im.height]]).map((px) => toLonLat(fit, px)), lons = at.map((q) => q[0]), lats = at.map((q) => q[1]);
        // tiles up to the zoom where a tile's pixel is half the picture's (sharp on a fine screen); past it, enlarged
        const z = Math.log2(CIRC / TILE_PX / metresPerPixel(fit)) + 1;
        map.addSource(layerId(im.id), { type: 'raster', tiles: [`image://${key}/{z}/{x}/{y}`], tileSize: TILE_PX, maxzoom: Math.max(0, Math.min(22, Math.ceil(z))),
          bounds: [Math.min(...lons), Math.max(-85, Math.min(...lats)), Math.max(...lons), Math.min(85, Math.max(...lats))] });
        map.addLayer({ id: layerId(im.id), type: 'raster', source: layerId(im.id), paint: { 'raster-fade-duration': 0 } }, BEFORE);
        onMap.set(im.id, key);
      }
      map.setPaintProperty(layerId(im.id), 'raster-opacity', opacity);
      map.setLayoutProperty(layerId(im.id), 'visibility', visible ? 'visible' : 'none');
    }
    for (const im of [...ims].reverse()) if (onMap.has(im.id)) map.moveLayer(layerId(im.id), BEFORE); // the first on top
    if (map.getLayer('image-placing')) map.moveLayer('image-placing', placing && map.getLayer(layerId(placing.id)) ? layerId(placing.id) : BEFORE); // the preview under the sharp tiles
  }
  if (map.loaded()) sync(); else map.once('load', sync);

  // ---- adding, placing ----------------------------------------------------------------------------
  const picker = h('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp,image/*', hidden: true });
  let picked = null;
  picker.addEventListener('change', () => { const f = picker.files?.[0]; picker.value = ''; if (f) picked?.(f); });
  const choose = (then) => { picked = then; picker.click(); };

  // the file cut and kept in this browser: { sha256, width, height }, or null (said why)
  async function prepare(file) {
    if (!/^image\//.test(file.type)) { note(`${file.name}: not a picture`); return null; }
    navigator.storage?.persist?.(); // asked once: the browser may otherwise clear what it keeps when space runs short
    const say = (t) => { busy = t; render(); };
    say(`Preparing ${file.name}…`);
    try {
      const r = await cut(file, (p) => say(`Preparing ${file.name}… ${Math.round(p * 100)} %`));
      recs.set(r.sha256, (await imageRecord(r.sha256)) ?? null);
      return r;
    } catch (e) { note(`${file.name}: ${e.message}`); return null; } finally { say(''); }
  }
  // a new image: at the top of the list, then placed
  async function add(file) {
    const r = await prepare(file);
    if (!r) return;
    let id = null;
    drawing.change((doc) => { id = newId(doc); addImage(doc, id, { name: file.name, size: file.size, sha256: r.sha256 }, r.width, r.height); });
    opened.add(id);
    place(id, true);
  }
  // the file of an image this browser does not hold (the drawing opened elsewhere): asked for, and
  // checked to be the same picture
  async function relocate(id) {
    const im = imageOf(drawing.doc, id);
    choose(async (file) => {
      const r = await prepare(file);
      if (!r || !imageOf(drawing.doc, id)) return;
      if (r.sha256 === im.file.sha256) { sync(); render(); return; }
      const same = r.width === im.width && r.height === im.height;
      const ok = await ask('Another file', `${file.name} is not the file this image was placed with (${im.file.name || 'no name'})${same ? ', though of the same size' : `: it is ${r.width} × ${r.height} px, the image ${im.width} × ${im.height}`}. Use it, placed as the other was?`, [[true, 'Use it']]);
      if (ok) drawing.change((doc) => { Object.assign(imageOf(doc, id), { file: { name: file.name, size: file.size, sha256: r.sha256 }, width: r.width, height: r.height }); });
    });
  }
  async function place(id, first = false) {
    const im = imageOf(drawing.doc, id), rec = im && (await recOf(im.file.sha256));
    if (!rec || placing) return;
    placing = { id, fit: null, dragging: false, opacity: im.opacity };
    if (!first && placementOf(im)) { const at = footprint({ ...im, crop: null }); map.fitBounds(bboxOf(at), { padding: room(map), maxZoom: 18, duration: 0 }); } // in sight, clear of the card
    const done = await placeOnMap({ map, drawing, Marker, im, rec, before: layerId(id),
      show: (fit, dragging, opacity = placing.opacity) => { Object.assign(placing, { fit, dragging, opacity }); sync(); } });
    placing = null;
    if (done && imageOf(drawing.doc, id)) drawing.change((doc) => { Object.assign(imageOf(doc, id), { pins: done.pins.map((q) => ({ px: [...q.px], at: [...q.at] })), rough: done.rough, opacity: done.opacity }); });
    else sync();
  }
  const bboxOf = (at) => [[Math.min(...at.map((p) => p[0])), Math.min(...at.map((p) => p[1]))], [Math.max(...at.map((p) => p[0])), Math.max(...at.map((p) => p[1]))]];

  // ---- the panel's group --------------------------------------------------------------------------
  const list = h('ul', {}), status = h('p', { class: 'note', role: 'status' }), count = h('span', { class: 'count', title: 'Images shown' });
  const block = h('details', { 'data-group': 'images', open: store.get(OPEN) === '1', ontoggle: (e) => store.set(OPEN, e.target.open ? '1' : '0') }, h('summary', {}, h('span', { class: 'gname' }, 'Images'), count),
    list, h('div', { class: 'imagefoot' }, h('button', { type: 'button', class: 'small', onclick: () => choose(add) }, 'Add image…'), status), picker);
  const edit = (id, fn) => drawing.change((doc) => { const im = imageOf(doc, id); if (im) fn(im); });

  function row(im) {
    const rec = recs.get(im.file.sha256), fit = placementOf(im), n = im.pins.length, m = n >= 2 ? missesOf(im.pins, fitKind(im)) : null;
    const sw = h('input', { type: 'checkbox', role: 'switch', class: 'switch', id: `im-${im.id}`, checked: im.visible, onchange: (e) => edit(im.id, (x) => { x.visible = e.target.checked; }) });
    const hint = rec === null ? 'file needed' : !fit ? 'not placed' : '';
    const slider = h('input', { type: 'range', min: 0, max: 1, step: 0.05, value: im.opacity,
      oninput: (e) => { drawing.preview((doc) => { imageOf(doc, im.id).opacity = +e.target.value; }); if (map.getLayer(layerId(im.id))) map.setPaintProperty(layerId(im.id), 'raster-opacity', +e.target.value); },
      onchange: () => drawing.change(() => {}) }); // the preview made one undo step
    const mid = [im.width / 2, im.height / 2], lat = fit && toLonLat(fit, mid)[1], ground = fit && metresPerPixel(fit, mid) * Math.cos(lat * D2R);
    const within = m && Math.max(...m.misses), m1 = (v) => (v < 10 ? v.toFixed(1) : String(Math.round(v)));
    const crop = cropToPins(im.pins);
    const info = h('div', { class: 'info', hidden: !opened.has(im.id) },
      h('label', { class: 'opacity' }, h('span', {}, 'Opacity'), slider),
      h('div', { class: 'fbuttons' }, // the crop: its own outline (Place brings handles to set it); here, the pins' outline, or none
        h('button', { type: 'button', disabled: !crop, title: crop ? 'Show only what lies inside the pins' : 'Needs three pins or more', onclick: () => edit(im.id, (x) => { x.crop = crop; }) }, 'Crop to the pins'),
        im.crop ? h('button', { type: 'button', onclick: () => edit(im.id, (x) => { x.crop = null; }) }, 'Whole picture') : null),
      h('div', { class: 'fbuttons' },
        rec ? h('button', { type: 'button', onclick: () => place(im.id) }, fit ? 'Place again…' : 'Place…') : h('button', { type: 'button', onclick: () => relocate(im.id) }, 'Choose its file…'),
        h('button', { type: 'button', onclick: async () => { const t = await askText('Rename image', 'Name', im.name); if (t != null) edit(im.id, (x) => { x.name = t.trim(); }); } }, 'Rename…'),
        h('button', { type: 'button', onclick: () => { opened.delete(im.id); drawing.change((doc) => { doc.images = doc.images.filter((x) => x.id !== im.id); }); note(`${im.name || 'Image'} removed (Undo brings it back)`); } }, 'Remove')),
      h('p', {}, h('b', {}, 'File '), `${im.file.name || '—'} · ${im.width.toLocaleString('en')} × ${im.height.toLocaleString('en')} px${rec === null ? ' · not in this browser' : ''}`),
      fit ? h('p', {}, h('b', {}, 'Placed '), `${n >= 2 ? `by ${n} pins${fitKind(im) === 'perspective' ? ', in perspective' : ''}` : n ? 'by eye and one pin' : 'by eye'}${m ? `, agreeing within ${m1(within)} m${m.without ? ' (each against the others)' : ''}` : ''}; a pixel ${ground < 10 ? ground.toFixed(2) : Math.round(ground)} m`) : null);
    const more = h('button', { class: 'more', type: 'button', title: 'Opacity, placing and file', 'aria-label': `More on ${im.name || 'the image'}`, 'aria-expanded': String(opened.has(im.id)),
      onclick: (e) => { info.hidden = !info.hidden; info.hidden ? opened.delete(im.id) : opened.add(im.id); e.currentTarget.setAttribute('aria-expanded', String(!info.hidden)); } }, icon(...UI_ICON.more));
    return h('li', { class: `item${hint ? ' dim' : ''}` },
      h('div', { class: 'line' }, h('label', { class: 'name', for: sw.id }, im.name || 'Image', h('span', { class: 'hint' }, hint)), more, sw), info);
  }
  async function render() {
    await Promise.all(drawing.doc.images.map((im) => recOf(im.file.sha256)));
    list.replaceChildren(...drawing.doc.images.map(row));
    const shown = drawing.doc.images.filter((im) => im.visible && recs.get(im.file.sha256) && placementOf(im)).length;
    count.textContent = shown ? String(shown) : '';
    status.textContent = busy;
    status.hidden = !busy;
  }
  render();

  return {
    block,
    // the document changed: the map's layers and the rows follow
    changed() { sync(); render(); },
    // a picture dropped on the map
    add,
  };
}
