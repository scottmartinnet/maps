/** The card of one place: what is known about it, and what can be done with it. */
import { engine } from './client.ts';
import { copier, el, icon, type IconName } from './dom.ts';
import { addressOf } from './format.ts';
import { readHours } from './hours.ts';
import { linkTo } from './link.ts';
import { drawOutline, fit } from './map.ts';
import type { Details, Place } from './places.ts';
import { shareButton } from './share.ts';
import type { SavedAs, Store } from './store.ts';

export interface CardActions {
  directions(p: Place): void; nearby(p: Place): void;
  /** Something about the saved places changed. */
  saved(): void;
  /** Goes back to the list it was found in, if there was one. */
  back?: () => void;
}

/** Coordinates, which a spot without an address has instead. */
const POINT = /^-?\d+\.\d+, -?\d+\.\d+$/;
/** `fits` moves the map to show the whole outline, if there is one. */
export function placeCard(p: Place, store: Store, on: CardActions, fits: boolean): Node[] {
  const facts = el('div', { className: 'facts' }), head = el('div'), actions = el('div', { className: 'actions' }), notes = el('div'), roles = el('div', { className: 'roles' });
  const action = (name: IconName, text: string, active: boolean, act: () => void) => {
    const b = el('button', { type: 'button', className: active ? 'on' : '' }, icon(name), text);
    if (name !== 'directions' && name !== 'search') b.ariaPressed = String(active);
    b.onclick = act;
    return b;
  };
  function draw() {
    const as = store.savedAs(p), star = store.star(p);
    const toggle = (kind: SavedAs) => () => { store.toggle(p, kind); on.saved(); draw(); };
    const go = action('directions', 'Directions', false, () => on.directions(p));
    go.className = 'main';
    head.replaceChildren(el('h1', { textContent: star?.name || p.title }), ...[star?.name ? p.title : '', p.kind].filter(Boolean).map((t) => el('p', { textContent: t! })),
      ...(p.detail ? [copier(addressOf(p), POINT.test(p.detail) ? 'coordinates' : 'address', p.detail)] : []),
      // An address is a spot too. A larger place has no single one.
      ...(p.street ? [p].map(({ lon, lat }) => { const at = `${lat.toFixed(6)}, ${lon.toFixed(6)}`; return copier(at, 'coordinates', at); }) : []));
    actions.replaceChildren(go,
      action('star', star ? 'Saved' : 'Save', !!star, toggle('star')),
      action('search', 'Nearby', false, () => on.nearby(p)),
      shareButton(() => linkTo(p), p.title));
    // Seldom needed, so out of the way. Another place can only be home once the one that is has been taken off.
    roles.replaceChildren(...(['home', 'work'] as const).filter((kind) => as.includes(kind) || !store.named(kind))
      .map((kind) => action(kind, as.includes(kind) ? `Remove as ${kind}` : `Set as ${kind}`, as.includes(kind), toggle(kind))));
    notes.replaceChildren(...(star ? [editor()] : []));
  }
  /** My own name, a note and the lists of a saved place. Kept as they are typed. */
  function editor() {
    const star = store.star(p)!, mine = new Set(star.lists);
    const name = el('input', { value: star.name ?? '', placeholder: 'Your own name for it', ariaLabel: 'Your own name for it' });
    const note = el('textarea', { value: star.note ?? '', placeholder: 'Note', ariaLabel: 'Note', rows: 2 });
    const chips = el('div', { className: 'chips' });
    const keep = () => { store.describe(p, { name: name.value.trim() || undefined, note: note.value.trim() || undefined, lists: mine.size > 0 ? [...mine] : undefined }); on.saved(); };
    const drawChips = () => chips.replaceChildren(...[...new Set([...store.lists, ...mine])].map((list) => {
      const b = el('button', { type: 'button', className: mine.has(list) ? 'on' : '', textContent: list });
      b.ariaPressed = String(mine.has(list));
      b.onclick = () => { if (!mine.delete(list)) mine.add(list); keep(); drawChips(); };
      return b;
    }), add);
    const add = el('button', { type: 'button', textContent: '+ New list' });
    add.onclick = () => {
      const field = el('input', { placeholder: 'Name of the list', ariaLabel: 'Name of the list' });
      let done = false;
      const finish = (ok: boolean) => { if (done) return; done = true; if (ok && field.value.trim()) { mine.add(field.value.trim()); keep(); } drawChips(); };
      field.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); finish(true); } if (e.key === 'Escape') finish(false); };
      field.onblur = () => finish(true);
      add.replaceWith(field);
      field.focus();
    };
    name.oninput = note.oninput = keep;
    name.onchange = () => { head.querySelector('h1')!.textContent = name.value.trim() || p.title; };
    drawChips();
    return el('div', { className: 'notes' }, name, note, chips);
  }
  async function drawFacts(d: Details) {
    const link = (name: IconName, href: string, text: string, what: string, copied = text) =>
      el('div', {}, el('a', { href, target: name === 'web' ? '_blank' : '', rel: 'noopener noreferrer' }, icon(name), text), copier(copied, what));
    facts.replaceChildren(
      ...(d.phone ? [link('phone', `tel:+1${d.phone.replace(/\D/g, '')}`, d.phone, 'phone number')] : []),
      ...(d.website ? [link('web', d.website, new URL(d.website).hostname.replace(/^www\./, ''), 'web address', d.website)] : []));
    const h = d.hours ? await readHours(d.hours, p.lon, p.lat) : null;
    if (!h) { if (d.hours) facts.prepend(el('p', {}, icon('clock'), d.hours)); return; }
    facts.prepend(el('details', {}, el('summary', {}, icon('clock'), el('span', {}, el('span', { className: h.open ? 'open' : 'closed', textContent: h.open ? 'Open' : 'Closed' }), h.line && ` · ${h.line}`)),
      el('table', {}, ...h.week.map(([day, times], i) => el('tr', { className: i === 0 ? 'today' : '' }, el('td', { textContent: day }), el('td', { textContent: times }))))));
  }
  draw();
  if (!p.street) void engine.details(p.title, p.lon, p.lat).then((d) => {
    // Another card may be showing by now.
    if (!d || !head.isConnected) return;
    void drawFacts(d);
    drawOutline(d.outline);
    if (fits && d.outline.length > 0) fit(d.outline.flat());
  }).catch(() => {});
  const back = on.back && el('button', { type: 'button', className: 'link' }, icon('back'), 'Back to results');
  if (back) back.onclick = on.back!;
  return [...(back ? [back] : []), head, actions, facts, notes, roles];
}
