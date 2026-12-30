/** Keys that do something wherever the focus is, except while typing. */
export const KEYS: [key: string, what: string][] = [
  ['/', 'Search'], ['D', 'Directions'], ['L', 'Your location'], ['P', 'Hide or show the panel'], ['+', 'Zoom in'], ['-', 'Zoom out'],
  ['Esc', 'Close or go back'], ['?', 'Show these keys'],
];

/** `acts` are by key, in lower case. One that gives back false did nothing. */
export function onKeys(acts: Record<string, () => unknown>) {
  addEventListener('keydown', (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || document.querySelector('dialog[open]')) return;
    if ((e.target as Element).closest?.('input, textarea, select')) return;
    const act = acts[e.key.toLowerCase()];
    // The key itself must not be typed into a field that gets the focus.
    if (act && act() !== false) e.preventDefault();
  });
}
