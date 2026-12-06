const READER_CSS = `
html, body, .wb-shell { width: 100%; }
.md-layout { display: block; max-width: none; width: 100%; margin: 0; padding: 24px 12px 64px; }
.md-rail { position: fixed; z-index: 5; left: 12px; top: auto; max-height: none; overflow: visible; background: none; border: 0; padding: 0; }
.idx-button { display: flex; align-items: center; gap: 9px; height: 32px; padding: 0 10px; border: 1px solid var(--border-strong); border-radius: 3px; background: color-mix(in srgb, var(--surface-raised) 74%, transparent); color: var(--text); font: 600 10px/1 var(--font-mono); letter-spacing: .1em; cursor: grab; user-select: none; touch-action: none; }
.idx-button svg { color: var(--accent); }
.idx-button:active { cursor: grabbing; }
.idx-button:focus-visible, .md-toc-link:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.idx-panel { position: absolute; width: min(280px, calc(var(--index-view-width, 100vw) - 24px)); }
.idx-sheet { background: var(--surface); border: 1px solid var(--border-strong); border-radius: 3px; padding: 12px; overflow: auto; overscroll-behavior: contain; }
.idx-head { display: flex; align-items: center; justify-content: space-between; padding: 0 4px 9px; border-bottom: 1px solid var(--border); }
.idx-note { font: 500 9px var(--font-mono); text-transform: uppercase; letter-spacing: .04em; color: var(--text-secondary); }
.md-rail nav { gap: 2px; margin: 6px 0 0; }
.md-toc-link { margin: 0; padding: 7px 6px; }
.md-toc-link:hover { background: var(--surface-raised); }
@media(max-width: 620px) { .wb-band { padding: 12px 16px; flex-wrap: wrap; } }
@media(pointer: coarse) { .idx-button { min-height: 44px; } .md-toc-link { min-height: 40px; } }
[data-wb-mode="markup"] .md-rail,
[data-rendering="true"] .md-rail { display: none; }
`;

// Markdown files are stored as rendered HTML. Install the reader controls when the page is
// served so existing cards get the same layout as new ones, without rewriting a card or its marks.
export const MARKDOWN_READER = `
document.addEventListener('DOMContentLoaded', () => {
  if (!document.querySelector('.wb-shell > .md-layout > article.md-doc[data-wb-id="document"]')) return;
  const style = document.createElement('style');
  style.textContent = ${JSON.stringify(READER_CSS)};
  document.head.append(style);
  const rail = document.querySelector('.md-rail');
  if (!rail) return;
  const nav = rail.querySelector('nav');
  const heading = rail.querySelector('.wb-eyebrow');
  if (!nav || !heading) return;
  rail.setAttribute('data-wb-reader-index', '');
  rail.insertAdjacentHTML('afterbegin', '<button type="button" class="idx-button" aria-controls="index-panel" aria-expanded="false" aria-label="Document index" title="Document index · drag to move"><svg aria-hidden="true" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M1 4h2m2 0h10M1 8h2m2 0h10M1 12h2m2 0h10"/></svg>INDEX</button><div class="idx-panel" id="index-panel" hidden><div class="idx-sheet"><div class="idx-head"><span class="idx-note">Drag badge to move</span></div></div></div>');
  const button = rail.querySelector('button');
  const panel = rail.querySelector('.idx-panel');
  const sheet = rail.querySelector('.idx-sheet');
  rail.querySelector('.idx-head').prepend(heading);
  sheet.append(nav);
  nav.setAttribute('aria-label', 'Document sections');

  let hostViewport;
  let zoom = 1;
  const viewport = () => hostViewport || { x: 0, y: 0, width: innerWidth, height: innerHeight };
  let anchor = { x: 0, y: 1 };
  let gesture, dragged = false, pinned = false;
  const inset = 12;
  const clamp = n => Math.min(1, Math.max(0, n));
  const travelX = () => Math.max(1, viewport().width - button.offsetWidth - 2 * inset);
  const travelY = () => Math.max(1, viewport().height - button.offsetHeight - 2 * inset);

  function layoutPanel() {
    const b = button.getBoundingClientRect();
    const v = viewport();
    const spaceAbove = b.top * zoom - v.y, spaceBelow = v.y + v.height - b.bottom * zoom;
    const above = spaceAbove > spaceBelow;
    panel.style.top = above ? 'auto' : '100%';
    panel.style.bottom = above ? '100%' : 'auto';
    panel.style.padding = above ? '0 0 4px' : '4px 0 0';
    panel.style.left = Math.min(0, v.x + v.width - inset - panel.offsetWidth - b.left * zoom) + 'px';
    sheet.style.maxHeight = Math.max(0, Math.max(spaceAbove, spaceBelow) - inset) + 'px';
  }
  function position() {
    const v = viewport();
    rail.style.left = (v.x + inset + anchor.x * travelX()) + 'px';
    rail.style.top = (v.y + inset + anchor.y * travelY()) + 'px';
    if (!panel.hidden) layoutPanel();
  }
  function show(open) {
    panel.hidden = !open;
    button.setAttribute('aria-expanded', String(open));
    if (open) layoutPanel();
    else pinned = false;
  }
  window.whiteboard.on('indexViewport', v => {
    // Keep reader controls usable in screen pixels while the page itself zooms.
    zoom = v.zoom;
    rail.style.zoom = String(1 / zoom);
    hostViewport = { x: v.x * zoom, y: v.y * zoom, width: v.width * zoom, height: v.height * zoom };
    rail.style.setProperty('--index-view-width', hostViewport.width + 'px');
    position();
  });
  window.addEventListener('resize', position);
  position();

  button.addEventListener('pointerenter', e => { if (e.pointerType === 'mouse' && !gesture) show(true); });
  rail.addEventListener('pointerleave', () => { if (!pinned && !panel.contains(document.activeElement)) show(false); });
  button.addEventListener('pointerdown', e => {
    if (e.button !== 0 || !e.isPrimary) return;
    gesture = { id: e.pointerId, x: e.clientX, y: e.clientY, start: anchor };
    dragged = false;
    button.setPointerCapture(e.pointerId);
  });
  button.addEventListener('pointermove', e => {
    if (!gesture || gesture.id !== e.pointerId) return;
    const dx = (e.clientX - gesture.x) * zoom, dy = (e.clientY - gesture.y) * zoom;
    if (!dragged && Math.hypot(dx, dy) < 5) return;
    if (!dragged) show(false);
    dragged = true;
    anchor = { x: clamp(gesture.start.x + dx / travelX()), y: clamp(gesture.start.y + dy / travelY()) };
    position();
  });
  button.addEventListener('lostpointercapture', () => { gesture = null; });
  button.addEventListener('click', e => {
    if (e.detail && dragged) { dragged = false; return; }
    show(!pinned);
    pinned = !panel.hidden;
  });
  nav.addEventListener('click', e => {
    if (e.target.closest('a')) { button.focus({ preventScroll: true }); show(false); }
  });
  document.addEventListener('pointerdown', e => { if (!panel.hidden && !rail.contains(e.target)) show(false); });
  rail.addEventListener('focusout', e => { if (!rail.contains(e.relatedTarget)) show(false); });
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || panel.hidden) return;
    e.preventDefault();
    if (rail.contains(document.activeElement)) button.focus({ preventScroll: true });
    show(false);
  });
});
`;
