import { opened } from './back.ts';
import { $, el, icon, type IconName } from './dom.ts';

export interface Option { icon: IconName; title: string; detail: string; pick: () => void }

const list = $('#suggestions');
let options: Option[] = [], current = 0, latest = 0, pending: Promise<void> | null = null, owner: HTMLInputElement | null = null;

let closed: (() => void) | null = null;
export function closeSuggestions() {
  list.hidden = true;
  owner = null;
  latest++;
  const done = closed;
  closed = null;
  done?.();
}

function render() {
  list.replaceChildren(...options.map((o, i) => {
    const li = el('li', { role: 'option' }, icon(o.icon), el('span', {}, o.title, el('small', { textContent: o.detail })));
    li.ariaSelected = String(i === current);
    // Before the input loses focus, which would close the list.
    li.onpointerdown = (e) => e.preventDefault();
    li.onclick = () => choose(i);
    return li;
  }));
  list.hidden = options.length === 0;
}
function choose(i: number) {
  const o = options[i];
  closeSuggestions();
  o?.pick();
}

/** Shows suggestions under an input. `reset` puts back its text when nothing was picked. `submit` takes the text itself on Enter, unless a suggestion is marked. */
export function combobox(input: HTMLInputElement, suggest: (query: string) => Promise<Option[]>, reset: () => void, submit?: (query: string) => void) {
  let wanted: string | null = null;
  /** One search at a time: what was typed while one was running is looked for next, and all before that never. */
  async function look() {
    while (wanted !== null && owner === input) {
      const text = wanted, mine = latest;
      wanted = null;
      const found = await suggest(text);
      // Typing went on, or the list was closed, in the meantime.
      if (mine !== latest) continue;
      options = found;
      current = submit ? -1 : 0;
      render();
    }
  }
  const open = (query: string) => {
    owner = input;
    closed ??= opened(() => { closed = null; input.blur(); closeSuggestions(); });
    latest++;
    wanted = query;
    // One that belongs to another field ends by itself.
    pending ??= look().finally(() => { pending = null; });
  };
  input.addEventListener('input', () => open(input.value.trim()));
  input.addEventListener('focus', () => { input.select(); open(''); });
  input.addEventListener('blur', () => { if (owner === input) closeSuggestions(); reset(); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') input.blur();
    if (e.key === 'Enter') { e.preventDefault(); 
      const text = input.value.trim(), marked = owner === input && !list.hidden && current >= 0;
      if (submit && !marked) { if (text) { closeSuggestions(); submit(text); } return; }
      void Promise.resolve(pending).then(() => { if (owner === input && !list.hidden) choose(current); });
    }
    if (list.hidden || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return;
    e.preventDefault();
    current = e.key === 'ArrowDown' ? (current + 1) % options.length : (current <= 0 ? options.length : current) - 1;
    [...list.children].forEach((c, i) => { c.ariaSelected = String(i === current); });
    list.children[current].scrollIntoView({ block: 'nearest' });
  });
}
