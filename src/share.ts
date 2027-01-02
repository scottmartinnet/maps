/** Passing on a link to what is on the screen. */
import { el, icon } from './dom.ts';
import { type Link, writeLink } from './link.ts';
import { inShell, pass } from './shell.ts';

/** On a phone, the device asks who to send it to. Elsewhere the link is copied. */
export const asks = inShell || ('share' in navigator && matchMedia('(pointer: coarse)').matches);
/** Passes a link on. */
export async function share(link: Link, title: string): Promise<void> {
  const url = new URL(`#${writeLink(link)}`, location.origin + location.pathname).href;
  if (inShell) pass(title, url);
  // Closing the list of the device without choosing is not a problem.
  else if (asks) await navigator.share({ title, url }).catch((e: Error) => { if (e.name !== 'AbortError') throw e; });
  else await navigator.clipboard.writeText(url);
}
export function shareButton(link: () => Link, title: string, className = ''): HTMLButtonElement {
  const word = el('span', { textContent: 'Share' }), b = el('button', { type: 'button', className, title: asks ? '' : 'Copy a link to this' }, icon('share'), word);
  let timer = 0;
  const say = (text: string) => { word.textContent = text; clearTimeout(timer); timer = window.setTimeout(() => { word.textContent = 'Share'; }, 1500); };
  b.onclick = () => share(link(), title).then(() => { if (!asks) say('Link copied'); }, () => say('Not allowed'));
  return b;
}
