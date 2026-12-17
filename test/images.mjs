#!/usr/bin/env node
// The user's images (docs/drawing-ui.md §11) in headless Chrome, with no network but the site's own
// server, on pictures the test draws itself (a frame, a grid, a circle): added and prepared, placed by
// eye and by pins (clicked, typed, dragged, Alt-dragged), their agreement, the fit chosen, Undo and Redo
// while placing, the crop, the order, the drawing's file, "file needed" and the file chosen again,
// Pictures in this browser; and the placing card on a phone.
//   CHROME=/path/to/chrome npm run images     (default: /usr/bin/google-chrome)
import { start, until as untilOn } from './browser.mjs';

const { browser, base, check, section, finish } = await start();
const offline = async (opts) => {
  const c = await browser.newContext({ locale: 'en-US', serviceWorkers: 'block', ...opts });
  await c.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, (r) => r.abort());
  return c;
};
// the page: no tiles come (no network), only the style is waited for
async function open(ctx) {
  const page = await ctx.newPage();
  await page.addInitScript(() => { localStorage.setItem('earthplotter.frame', JSON.stringify({ tab: 'layers' })); localStorage.setItem('earthplotter.images.open', '1'); });
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && !/Failed to load resource|ERR_FAILED|net::/.test(m.text()) && page.errors.push(m.text().slice(0, 200)));
  await page.goto(`${base}#v=14.6/40.447/17.240`);
  await page.waitForFunction(() => window.map?.isStyleLoaded?.() && window.drawing, null, { timeout: 90000 });
  return page;
}
// a picture drawn in the page, as a JPEG file: w × h, its frame at FRAME (pixels), a grid, a circle
const W = 3000, H = 2000, FRAME = [[150, 120], [2850, 110], [2860, 1880], [155, 1890]];
const picture = (page, colour) => page.evaluate(async ([w, h, frame, c]) => {
  const cv = new OffscreenCanvas(w, h), g = cv.getContext('2d');
  g.fillStyle = c; g.fillRect(0, 0, w, h);
  g.strokeStyle = '#222'; g.lineWidth = 6; g.beginPath(); frame.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.closePath(); g.stroke();
  g.lineWidth = 2; for (let x = 450; x < w; x += 450) { g.beginPath(); g.moveTo(x, 110); g.lineTo(x, 1890); g.stroke(); }
  g.fillStyle = '#7ab'; g.beginPath(); g.arc(w / 2, h / 2, 300, 0, 7); g.fill();
  return [...new Uint8Array(await (await cv.convertToBlob({ type: 'image/jpeg', quality: 0.9 })).arrayBuffer())];
}, [W, H, FRAME, colour]).then((bytes) => Buffer.from(bytes));
// the frame's corners where they are (WGS 84), and a spot inside: an affine of them (the pins agree)
const AT = [[17.215, 40.4583333], [17.2645, 40.4583333], [17.2645, 40.4358333], [17.215, 40.4358333]];
const spotAt = (px) => { // bilinear in the frame's corners: exact for this test's near-rectangle
  const u = (px[0] - 150) / 2700, v = (px[1] - 115) / 1770;
  return [AT[0][0] + u * (AT[1][0] - AT[0][0]), AT[0][1] + v * (AT[3][1] - AT[0][1])];
};
const dm = (v, p, n) => { const a = Math.abs(v), d = Math.floor(a); return `${d}°${((a - d) * 60).toFixed(4)}′${v >= 0 ? p : n}`; };
const typed = ([lon, lat]) => `${dm(lat, 'N', 'S')} ${dm(lon, 'E', 'W')}`;

let pg = null, id1 = null, id2 = null;
const until = (fn, arg, ms) => untilOn(pg, fn, arg, ms);
const images = () => pg.evaluate(() => drawing.doc.images.map((im) => ({ id: im.id, name: im.name, pins: im.pins.length, rough: !!im.rough, fit: im.fit, crop: im.crop, opacity: im.opacity })));
const hint = (id) => pg.textContent(`details[data-group=images] li[data-id="${id}"] .hint`);
const info = (id) => pg.$$eval(`details[data-group=images] li[data-id="${id}"] .info p`, (ps) => ps.map((p) => p.textContent).join(' | '));
// the ⋯ of an image's row opened
const opened = async (id) => { if (!(await pg.isVisible(`li[data-id="${id}"] .info`))) await pg.click(`li[data-id="${id}"] .more`); };
// a pixel of an image's picture on the screen, as the drawing places it
const screenOf = (id, px) => pg.evaluate(async ([i, p]) => {
  const I = await import('./draw/images.js'), t = I.placementOf(drawing.doc.images.find((x) => x.id === i)), q = map.project(I.toLonLat(t, p)), r = map.getCanvas().getBoundingClientRect();
  return [r.left + q.x, r.top + q.y];
}, [id, px]);
const add = async (bytes, name) => {
  const [c] = await Promise.all([pg.waitForEvent('filechooser'), pg.click('.imagefoot button:has-text("Add image")')]);
  await c.setFiles({ name, mimeType: 'image/jpeg', buffer: bytes });
  return until(() => !!document.querySelector('.placecard'), null, 60000);
};
const fits = () => pg.$$eval('.fitchoice button', (bs) => bs.map((b) => b.getAttribute('aria-pressed') === 'true'));
const pinCount = () => pg.$$eval('.placecard .pins li', (ls) => ls.length);

await section('an image added: prepared, placed by eye, kept by its rough placement', async () => {
  const ctx = await offline({ viewport: { width: 1400, height: 900 }, acceptDownloads: true });
  pg = await open(ctx);
  const bytes = await picture(pg, '#fbf8ef');
  check(await add(bytes, 'test-one.jpg'), 'Add image…: prepared, then placing on the map (the card shown)');
  [id1] = (await images()).map((x) => x.id);
  check(await hint(id1) === 'placing…', 'its row says it is being placed');
  check(await pg.$$eval('.pinhandle', (es) => es.length) === 4 && !!(await pg.$('.pinturn')), 'no pin yet: a square at each corner, a turning handle');
  check(await pg.$eval('.placecard input[type=range]', (r) => r.value) === '0.6', 'its opacity: a new image\'s, 0.6');
  // dragged, then turned and back to 0
  const [x, y] = await pg.evaluate(() => { const r = map.getCanvas().getBoundingClientRect(); return [r.left + r.width * 0.45, r.top + r.height * 0.55]; });
  await pg.mouse.move(x, y); await pg.mouse.down(); await pg.mouse.move(x + 30, y + 20, { steps: 5 }); await pg.mouse.up();
  const t = await (await pg.$('.pinturn')).boundingBox();
  await pg.mouse.move(t.x + t.width / 2, t.y + t.height / 2); await pg.mouse.down(); await pg.mouse.move(t.x + 80, t.y + 10, { steps: 6 }); await pg.mouse.up();
  check(/Turned [\d.]+° clockwise/.test(await pg.textContent('.placecard .turn span')), `turned by its handle: "${await pg.textContent('.placecard .turn span')}"`);
  await pg.click('.placecard .turn button');
  check(await pg.textContent('.placecard .turn span') === 'Not turned', '↺ 0° puts it back');
  await pg.click('.placecard button.done');
  const im = (await images())[0];
  check(im.pins === 0 && im.rough, 'Done with no pin: placed by eye (rough), no pin made up');
  check(await until((i) => !!map.getLayer(`image-${i}`) && map.getLayoutProperty(`image-${i}`, 'visibility') !== 'none', id1), 'its tiles on the map');
  check(/Placed by eye/.test(await info(id1)), `its ⋯ says so: ${await info(id1)}`);
  check(!pg.errors.length, `no errors ${pg.errors.join(' | ')}`);
});

await section('placed by pins: clicked, typed, agreeing; the fit; Undo and Redo while placing; Alt-drag', async () => {
  await opened(id1);
  await pg.click(`li[data-id="${id1}"] .info button:has-text("Place again")`);
  await pg.waitForSelector('.placecard');
  const spots = [...FRAME, [1500, 1000]];
  for (const px of spots) { const [x, y] = await screenOf(id1, px); await pg.mouse.click(x, y); }
  check(await pinCount() === 5, 'five clicks on the picture: five pins');
  for (const [i, px] of spots.entries()) { const inp = (await pg.$$('.placecard .pins input'))[i]; await inp.fill(typed(spotAt(px))); await inp.press('Enter'); }
  const misses = await pg.$$eval('.placecard .miss', (ms) => ms.map((m) => parseFloat(m.textContent)));
  check(misses.length === 5 && Math.max(...misses) < 15, `their positions typed: each against the others within a few metres (${misses.join(', ')} m)`);
  check(/each against the others/.test(await pg.textContent('.placecard .note')), 'the card says they are measured each against the others');
  // the picture where the positions put it, in view (the map follows a position typed off screen)
  await pg.evaluate(() => map.jumpTo({ center: [17.24, 40.447], zoom: 13.6 }));
  await pg.waitForTimeout(300);
  // Alt-drag pin 5's number: another spot of the picture, its position kept; it then disagrees
  const before = await pg.$eval('.placecard .pins li:nth-child(5) input', (i) => i.value);
  const n5 = await (await pg.$$('.pinmark .pinno'))[4].boundingBox();
  await pg.keyboard.down('Alt');
  await pg.mouse.move(n5.x + n5.width / 2, n5.y + n5.height / 2); await pg.mouse.down(); await pg.mouse.move(n5.x + 60, n5.y + 45, { steps: 6 }); await pg.mouse.up();
  await pg.keyboard.up('Alt');
  check(await pg.$eval('.placecard .pins li:nth-child(5) input', (i) => i.value) === before, 'Alt-drag: the pin\'s position kept');
  const after = await pg.$$eval('.placecard .miss', (ms) => ms.map((m) => parseFloat(m.textContent)));
  check(after[4] > Math.max(...misses) + 20, `its spot moved on the picture: against the others it now disagrees (${after.join(', ')} m)`);
  await pg.click('.placecard h2'); // off the inputs
  await pg.keyboard.press('Control+z');
  check(Math.max(...(await pg.$$eval('.placecard .miss', (ms) => ms.map((m) => parseFloat(m.textContent))))) < 15, 'Ctrl+Z (the placing\'s undo, not the drawing\'s): its spot back');
  // the fit
  check((await fits()).join() === 'true,false', 'five pins: Straight and Perspective offered, Straight pressed');
  await pg.click('.fitchoice button:nth-child(2)');
  check((await fits()).join() === 'false,true', 'Perspective chosen');
  await pg.click('.placecard h2');
  await pg.keyboard.press('Control+z');
  check((await fits()).join() === 'true,false', 'Ctrl+Z: back to Straight');
  await pg.click('#bar button[title^="Redo"]');
  check((await fits()).join() === 'false,true', 'the bar\'s Redo: Perspective again');
  await pg.click('#bar button[title^="Undo"]');
  check((await fits()).join() === 'true,false', 'the bar\'s Undo: Straight (one step: the spot moved stays undone)');
  await pg.click('#bar button[title^="Redo"]');
  check(await pinCount() === 5 && (await images()).length === 1, 'the drawing untouched meanwhile');
  // a pin dragged by its number: its position changes
  const p1 = await pg.$eval('.placecard .pins li:nth-child(1) input', (i) => i.value), b1 = await (await pg.$$('.pinmark .pinno'))[0].boundingBox();
  await pg.mouse.move(b1.x + b1.width / 2, b1.y + b1.height / 2); await pg.mouse.down(); await pg.mouse.move(b1.x + 25, b1.y + 20, { steps: 5 }); await pg.mouse.up();
  check(await pg.$eval('.placecard .pins li:nth-child(1) input', (i) => i.value) !== p1, 'a pin dragged by its number: its position follows');
  await pg.click('.placecard h2');
  await pg.keyboard.press('Control+z');
  check(await pg.$eval('.placecard .pins li:nth-child(1) input', (i) => i.value) === p1, 'Ctrl+Z: back');
});

await section('the crop while placing; Done one change of the drawing; its file', async () => {
  await pg.click('.cropbtns button:has-text("Crop to the pins")');
  check(await pg.isVisible('.cropbtns button:has-text("Whole picture")'), 'Crop to the pins: cropped (Whole picture offered)');
  await pg.click('.cropbtns button:first-child');
  check(await pg.$$eval('.crophandle', (es) => es.length) === 4, 'Crop…: a handle at each corner of the crop');
  const h = await (await pg.$$('.crophandle'))[2].boundingBox();
  await pg.mouse.move(h.x + h.width / 2, h.y + h.height / 2); await pg.mouse.down(); await pg.mouse.move(h.x - 40, h.y - 30, { steps: 5 }); await pg.mouse.up();
  await pg.click('.cropbtns button:first-child');
  check(!(await pg.$('.crophandle')), 'Crop again: the handles gone');
  await pg.click('.placecard button.done');
  const im = (await images())[0];
  check(im.pins === 5 && !im.rough && im.fit === 'perspective' && im.crop?.length === 4, `Done: five pins, no rough, perspective, cropped (${JSON.stringify({ ...im, crop: im.crop?.length })})`);
  check(/in perspective/.test(await info(id1)), `its ⋯: ${await info(id1)}`);
  // the drawing's file: the image a feature, its outline the crop
  const file = await pg.evaluate(() => JSON.parse(drawing.text()));
  const f = file.features.find((x) => x.properties.earthplotter?.kind === 'image');
  check(f?.geometry?.type === 'Polygon' && f.geometry.coordinates[0].length === 5 && f.properties.earthplotter.fit === 'perspective' && f.properties.earthplotter.pins.length === 5,
    'the drawing\'s file: the image a Polygon (its crop), its pins and fit under earthplotter');
  check(!/"data:|base64/.test(JSON.stringify(f)), 'no pixels in the file: its file\'s fingerprint only');
  // its credit: in the map's credits while it shows, and in the file; hidden, not credited
  const credits = () => pg.textContent('.credits-text');
  await opened(id1);
  await pg.fill(`li[data-id="${id1}"] .credit input`, '© Test Hydrographic Office <b>');
  await pg.press(`li[data-id="${id1}"] .credit input`, 'Enter');
  check(await until(() => /© Test Hydrographic Office <b>/.test(document.querySelector('.credits-text')?.textContent || '')), `its credit in the map's credits, as text (${await credits()})`);
  check(JSON.parse(await pg.evaluate(() => drawing.text())).features.find((x) => x.properties.earthplotter?.kind === 'image').properties.earthplotter.credit === '© Test Hydrographic Office <b>', 'and in the file');
  await pg.click(`li[data-id="${id1}"] input.switch`);
  check(await until(() => !/Test Hydrographic/.test(document.querySelector('.credits-text')?.textContent || '')), 'hidden: not credited');
  await pg.click(`li[data-id="${id1}"] input.switch`);
  await pg.evaluate(() => { drawing.undo(); drawing.undo(); drawing.undo(); }); // the switch twice and the credit taken back
  check(await pg.evaluate(() => drawing.doc.images[0].credit === '' && drawing.doc.images[0].pins.length === 5), 'Undo: no credit, the placing kept');
  await pg.keyboard.press('Control+z');
  check((await images())[0].pins === 0, 'the drawing\'s Undo: the placing taken back whole');
  await pg.keyboard.press('Control+Shift+z');
  check((await images())[0].pins === 5, 'Redo: back');
});

await section('two images: the order, dragged and moved', async () => {
  check(await add(await picture(pg, '#ffe6c8'), 'test-two.jpg'), 'a second image');
  await pg.click('.placecard button.done');
  id2 = (await images())[0].id;
  const order = async () => (await images()).map((x) => x.id).join();
  const mapOrder = () => pg.evaluate(() => map.getStyle().layers.filter((l) => l.id.startsWith('image-')).map((l) => l.id.slice(6)).reverse().join()); // top first
  check(await order() === `${id2},${id1}` && await mapOrder() === `${id2},${id1}`, 'a new image on top: first in the list, drawn over');
  await pg.dragAndDrop(`li[data-id="${id1}"] > .line`, `li[data-id="${id2}"] > .line`, { targetPosition: { x: 40, y: 3 } });
  check(await order() === `${id1},${id2}`, 'its row dragged onto the upper half of the other: above it');
  check(await until((o) => map.getStyle().layers.filter((l) => l.id.startsWith('image-')).map((l) => l.id.slice(6)).reverse().join() === o, `${id1},${id2}`), 'and drawn over it');
  await opened(id1);
  await pg.click(`li[data-id="${id1}"] .info button:has-text("Move down")`);
  check(await order() === `${id2},${id1}`, 'Move down');
  await pg.keyboard.press('Control+z');
  check(await order() === `${id1},${id2}`, 'Undo');
});

await section('Pictures in this browser; a picture deleted, then its file chosen again', async () => {
  const listing = () => pg.$$eval('.keptpics li .kname', (ns) => ns.map((n) => n.innerText.replace(/\n/g, ' — ')));
  await pg.click('.imagefoot button:has-text("In this browser")');
  await pg.waitForSelector('.keptpics li');
  const rows = await listing();
  check(rows.length === 2 && rows.every((r) => /used by this drawing/.test(r)), `both kept, used by this drawing (${rows.join(' | ')})`);
  await pg.click('dialog[open] button:has-text("Close")');
  // the second removed: unused, then deleted
  await opened(id2);
  await pg.click(`li[data-id="${id2}"] .info button:has-text("Remove")`);
  await pg.click('.imagefoot button:has-text("In this browser")');
  await pg.waitForSelector('.keptpics li');
  check((await listing()).some((r) => /test-two.jpg — .* not used by any drawing/.test(r)), 'Remove: its picture kept, not used by any drawing');
  await pg.click('.keptpics button:has-text("Delete the unused")');
  check(await until(() => document.querySelectorAll('.keptpics li').length === 1), 'Delete the unused: gone');
  // the one in use: Delete pressed twice; then the image says "file needed"
  await pg.click('.keptpics li button');
  check(/a drawing uses it/.test(await pg.textContent('.keptpics li button')), 'Delete on a picture in use: asked again');
  await pg.click('.keptpics li button');
  check(await until(() => !document.querySelector('.keptpics li')), 'pressed again: deleted');
  await pg.click('dialog[open] button:has-text("Close")');
  check(await until((i) => document.querySelector(`li[data-id="${i}"] .hint`)?.textContent === 'file needed', id1), 'the image: file needed');
  check(await until((i) => !map.getLayer(`image-${i}`), id1), 'and not on the map');
  // Add image… with the picture the image waits for: found, placed as it was, no new image
  const bytes = await picture(pg, '#fbf8ef'), count = (await images()).length;
  check(await pg.isVisible(`li[data-id="${id1}"] > .line button:has-text("Choose its file")`), 'file needed: Choose its file… on its row');
  const [a] = await Promise.all([pg.waitForEvent('filechooser'), pg.click('.imagefoot button:has-text("Add image")')]);
  await a.setFiles({ name: 'renamed.jpg', mimeType: 'image/jpeg', buffer: bytes });
  check(await until((i) => !document.querySelector(`li[data-id="${i}"] .hint`)?.textContent && !!map.getLayer(`image-${i}`), id1, 60000), 'Add image… with its picture: found, on the map as it was');
  check((await images()).length === count && !(await pg.$('.placecard')), 'no new image, nothing to place');
  // deleted again; its file chosen on its row: the same picture, placed as it was
  await pg.click('.imagefoot button:has-text("In this browser")');
  await pg.waitForSelector('.keptpics li');
  await pg.click('.keptpics li button'); await pg.click('.keptpics li button');
  await until(() => !document.querySelector('.keptpics li'));
  await pg.click('dialog[open] button:has-text("Close")');
  await until((i) => document.querySelector(`li[data-id="${i}"] .hint`)?.textContent === 'file needed', id1);
  const [c] = await Promise.all([pg.waitForEvent('filechooser'), pg.click(`li[data-id="${id1}"] > .line button:has-text("Choose its file")`)]);
  await c.setFiles({ name: 'test-one.jpg', mimeType: 'image/jpeg', buffer: bytes });
  check(await until((i) => !document.querySelector(`li[data-id="${i}"] .hint`)?.textContent && !!map.getLayer(`image-${i}`), id1, 60000), 'Choose its file…: the same file, prepared again, on the map as it was');
  check(!(await pg.$(`li[data-id="${id1}"] > .line button:has-text("Choose its file")`)), 'its picture here: the row asks no more');
  check(!pg.errors.length, `no errors ${pg.errors.join(' | ')}`);
});

await section('a drawing with images opened in another browser: counted on import, each asking for its file', async () => {
  const F = (id, c, name) => ({ type: 'Feature', id, geometry: null, properties: { name, earthplotter: { kind: 'image', file: { name: `${name}.jpg`, size: 10, sha256: c.repeat(64) }, pixels: [3000, 2000],
    pins: [{ pixel: [0, 0], at: [17.2, 40.46] }, { pixel: [3000, 2000], at: [17.26, 40.43] }] } } });
  const text = JSON.stringify({ type: 'FeatureCollection', earthplotter: { version: 1 }, features: [F('im1', 'a', '153'), F('im2', 'b', '148')] });
  const ctx = await offline({ viewport: { width: 1400, height: 900 } });
  const p2 = await open(ctx);
  await p2.setInputFiles('input[type=file][accept*=geojson]', { name: 'two.geojson', mimeType: 'application/geo+json', buffer: Buffer.from(text) });
  await p2.waitForSelector('dialog[open]');
  check(/It holds 2 images\./.test(await p2.textContent('dialog[open]')), `the import dialog: "It holds 2 images" (${(await p2.textContent('dialog[open] p')).slice(0, 80)})`);
  await p2.click('dialog[open] button:has-text("Import")');
  check(await untilOn(p2, () => [...document.querySelectorAll('details[data-group=images] li[data-id]')].map((l) => l.querySelector('.hint')?.textContent).join() === 'file needed,file needed'), 'its two images listed, each: file needed');
  check(!p2.errors.length, `no errors ${p2.errors.join(' | ')}`);
  await ctx.close();
});

await section('a phone: the sheet folded while placing, the card above the dock, finger-sized handles', async () => {
  const ctx = await offline({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const ph = await open(ctx);
  await ph.evaluate(() => { const b = document.querySelector('#bar .ptab[data-tab=layers]'); if (b.getAttribute('aria-pressed') !== 'true') b.click(); });
  const bytes = await picture(ph, '#fbf8ef');
  await ph.$eval('.imagefoot button', (b) => b.scrollIntoView());
  const [c] = await Promise.all([ph.waitForEvent('filechooser'), ph.click('.imagefoot button:has-text("Add image")')]);
  await c.setFiles({ name: 'phone.jpg', mimeType: 'image/jpeg', buffer: bytes });
  check(await untilOn(ph, () => !!document.querySelector('.placecard'), null, 60000), 'placing on a phone');
  const [card, dock, side] = await ph.evaluate(() => ['.placecard', '.dock', '#side'].map((s) => { const e = document.querySelector(s); return e && !e.hidden && e.offsetHeight ? e.getBoundingClientRect().toJSON() : null; }));
  check(!side, 'the Layers sheet folded away');
  check(card && dock && card.bottom <= dock.top + 1, 'the card above the dock');
  check((await ph.$$eval('.pinhandle, .pinturn', (es) => es.map((e) => e.getBoundingClientRect().width))).every((w) => w >= 26), 'the handles a finger\'s size');
  await ph.click('.placecard button.done');
  check(await untilOn(ph, () => !!document.querySelector('#side:not([hidden])')), 'Done: the sheet back');
  check(!ph.errors.length, `no errors ${ph.errors.join(' | ')}`);
});

await finish();
