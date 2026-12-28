import { $, el, icon, type IconName } from './dom.ts';

export interface Option { icon: IconName; title: string; detail: string; pick: () => void }

const list = $('#suggestions');
let options: Option[] = [], current = 0, latest = 0, pending: Promise<void> = Promise.resolve(), owner: HTMLInputElement | null = null;

export function closeSuggestions() { list.hidden = true; owner = null; latest++; }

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
  const open = (query: string) => {
    owner = input;
    const mine = ++latest;
    pending = suggest(query).then((found) => {
      // Typing went on, or the list was closed, in the meantime.
      if (mine !== latest) return;
      options = found;
      current = submit ? -1 : 0;
      render();
    });
  };
  input.addEventListener('input', () => open(input.value.trim()));
  input.addEventListener('focus', () => { input.select(); open(''); });
  input.addEventListener('blur', () => { if (owner === input) closeSuggestions(); reset(); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') input.blur();
    if (e.key === 'Enter') { e.preventDefault(); 
      const text = input.value.trim(), marked = owner === input && !list.hidden && current >= 0;
      if (submit && !marked) { if (text) { closeSuggestions(); submit(text); } return; }
      void pending.then(() => { if (owner === input && !list.hidden) choose(current); });
    }
    if (list.hidden || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return;
    e.preventDefault();
    current = e.key === 'ArrowDown' ? (current + 1) % options.length : (current <= 0 ? options.length : current) - 1;
    [...list.children].forEach((c, i) => { c.ariaSelected = String(i === current); });
    list.children[current].scrollIntoView({ block: 'nearest' });
  });
}
