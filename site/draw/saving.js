// The drawings kept in this browser's local storage, never sent anywhere: each under its own key, with
// a small index (its title, when it last changed, its size); the one open saved as it changes, read
// back at load. New, Import and Delete add to the list and take from it; switching opens another,
// with its view. Local storage may be missing or refuse (private windows, full, turned off): every
// access is guarded.

import { emptyDoc } from './document.js';
import { parse } from './file.js';
import { store } from '../dom.js';
import { note } from '../menu.js';
import { plural } from '../format.js';

const INDEX = 'earthplotter.drawings', CURRENT = 'earthplotter.drawings.current', OPENING = 'earthplotter.drawings.opening';
const KEY = (id) => `earthplotter.drawing.${id}`;

const newKey = () => [...crypto.getRandomValues(new Uint8Array(6))].map((b) => b.toString(36).padStart(2, '0')).join('');
// the index as kept, but for what is not an entry (null, a value written by hand): it would break the list
const readIndex = () => { const v = store.json(INDEX); return Array.isArray(v) ? v.filter((x) => typeof x?.id === 'string') : []; };
const latestFirst = (list) => list.sort((a, b) => (a.modified < b.modified ? 1 : -1));

// a drawing kept, read: the last one read is kept, so the open drawing is read once at load (for its
// view before the map is made, then by restore())
let lastRead = null; // { text, read: parse's result }
function readKept(text, known) {
  if (lastRead?.text !== text) lastRead = { text, read: parse(text, known) };
  return lastRead.read;
}
// the view of the drawing open (format terms), or null: read before the map is made
export function savedView(known) {
  const id = store.get(CURRENT), text = id && store.get(KEY(id));
  return text ? readKept(text, known).view : null;
}

// drawing: the Drawing (drawing.js) whose document is saved: its doc, known, text(), isEmpty(),
// adopt(doc), onChange('storage'). failed: the browser refused to save it; otherTab: another tab
// saved over it.
export class Saving {
  constructor(drawing) {
    this.d = drawing;
    this.say = note; // what is said to the user (a test listens)
    this.timer = 0;
    this.failed = false;
    this.viewMoved = false; // the view moved since the last save
    this.otherTab = false;
    this.id = store.get(CURRENT) || newKey(); // the drawing open: saved once it holds something
    if (!store.get(CURRENT)) store.set(CURRENT, this.id); // CURRENT: what a new tab opens; written when a drawing is opened, not at every save (a tab's saves do not switch another tab's drawing at its reload)
    window.addEventListener('storage', (e) => { if (e.key === KEY(this.id)) { this.otherTab = true; this.d.onChange('storage'); } });
    // a change still waiting to be saved when the page goes (closed, reloaded, hidden): saved now
    const flush = () => { if (this.timer || this.viewMoved) this.now(); };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(); });
  }
  // the pictures the drawings in this browser use (images.js): sha256 → [their titles, the open one
  // 'this drawing', as it is now, saved or not]; read from each one's text, not parsed
  picturesUsed() {
    const used = new Map(), add = (sha, title) => { const t = used.get(sha) ?? []; if (!t.includes(title)) t.push(title); used.set(sha, t); };
    for (const x of this.list()) {
      const title = x.open ? 'this drawing' : x.title?.trim() || 'Untitled';
      if (x.open) { for (const im of this.d.doc.images) add(im.file.sha256, title); continue; }
      for (const [, sha] of (store.get(KEY(x.id)) ?? '').matchAll(/"sha256":\s*"([0-9a-fA-F]{64})"/g)) add(sha.toLowerCase(), title);
    }
    return used;
  }
  // the drawings, the one changed last first: [{ id, title, modified, size, open }]
  list() {
    const index = readIndex();
    if (!index.some((x) => x.id === this.id)) index.push({ id: this.id, title: this.d.doc.meta.title, modified: this.d.doc.modified, size: 0 }); // open, not saved yet
    return latestFirst(index.map((x) => ({ ...x, open: x.id === this.id })));
  }
  // the drawing open, read back at load. One that stalled the page while it was drawn last time (the
  // page closed before OPENING was cleared), or that this app cannot read (another format version):
  // left as it is, never saved over; a new one opens, so the page always comes up
  restore() {
    const text = store.get(KEY(this.id));
    if (!text) return;
    if (store.get(OPENING) === this.id) { console.error('saved drawing not opened: the page did not finish drawing it last time'); store.remove(OPENING); this.fresh(); return; }
    store.set(OPENING, this.id);
    const opened = this.load(this.id, readKept(text, this.d.known));
    lastRead = null; // the document is the drawing's own from now on
    store.remove(OPENING);
    if (!opened) this.fresh();
  }
  fresh() { this.id = newKey(); store.set(CURRENT, this.id); }
  soon() { clearTimeout(this.timer); this.timer = setTimeout(() => this.now(), 400); }
  now() {
    clearTimeout(this.timer);
    this.timer = 0;
    this.viewMoved = false;
    if (this.d.isEmpty() && !store.get(KEY(this.id))) return; // nothing drawn, nothing saved: nothing to do
    const text = this.d.text();
    const ok = store.set(KEY(this.id), text);
    if (ok) {
      const index = readIndex().filter((x) => x.id !== this.id);
      index.push({ id: this.id, title: this.d.doc.meta.title, modified: this.d.doc.modified, size: text.length });
      store.set(INDEX, JSON.stringify(index));
    }
    if (ok === !this.failed) return; // as it was: nothing to say
    this.failed = !ok;
    if (!ok) this.say('The drawing could not be saved in this browser (storage full or turned off)');
    this.d.onChange('storage');
  }
  // the view only changed: kept with the drawing at its next save, or when the page goes; never by a
  // tab another tab has saved over since (it would put back that tab's older drawing)
  viewChanged() { if (!this.d.isEmpty() && !this.otherTab) this.viewMoved = true; }
  // open another drawing of the list (this one saved first); returns its view, or null
  open(id) {
    if (id === this.id) return null;
    this.now();
    return this.load(id)?.view ?? null;
  }
  // the drawing id read and opened: { doc, view }, or null (not there, not readable). One read only in
  // part (elements left out, past the limit, groups moved for depth) opens as a new drawing, said, so
  // that its next save never writes over the one kept, which stays as it was
  load(id, read) {
    const text = read ? null : store.get(KEY(id));
    const { doc, view, report } = read ?? (text ? parse(text, this.d.known) : { doc: null, report: { refused: 'This drawing is no longer in this browser' } });
    if (!doc) { this.say(report.refused); return null; }
    const lost = report.skipped.length + (report.cut ?? 0);
    if (lost) {
      console.warn('drawing read in part:', report.skipped, report.warnings);
      this.say(`${plural(lost, 'element')} of this drawing could not be read: opened as a new drawing, the one kept left as it was`);
      id = newKey();
    }
    this.id = id;
    store.set(CURRENT, id);
    this.otherTab = false;
    this.d.adopt(doc);
    return { doc, view };
  }
  // a drawing added to the list and opened: an empty one (New), or one imported
  add(doc = emptyDoc()) {
    this.now();
    this.id = newKey();
    store.set(CURRENT, this.id);
    this.otherTab = false;
    this.d.adopt(doc);
    this.now();
  }
  // a drawing deleted for good; the one open goes to the next of the list, or a new empty one
  remove(id) {
    store.remove(KEY(id));
    store.set(INDEX, JSON.stringify(readIndex().filter((x) => x.id !== id)));
    if (id !== this.id) { this.d.onChange('doc'); return; }
    clearTimeout(this.timer); // the one deleted is not saved again
    this.timer = 0;
    const next = latestFirst(readIndex())[0];
    if (next && this.load(next.id)) return;
    this.id = newKey();
    store.remove(CURRENT);
    this.d.adopt(emptyDoc());
  }
}
