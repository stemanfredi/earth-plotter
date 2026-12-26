// The drawing's images (images.js) in the Layers panel and on the map: a group "Images" (the panel's last) with a row
// each (its switch; behind its ⋯ its opacity, Place…, Rename, Remove, its order, its file), and
// Add image…; each placed image a raster layer over the base map and its depth shading, under every
// other layer (the first in the list on top). The pixels: imagestore.js, cut by imagecut-worker.js,
// drawn by imagetiles.js.

import { h, store, NARROW } from '../dom.js';
import { icon, UI_ICON } from '../icons.js';
import { note, askText, ask, dialog } from '../menu.js';
import { newId } from './document.js';
import { addImage, imageOf, moveImage, footprint, cornersOf, metresPerPixel, toLonLat, placementOf, fitKind, missesOf } from './images.js';
import { fmtBytes as MB, fmtMetres as m1, escapeHtml } from '../format.js';
import { imageRecord, records, forget, pieceBlob, storageState } from '../imagestore.js';
import { show, hide, TILE_PX, RENDER_PX } from '../imagetiles.js';
import { placeOnMap, room } from './placemap.js';
import { CIRC, D2R } from '../geo.js';

const OPEN = 'earthplotter.images.open'; // the group open, kept in this browser as the other groups are
const BEFORE = 'depth-paper'; // the first layer over the base map, the depth shading and its relief (style.js)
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

export function createImages(map, drawing, Marker, frame) {
  const recs = new Map(); // sha256 → its record (imagestore.js), or null: not in this browser
  const recOf = async (sha) => { if (!recs.has(sha)) recs.set(sha, (await imageRecord(sha).catch(() => null)) ?? null); return recs.get(sha); };
  const onMap = new Map(); // image id → the key its layer draws (imagetiles.js show)
  const opened = new Set(); // the rows whose ⋯ is open
  let busy = ''; // what is being prepared, said under the list

  // ---- the map ------------------------------------------------------------------------------------
  // the ID of the image being placed (placemap.js), whose tiles are hidden meanwhile (it shows it itself)
  let placing = null;
  let seq = 0;
  async function sync() {
    const n = ++seq, ims = drawing.doc.images;
    await Promise.all(ims.map((im) => recOf(im.file.sha256)));
    if (n !== seq || !map.getLayer(BEFORE)) return; // a newer change; the style not there yet (load: sync again)
    const want = new Map();
    for (const im of ims) {
      const rec = recs.get(im.file.sha256), fit = rec && placementOf(im);
      if (!fit) continue;
      const clip = im.crop;
      want.set(im.id, { im, rec, fit, clip, visible: im.visible && placing !== im.id, opacity: im.opacity, key: `${im.id}~${hashOf(JSON.stringify([im.file.sha256, fit, clip]))}` });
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
        const at = footprint(im), lons = at.map((q) => q[0]), lats = at.map((q) => q[1]);
        // tiles up to the zoom where a tile's pixels (RENDER_PX a side) are the picture's, at its finest
        // (a perspective's differ); past it, enlarged: the picture has no more to show
        const z = Math.log2(CIRC / RENDER_PX / Math.min(...cornersOf(im).map((px) => metresPerPixel(fit, px))));
        map.addSource(layerId(im.id), { type: 'raster', tiles: [`image://${key}/{z}/{x}/{y}`], tileSize: TILE_PX, maxzoom: Math.max(0, Math.min(22, Math.ceil(z))),
          bounds: [Math.min(...lons), Math.max(-85, Math.min(...lats)), Math.max(...lons), Math.min(85, Math.max(...lats))] });
        map.addLayer({ id: layerId(im.id), type: 'raster', source: layerId(im.id), paint: { 'raster-fade-duration': 0 } }, BEFORE);
        onMap.set(im.id, key);
      }
      map.setPaintProperty(layerId(im.id), 'raster-opacity', opacity);
      map.setLayoutProperty(layerId(im.id), 'visibility', visible ? 'visible' : 'none');
    }
    for (const im of [...ims].reverse()) if (onMap.has(im.id)) map.moveLayer(layerId(im.id), BEFORE); // the first on top
  }
  if (map.loaded()) sync(); else map.once('load', sync);

  // ---- adding, placing ----------------------------------------------------------------------------
  const picker = h('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp,image/*', hidden: true });
  let picked = null;
  picker.addEventListener('change', () => { const fs = [...(picker.files ?? [])]; picker.value = ''; if (fs.length) picked?.(picker.multiple ? fs : fs[0]); });
  // a file chosen: then(file); several (many): then([files])
  const choose = (then, many = false) => { picked = then; picker.multiple = many; picker.click(); };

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
  // pictures added (Add image…, dropped on the map), one after another: each the picture of images of the
  // drawing waiting for their file (the drawing opened in another browser), found again as they were
  // placed; else a new image, at the top of the list, then placed
  async function add(files) {
    for (const file of files) {
      const waiting = new Set(drawing.doc.images.filter((im) => recs.get(im.file.sha256) === null).map((im) => im.file.sha256));
      const r = await prepare(file);
      if (!r) continue;
      if (waiting.has(r.sha256)) {
        const names = drawing.doc.images.filter((im) => im.file.sha256 === r.sha256).map((im) => im.name || 'Image');
        sync(); render();
        note(`${names.join(', ')}: ${names.length > 1 ? 'their' : 'its'} picture found, placed as before`);
        continue;
      }
      let id = null;
      drawing.change((doc) => { id = newId(doc); addImage(doc, id, { name: file.name, size: file.size, sha256: r.sha256 }, r.width, r.height); });
      opened.add(id);
      await place(id, true);
    }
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
    placing = id;
    sync(); render();
    // out of sight: brought into it, clear of the card (in sight, the view is left as it is: zoomed in to be precise)
    if (!first && placementOf(im)) { const box = bboxOf(footprint({ ...im, crop: null })), v = map.getBounds(); if (!(box[0][0] < v.getEast() && box[1][0] > v.getWest() && box[0][1] < v.getNorth() && box[1][1] > v.getSouth())) map.fitBounds(box, { padding: room(map), maxZoom: 18, duration: 0 }); }
    const fold = NARROW.matches && frame?.tab === 'layers'; // a phone's sheet folded away while placing, back after
    if (fold) frame.toggleTab('layers');
    const done = await placeOnMap({ map, drawing, Marker, im, rec });
    placing = null;
    if (fold && !frame.tab) frame.toggleTab('layers');
    if (done && imageOf(drawing.doc, id)) drawing.change((doc) => { Object.assign(imageOf(doc, id), done); });
    sync(); render(); // its tiles back (also when Done changed nothing)
  }
  const bboxOf = (at) => [[Math.min(...at.map((p) => p[0])), Math.min(...at.map((p) => p[1]))], [Math.max(...at.map((p) => p[0])), Math.max(...at.map((p) => p[1]))]];

  // ---- the panel's group --------------------------------------------------------------------------
  const list = h('ul', {}), status = h('p', { class: 'note', role: 'status' }), count = h('span', { class: 'count', title: 'Images shown' });
  const block = h('details', { 'data-group': 'images', open: store.get(OPEN) === '1', ontoggle: (e) => store.set(OPEN, e.target.open ? '1' : '0') }, h('summary', {}, h('span', { class: 'gname' }, 'Images'), count),
    list, h('div', { class: 'imagefoot' }, h('div', { class: 'fbuttons' }, h('button', { type: 'button', class: 'small', title: 'One picture or several: a picture this drawing is waiting for is found again as it was placed', onclick: () => choose(add, true) }, 'Add image…'),
      h('button', { type: 'button', class: 'small', title: 'The pictures kept in this browser: their space, the drawings that use them; delete them', onclick: () => kept() }, 'In this browser…')), status), picker);
  // a row dragged onto another: put before it (the upper half of the row) or after it (the lower);
  // the first row drawn on top. One undo step. With a mouse (a finger: Move up, Move down in its ⋯)
  let dragged = null;
  const target = (e) => { const r = e.target.closest?.('li[data-id]'); if (!r || !dragged || r.dataset.id === dragged) return null; const b = r.getBoundingClientRect(); return { r, after: e.clientY > b.top + b.height / 2 }; };
  const unmark = () => list.querySelectorAll('.drop, .dropafter').forEach((x) => x.classList.remove('drop', 'dropafter'));
  list.addEventListener('dragstart', (e) => { if (e.target.closest?.('input, button')) return; dragged = e.target.closest?.('li[data-id]')?.dataset.id ?? null; if (dragged) { e.dataTransfer.setData('application/x-earthplotter-image', dragged); e.dataTransfer.effectAllowed = 'move'; } });
  list.addEventListener('dragover', (e) => { const t = target(e); if (!t) return; e.preventDefault(); unmark(); t.r.classList.add(t.after ? 'dropafter' : 'drop'); });
  list.addEventListener('dragleave', (e) => { if (!list.contains(e.relatedTarget)) unmark(); });
  list.addEventListener('dragend', () => { dragged = null; unmark(); });
  list.addEventListener('drop', (e) => {
    const t = target(e);
    if (!t) return;
    e.preventDefault();
    const id = dragged;
    drawing.change((doc) => { const others = doc.images.filter((x) => x.id !== id), i = others.findIndex((x) => x.id === t.r.dataset.id); moveImage(doc, id, i + (t.after ? 1 : 0)); });
  });
  const edit = (id, fn) => drawing.change((doc) => { const im = imageOf(doc, id); if (im) fn(im); });

  function row(im, at, count) {
    const rec = recs.get(im.file.sha256), fit = placementOf(im), n = im.pins.length, m = n >= 2 ? missesOf(im.pins, fitKind(im)) : null;
    const sw = h('input', { type: 'checkbox', role: 'switch', class: 'switch', id: `im-${im.id}`, checked: im.visible, onchange: (e) => edit(im.id, (x) => { x.visible = e.target.checked; }) });
    const hint = placing === im.id ? 'placing…' : rec === null ? 'file needed' : !fit ? 'not placed' : '';
    // its picture not in this browser: asked for on its row (the same file is found too by Add image…)
    const needed = rec === null ? h('button', { type: 'button', class: 'small', title: 'The picture this image was placed with: it is checked to be the same', onclick: () => relocate(im.id) }, 'Choose its file…') : null;
    const slider = h('input', { type: 'range', min: 0, max: 1, step: 0.05, value: im.opacity,
      oninput: (e) => { drawing.preview((doc) => { imageOf(doc, im.id).opacity = +e.target.value; }); if (map.getLayer(layerId(im.id))) map.setPaintProperty(layerId(im.id), 'raster-opacity', +e.target.value); },
      onchange: () => drawing.change(() => {}) }); // the preview made one undo step
    const mid = [im.width / 2, im.height / 2], lat = fit && toLonLat(fit, mid)[1], ground = fit && metresPerPixel(fit, mid) * Math.cos(lat * D2R);
    const within = m && Math.max(...m.misses);
    const credit = h('input', { type: 'text', value: im.credit, placeholder: 'Whose picture: © its publisher', spellcheck: 'false',
      onchange: (e) => edit(im.id, (x) => { x.credit = e.target.value.trim(); }) });
    const info = h('div', { class: 'info', hidden: !opened.has(im.id) },
      h('label', { class: 'opacity' }, h('span', {}, 'Opacity'), slider),
      h('label', { class: 'opacity credit', title: 'Named in the map\'s credits and in exports while the picture shows' }, h('span', {}, 'Credit'), credit),
      h('div', { class: 'fbuttons' },
        rec ? h('button', { type: 'button', onclick: () => place(im.id) }, fit ? 'Place again…' : 'Place…') : null,
        h('button', { type: 'button', onclick: async () => { const t = await askText('Rename image', 'Name', im.name); if (t != null) edit(im.id, (x) => { x.name = t.trim(); }); } }, 'Rename…'),
        h('button', { type: 'button', onclick: () => { opened.delete(im.id); drawing.change((doc) => { doc.images = doc.images.filter((x) => x.id !== im.id); }); note(`${im.name || 'Image'} removed (Undo brings it back)`); } }, 'Remove')),
      count > 1 ? h('div', { class: 'fbuttons' }, // the order: the first drawn on top (a finger's way too: rows are dragged with a mouse)
        h('button', { type: 'button', disabled: at === 0, title: 'Drawn over the image above it', onclick: () => drawing.change((doc) => moveImage(doc, im.id, at - 1)) }, 'Move up'),
        h('button', { type: 'button', disabled: at === count - 1, title: 'Drawn under the image below it', onclick: () => drawing.change((doc) => moveImage(doc, im.id, at + 1)) }, 'Move down')) : null,
      h('p', {}, h('b', {}, 'File '), `${im.file.name || '—'} · ${im.width.toLocaleString('en')} × ${im.height.toLocaleString('en')} px${rec === null ? ' · not in this browser' : ''}`),
      fit ? h('p', {}, h('b', {}, 'Placed '), `${n >= 2 ? `by ${n} pins${fitKind(im) === 'perspective' ? ', in perspective' : ''}` : n ? 'by eye and one pin' : 'by eye'}${m ? `, agreeing within ${m1(within)} m${m.without ? ' (each against the others)' : ''}` : ''}; a pixel ${ground < 10 ? ground.toFixed(2) : Math.round(ground)} m`) : null);
    const more = h('button', { class: 'more', type: 'button', title: 'Opacity, placing and file', 'aria-label': `More on ${im.name || 'the image'}`, 'aria-expanded': String(opened.has(im.id)),
      onclick: (e) => { info.hidden = !info.hidden; info.hidden ? opened.delete(im.id) : opened.add(im.id); e.currentTarget.setAttribute('aria-expanded', String(!info.hidden)); } }, icon(...UI_ICON.more));
    return h('li', { class: `item${hint ? ' dim' : ''}`, 'data-id': im.id, draggable: count > 1 ? 'true' : 'false' },
      h('div', { class: 'line' }, h('label', { class: 'name', for: sw.id }, im.name || 'Image', h('span', { class: 'hint' }, hint)), needed, more, sw), info);
  }
  async function render() {
    await Promise.all(drawing.doc.images.map((im) => recOf(im.file.sha256)));
    list.replaceChildren(...drawing.doc.images.map((im, i, all) => row(im, i, all.length)));
    const shown = drawing.doc.images.filter((im) => im.visible && recs.get(im.file.sha256) && placementOf(im)).length;
    count.textContent = shown ? String(shown) : '';
    status.textContent = busy;
    status.hidden = !busy;
  }
  render();

  // ---- the pictures kept in this browser ----------------------------------------------------------
  // Each: a preview, its file, the space it takes, the drawings in this browser that use it (or none),
  // Delete (asked again when a drawing uses it: that drawing then says "file needed"). At the foot,
  // Delete the unused, the space all take and the browser allows, and whether it may clear them.
  async function kept() {
    const body = h('div', { class: 'keptpics' }), urls = [];
    const gone = async (shas) => { for (const sha of shas) { await forget(sha); recs.delete(sha); } sync(); render(); fill(); };
    async function fill() {
      const [all, state] = await Promise.all([records(), storageState()]), used = drawing.saving.picturesUsed();
      const names = new Map(drawing.doc.images.map((im) => [im.file.sha256, im.file.name]));
      urls.splice(0).forEach((u) => URL.revokeObjectURL(u));
      const rows = await Promise.all(all.map(async (r) => {
        const b = await pieceBlob(r.sha256, r.levels - 1, 0, 0).catch(() => null), url = b ? URL.createObjectURL(b) : null;
        if (url) urls.push(url);
        const by = used.get(r.sha256) ?? [];
        let sure = false;
        const del = h('button', { type: 'button', class: 'small', onclick: () => {
          if (by.length && !sure) { sure = true; del.textContent = `Delete: ${by.length > 1 ? `${by.length} drawings use it` : 'a drawing uses it'}`; del.classList.add('warn'); return; }
          gone([r.sha256]);
        } }, 'Delete');
        return h('li', {}, url ? h('img', { src: url, alt: '' }) : h('span', { class: 'noimg' }),
          h('div', { class: 'kname' }, h('b', {}, r.name || names.get(r.sha256) || `${r.width} × ${r.height} px`),
            h('span', {}, `${MB(r.stored)} · ${by.length ? `used by ${by.join(', ')}` : 'not used by any drawing'}`)), del);
      }));
      const unused = all.filter((r) => !used.has(r.sha256));
      body.replaceChildren(...[ // (null left out: replaceChildren would write it)
        all.length ? h('ul', {}, rows) : h('p', {}, 'No pictures kept in this browser.'),
        unused.length ? h('div', { class: 'fbuttons' }, h('button', { type: 'button', onclick: () => gone(unused.map((r) => r.sha256)) }, `Delete the unused (${unused.length}, ${MB(unused.reduce((n, r) => n + (r.stored ?? 0), 0))})`)) : null,
        h('p', { class: 'note' }, `Pictures: ${MB(all.reduce((n, r) => n + (r.stored ?? 0), 0))}. This page in all: ${MB(state.used)} of the ${MB(state.quota)} this browser allows it.`,
          state.persisted === false ? ' This browser may clear what the page keeps when it runs short of space: a drawing would then ask for its pictures again.' : ''),
        h('p', { class: 'note' }, 'Only drawings saved in this browser are counted: a drawing kept only as a file asks for its pictures again once they are deleted.')].filter(Boolean));
    }
    await fill();
    await dialog('Pictures in this browser', () => body, [], 'Close');
    urls.forEach((u) => URL.revokeObjectURL(u));
  }

  return {
    block,
    // the document changed: the map's layers and the rows follow
    changed() { sync(); render(); },
    // pictures dropped on the map ([files])
    add,
    // the credits of the pictures shown that meet the view (meets([w, s, e, n])), as credits' markup
    credits: (meets) => drawing.doc.images.filter((im) => im.credit && im.visible && onMap.has(im.id) && meets(bboxOf(footprint(im)).flat())).map((im) => escapeHtml(im.credit)),
  };
}
