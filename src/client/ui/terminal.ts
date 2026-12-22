import type { ServerMsg } from '../../shared/protocol';
import { loadFonts, TERM_FONT } from '../fonts';
import type { Net } from '../net';
import { store } from '../state';
import { createWebTerminal } from '../term-engine/web-terminal';
import { wantsCsiEnter } from '../term-keys';
import { isFocusReport, snapshotFocusReport, TerminalMirror } from '../term-mirror';
import { onTermTheme, termTheme } from '../term-theme';
import { h, toast, type Modal } from './dom';
import { onTermFontSize, termFontSize } from './term-font';
import { TerminalPaths } from './terminal-path-links';
import { followTerminalPrefs, terminalOptions } from './terminal-prefs';
import { followTerminalFit, openTerminalRenderer } from './terminal-renderer';
import { attachTerminalDrops, openKittyPicture } from './terminal/drops';
import { createTerminalSizer } from './terminal/size';
import { addTerminalListener, routeTerminalMessage, type InlineTerminal, type InlineTerminalHandle } from './terminal/state';
export type { InlineTerminalHandle };
export { routeTerminalMessage };
export function openTerminal(net: Net, workerId: string, inline: InlineTerminal): InlineTerminalHandle | undefined {
  const info = store.worker(workerId);
  if (!info || info.remote) return;
  const readOnly = !!inline.readOnly;
  const disconnected = h('p.note.warn.hidden', { role: 'status' }, 'Disconnected. Terminal input is disabled until a fresh snapshot arrives.');
  const host = h('div.term-host', readOnly ? {} : { 'data-drop': 'Drop screenshots or files to put them in the terminal' });
  const el = h('div.modal.term.inline', { role: 'region', 'aria-label': `${info.name} terminal` }, disconnected, host);
  const pathLinks = new TerminalPaths({ floor: () => store.floor ?? '', workerId, workerName: info.name, inert: readOnly });
  let findOpen = false;
  const { term, features } = createWebTerminal(
    { ...terminalOptions(), fontFamily: TERM_FONT, fontSize: termFontSize(), theme: termTheme(), disableStdin: true, scrollback: 5000 },
    {
      onExpandImage: (img) =>
        openKittyPicture(
          img,
          store.worker(workerId)?.name ?? info.name,
          () => alive,
          () => term.focus(),
          expanded,
        ),
    },
    pathLinks,
    { externalLauncher: true, onOpenChange: (open) => void ((findOpen = open), inline.onFindChange?.(open)) },
  );
  term.beginSnapshot();
  let opened = false;
  let alive = true;
  const expanded = { modal: null as Modal | null };
  const workspace = inline.mount.closest('.dash-workspace');
  const sizer = createTerminalSizer({ term, readOnly, canSend: () => mirror.ready && opened && net.up, sendResize: (cols, rows) => net.send({ t: 'term.resize', workerId, cols, rows }) });
  let session = info.createdAt;
  const refresh = () => {
    const w = store.worker(workerId);
    if (!w) {
      if (!readOnly) close();
      return;
    }
    // A restarted Orchestrator keeps its id but runs a new process the office no longer streams to this window.
    if (w.createdAt !== session) {
      session = w.createdAt;
      if (opened) void (mirror.disconnect(), net.send({ t: 'worker.attach', workerId }));
    }
  };
  const mirror = new TerminalMirror(
    term,
    () => {
      const focusIn = snapshotFocusReport(document.hasFocus() && document.activeElement === term.textarea, term.modes.sendFocusMode);
      if (focusIn && !term.options.disableStdin) net.send({ t: 'term.input', workerId, data: focusIn });
      void (disconnected.classList.add('hidden'), requestFit());
      void (term.scrollToBottom(), term.endSnapshot(), refresh());
    },
    () => net.send({ t: 'worker.attach', workerId }),
    (ready) => (term.options.disableStdin = !ready || readOnly || !net.up),
    () => toast('Could not restore the terminal. Reopen it to try again.', 'error'),
    (cols, rows) => sizer.onGeometry(cols, rows),
  );
  const offPrefs = followTerminalPrefs(term);
  term.attachCustomKeyEventHandler((e) => !features.keyException(e, csiEnter()) && !features.handleKey(e));
  term.onData((data) => {
    // Removing a dismissed worker's pane can synchronously emit blur before the mirror disconnects.
    if (readOnly || !mirror.ready || !net.up || !store.worker(workerId)) return;
    if (!isFocusReport(data) && sizer.needsClaimOnInput()) requestFit(true);
    net.send({ t: 'term.input', workerId, data });
  });
  const visibility = () => {
    if (!document.hidden || term.buffer.active.viewportY >= term.buffer.active.baseY) {
      const changed = mirror.setVisible(!document.hidden);
      if (document.hidden && changed) net.send({ t: 'worker.detach', workerId });
      else if (!document.hidden && !changed && !mirror.ready) net.send({ t: 'worker.attach', workerId });
    }
  };
  document.addEventListener('visibilitychange', visibility);
  if (document.hidden) visibility();
  const offMsg = addTerminalListener((msg: ServerMsg) => {
    if (!opened) return;
    if (msg.t === 'term.data' && msg.workerId === workerId) mirror.data(msg.data);
    else if (msg.t === 'term.geometry' && msg.workerId === workerId) mirror.geometry(msg.cols, msg.rows);
    else if (msg.t === 'term.snapshot' && msg.workerId === workerId) {
      void (sizer.onSnapshot(msg.cols, msg.rows, msg.shared), mirror.snapshot(msg));
    }
  });
  const offWorkers = store.on('workers', refresh);
  const offMission = store.on('missionControl', refresh);
  const { requestFit, setFontSize } = followTerminalFit(term, () => sizer.markBoxChanged(), sizer.sendSize, readOnly ? null : workspace);
  const offStatus = net.onStatus((up) => {
    if (!up) void (mirror.disconnect(), disconnected.classList.remove('hidden'));
  });
  const close = () => {
    if (!alive) return;
    void ((alive = false), el.remove(), document.removeEventListener('visibilitychange', visibility), offMsg(), offWorkers(), offMission(), offStatus(), offPrefs(), mirror.disconnect(), offFont(), offTheme());
    void (net.send({ t: 'worker.detach', workerId }), term.dispose());
  };
  inline.mount.replaceChildren(el);
  const csiEnter = () => wantsCsiEnter(store.worker(workerId)?.kind);
  const offFont = onTermFontSize(setFontSize);
  const offTheme = onTermTheme(() => (term.options.theme = termTheme()));
  attachTerminalDrops({
    el,
    mount: inline.mount,
    host,
    workerId,
    readOnly,
    connected: () => mirror.ready && net.up,
    canPaste: () => alive && mirror.ready && net.up,
    onPaste: (text) => void (term.paste(text), term.focus()),
  });
  refresh();
  void loadFonts()
    .then(async () => {
      if (!alive) return;
      await openTerminalRenderer(term, host, () => alive, !readOnly);
      if (!alive) return;
      void ((opened = true), sizer.setAdoptShared(store.worker(workerId)?.open === true));
      if (!document.hidden) net.send({ t: 'worker.attach', workerId });
      setTimeout(() => {
        if (alive && inline.focus !== false && !findOpen) term.focus();
      }, 50);
    })
    .catch((error: unknown) => {
      if (alive) void (toast(`Could not open terminal: ${error}`, 'error'), close());
    });
  return {
    workerId,
    close,
    focus: () => term.focus(),
    toggleFind: () => features.toggleSearch(),
    attach: () => {
      if (alive && opened && !document.hidden) net.send({ t: 'worker.attach', workerId });
    },
  };
}
