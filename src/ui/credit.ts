// The credit the licences of three models ask for, small in the corner of the page: who made them, that they were
// changed ("Adapted from"), and a way to every licence text, which `public/licences.txt` holds. It lies over the page beside
// the canvas, whose pointer events it never sees, so the mouse on it does not stir the water.

const LICENCE = 'https://creativecommons.org/licenses/by/4.0/';
const TIKI = 'https://sketchfab.com/3d-models/hawaiian-tiki-3dscan-022f006c8ef647818d754195f02cb61f';
const SNAIL = 'https://sketchfab.com/3d-models/snail-dbf11eaef4574ad8ad8b1b3e57d33bf9';
const STAIRCASE = 'https://sketchfab.com/3d-models/u-shaped-stone-staircase-3d-model-free-8ac4b939ca7a46d8bc08081a11842ea4';

function link(text: string, href: string): HTMLAnchorElement {
  const anchor = document.createElement('a');
  anchor.textContent = text;
  anchor.href = href;
  anchor.target = '_blank';
  anchor.rel = 'noopener';
  anchor.style.cssText = 'color: inherit; text-underline-offset: 2px;';
  return anchor;
}

/** Writes the credit into the bottom right corner of the page. */
export function showCredit(): void {
  const element = document.createElement('div');
  element.style.cssText =
    'position: fixed; right: 8px; bottom: 6px; font: 11px/1.4 system-ui, sans-serif; color: #c4d4d8;' +
    // Read over the gravel too.
    'opacity: 0.7; text-shadow: 0 0 2px #050708, 0 0 4px #050708, 0 0 8px #050708;';
  element.append(
    'Adapted from: ',
    link('Tiki scan by 604scans', TIKI),
    ', ',
    link('stone staircase by iGauravRajput', STAIRCASE),
    ', ',
    link('snail by Jungle Jim', SNAIL),
    ' (',
    link('CC BY 4.0', LICENCE),
    ') · ',
    link('Licences', 'licences.txt'),
  );
  document.body.append(element);
}
