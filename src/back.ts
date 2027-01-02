/**
 * What the back button or gesture does: it closes whatever was opened last, and only leaves the app when nothing is open.
 * The browser's history has one entry for each open thing. Closing something in the app takes its entry away again.
 */

interface Layer { close: () => void }
/** The views on top of each other, from the main screen on. Each entry of the history has all up to its own, for after a reload. */
let views: unknown[] = [];
/** Smaller things open over the last view: a window, a list, a mode of the map. */
let layers: Layer[] = [];
/** Which entry the browser is at, and whether it is on its way to another one because we asked. */
let at = 0, moving = false, planned = false;
let shown: () => void = () => {};
/** What the address says after the #, with it, and what to do when it was changed by someone: a link was followed, or typed. */
export interface Links<V> { address(view: V): string; open(hash: string): void }
let links: Links<unknown> | null = null;

/** Writes the entry the browser is at. Something open over a view has the address of the view. */
function write(how: 'pushState' | 'replaceState') {
  const view = views[Math.min(at, views.length - 1)];
  history[how]({ depth: at, views }, '', links && view !== undefined ? location.pathname + location.search + links.address(view) : undefined);
}
/** Brings the browser's history in line with what is open. Waits until all changes of the moment are made, so that closing one thing to open another is one step. */
function follow() {
  if (planned || moving) return;
  planned = true;
  queueMicrotask(() => {
    planned = false;
    const last = views.length - 1 + layers.length;
    if (last < at) { moving = true; history.go(last - at); return; }
    write('replaceState');
    while (at < last) { at++; write('pushState'); }
  });
}
/** Takes them off before closing them, as closing one may ask for that too. */
function shut(from: number) { for (const l of layers.splice(from).reverse()) l.close(); }

/** The views that were open before a reload, if any. `act` is called when going back has changed which one is last. */
export function prepareBack<V>(act: () => void, on: Links<V> | null = null): V[] {
  shown = act;
  links = on as Links<unknown> | null;
  at = history.state?.depth ?? 0;
  views = (history.state?.views ?? []).slice(0, at + 1);
  addEventListener('popstate', (e: PopStateEvent) => {
    // Only an entry that is not ours has no state. It is the one after the last, unless the address was the same.
    if (links && !e.state && !moving) {
      if (location.hash !== links.address(views[Math.min(at, views.length - 1)])) at++;
      links.open(location.hash);
      follow();
      return;
    }
    const was = at;
    at = e.state?.depth ?? 0;
    if (moving) { moving = false; follow(); return; }
    // Forward: what was closed stays closed.
    if (at > was) { follow(); return; }
    let less = was - at;
    const top = Math.min(less, layers.length);
    less -= top;
    shut(layers.length - top);
    if (less > 0 && views.length > 1) { views = views.slice(0, Math.max(1, views.length - less)); shown(); }
    follow();
  });
  return views as V[];
}
/** How many views are open. */
export const openViews = () => views.length;
/** Sets which views are open. */
export function setViews(next: unknown[]) { views = next; follow(); }
/** Notes that something opened over the view. Gives back what to call when it closes by itself. */
export function opened(close: () => void): () => void {
  const layer = { close };
  layers.push(layer);
  follow();
  return () => {
    const i = layers.indexOf(layer);
    if (i < 0) return;
    layers.splice(i, 1);
    // What was opened from it goes with it.
    shut(i);
    follow();
  };
}
export const closeAll = () => { shut(0); follow(); };
/** Closes what was opened last over the view, if there is anything. */
export function closeLast(): boolean {
  if (layers.length === 0) return false;
  shut(layers.length - 1);
  follow();
  return true;
}
/** Closes the last view, with all that is open over it. */
export function back() {
  shut(0);
  if (views.length > 1) { views = views.slice(0, -1); shown(); }
  follow();
}
