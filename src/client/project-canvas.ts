import { parseCanvasRequest, projectCanvasData, type ProjectCanvas, type ProjectCanvasAction } from '../shared/project-canvas';
import type { Project } from '../shared/projects';
import { FACTORY_ARTIFACT_CSS } from '../shared/whiteboard/artifact-css';
import runtime from './project-frame.html?raw';
import { withToken } from './token';
import { h } from './ui/dom';
import { artifactFrame } from './ui/whiteboard-surface/artifact-frame';

const positions = new Map<string, number>();
const projectRuntime = runtime.replace('__ARTIFACT_CSS__', () => FACTORY_ARTIFACT_CSS);

function artifactTheme() {
  const style = getComputedStyle(document.body);
  const tokens = ['--text', '--text-secondary', '--accent', '--border', '--border-strong', '--surface', '--surface-raised'];
  return Object.fromEntries(tokens.map((key) => [key, style.getPropertyValue(key)]));
}

export async function projectHistoryText(project: Project, index: number): Promise<string> {
  const entry = project.history[index];
  if (!entry.source) return entry.text;
  const res = await fetch(withToken(`/api/projects/${encodeURIComponent(project.id)}/history/${index}`), { signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error('Could not load history entry.');
  return (await res.json()).text;
}

function readOnly(p: Project) {
  return p.archived || p.status === 'paused' || p.status === 'accepted';
}

export function mountProjectCanvas(container: HTMLElement, project: Project, onAction: (action: ProjectCanvasAction, expectedRevision: number) => Promise<void>) {
  const root = h('div', { style: 'display:flex;flex-direction:column;min-height:0;height:100%;width:100%' });
  const notice = h('div.stack.tight', { role: 'status', style: 'flex:none;max-height:65%;overflow:auto;overflow-wrap:anywhere' });
  const decision = h('div.stack.tight', { style: 'flex:none;max-height:65%;overflow:auto;overflow-wrap:anywhere' });
  const surface = h('div', { style: 'flex:1;min-height:0;overflow:auto' });
  root.append(decision, notice, surface);
  container.replaceChildren(root);
  const storageKey = `project-canvas:${JSON.stringify([project.floorId, project.id])}`;
  const drafts = new Map<string, string>();
  let lastGood: number | undefined;
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? '{}');
    lastGood = saved.lastGood;
    for (const [key, value] of Object.entries(saved.drafts ?? {})) if (typeof value === 'string' && project.data[key] !== value) drafts.set(key, value);
  } catch {
    /* Storage can be disabled in a WebView. */
  }
  function persist() {
    try {
      localStorage.setItem(storageKey, JSON.stringify({ lastGood, drafts: Object.fromEntries(drafts) }));
    } catch {
      notice.replaceChildren(h('div.note.warn', {}, 'Local storage unavailable. Save edits before leaving.'));
    }
  }
  let port: MessagePort | undefined;
  const theme = new MutationObserver(() => port?.postMessage({ type: 'theme', tokens: artifactTheme() }));
  let watchdog: number | undefined;
  let destroyed = false;
  let cancelDecision: (() => void) | undefined;
  function stop() {
    clearInterval(watchdog);
    theme.disconnect();
    port?.close();
    port = undefined;
    cancelDecision?.();
    surface.replaceChildren();
    notice.replaceChildren();
  }
  async function show(canvas?: Project['canvas'], fallback = false) {
    stop();
    if (!canvas) return;
    const retry = h('button.btn.sm', { type: 'button', onclick: () => show(project.canvas) }, 'Retry');
    if (fallback) {
      notice.append(
        h(
          'div.note.warn.row.wrap',
          {},
          `Canvas ${project.canvas?.revision} failed. Viewing ${canvas.revision} read-only.`,
          retry,
          !readOnly(project) && h('button.btn.sm', { type: 'button', onclick: () => enqueue({ kind: 'restore', revision: canvas.revision }) }, 'Restore this version'),
        ),
      );
    }
    const positionKey = `${storageKey}:${canvas.revision}`;
    const { iframe: frame } = artifactFrame('Project canvas', { runtime: projectRuntime })!;
    frame.style.cssText = 'width:100%;height:100%;display:block;border:0';
    const { port1, port2 } = new MessageChannel();
    port = port1;
    let ready = false;
    let missed = 0;
    const queue: ProjectCanvasAction[] = [];
    let chainStart = project.revision;
    let acknowledged = project.revision;
    function confirmDecision(text: string) {
      return new Promise<boolean>((resolve) => {
        const finish = (confirmed: boolean) => {
          if (cancelDecision !== cancel) return;
          cancelDecision = undefined;
          const focused = decision.contains(document.activeElement);
          decision.replaceChildren();
          if (port === port1) {
            frame.inert = false;
            if (focused) port1.postMessage({ type: 'focusDecision' });
          }
          resolve(confirmed);
        };
        const cancel = () => finish(false);
        cancelDecision = cancel;
        frame.inert = true;
        const back = h('button.btn.sm', { type: 'button', onclick: cancel }, 'Cancel');
        const record = h('button.btn.sm.primary', { type: 'button', onclick: () => finish(true) }, 'Record decision');
        const prompt = h('div.note.info.stack', { style: 'min-height:0' }, h('b', {}, 'Record this project decision?'), h('div', { style: 'white-space:pre-wrap;overflow:auto' }, text), h('div.row.wrap', {}, back, record));
        prompt.onkeydown = (event) => {
          if (event.key === 'Escape') cancel();
        };
        notice.replaceChildren();
        decision.replaceChildren(prompt);
        back.focus({ preventScroll: true });
      });
    }
    // Each frame owns its own FIFO. Only a successful write can advance the
    // expected revision of the remaining gestures, never a poll or a retry.
    async function enqueue(action: ProjectCanvasAction) {
      if (port !== port1 || readOnly(project)) return;
      queue.push(action);
      if (queue.length > 1) return;
      try {
        while (queue.length && port === port1) {
          const next = queue[0];
          const revision = project.revision;
          const approved = next.kind !== 'decision' || (await confirmDecision(next.text));
          if (port !== port1 || readOnly(project)) return;
          if (revision !== project.revision) throw new Error('Project changed');
          if (!approved) {
            queue.shift();
            continue;
          }
          if (revision !== acknowledged) chainStart = revision;
          if (next.kind === 'decision') notice.replaceChildren(h('div.note', {}, 'Recording decision…'));
          await onAction(next, revision);
          if (port !== port1) return;
          acknowledged = revision + 1;
          queue.shift();
          if (next.kind === 'decision') {
            const receipt = h('div.note.good', {}, 'Decision recorded.');
            notice.replaceChildren(receipt);
            window.setTimeout(() => receipt.remove(), 4000);
          }
          if (queue.length && project.revision !== acknowledged) throw new Error('Project changed');
        }
      } catch {
        queue.length = 0;
        if (port === port1) notice.replaceChildren(h('div.note.warn', {}, 'Some changes were not saved. Check the latest project and try again.'));
      }
    }
    function fail() {
      if (port !== port1) return;
      const previous = project.canvases.find((c) => c.revision === lastGood && c.revision !== project.canvas?.revision) ?? project.canvases.at(-2);
      if (!fallback && previous) return void show(previous, true);
      stop();
      surface.append(h('div.empty-state', {}, h('b', {}, 'Canvas unavailable'), h('p', {}, 'Project history and conversations are still available.'), retry));
    }
    let page: ProjectCanvas;
    try {
      const response = await fetch(withToken(`/api/projects/${encodeURIComponent(project.id)}/canvases/${canvas.revision}`), { signal: AbortSignal.timeout(10000) });
      if (!response.ok) return fail();
      page = await response.json();
      if (page.revision !== canvas.revision || typeof page.html !== 'string') return fail();
    } catch {
      return fail();
    }
    if (port !== port1) return;
    const pending = new Set<number>();
    const waiting: number[] = [];
    const startupReads = new Set<number>();
    let startupDeadline = 0;
    async function readHistory(index: number) {
      while (port === port1) {
        // Give each distinct startup read its fetch timeout. A loop reading
        // the same entry must not keep a blank page alive indefinitely.
        if (!ready && !startupReads.has(index)) {
          startupReads.add(index);
          startupDeadline = performance.now() + 15000;
        }
        const text = await projectHistoryText(project, index).catch(() => null);
        pending.delete(index);
        if (port !== port1) return;
        port1.postMessage({ type: 'history', index, text });
        const next = waiting.shift();
        if (next === undefined) return;
        index = next;
      }
    }
    port1.onmessage = ({ data }) => {
      if (port !== port1) return;
      if (data.type === 'history') {
        const { index } = data;
        if (!Number.isSafeInteger(index) || pending.has(index)) return;
        if (!project.history[index]?.source) return port1.postMessage({ type: 'history', index, text: null });
        pending.add(index);
        if (pending.size <= 4) void readHistory(index);
        else waiting.push(index);
        return;
      }
      if (data.type === 'error') return fail();
      if (data.type === 'ready' && !ready) {
        ready = true;
        startupReads.clear();
        missed = 0;
        if (!fallback) {
          lastGood = canvas.revision;
          persist();
        }
      }
      if (data.type === 'pong' && (ready || (pending.size && performance.now() < startupDeadline))) missed = 0;
      if (data.type === 'scroll') positions.set(positionKey, data.y);
      if (!ready || fallback || readOnly(project)) return;
      if (data.type === 'draft') {
        const edit = parseCanvasRequest({ kind: 'save', key: data.key, value: data.value });
        if (edit?.kind !== 'save') {
          notice.replaceChildren(h('div.note.warn', {}, 'This field cannot retain a local draft. Copy your edit before leaving.'));
          return;
        }
        if (project.data[edit.key] === edit.value) drafts.delete(edit.key);
        else drafts.set(edit.key, edit.value);
        persist();
      }
      if (data.type !== 'action') return;
      // A worker response can cross a save acknowledgment in transit. Only
      // bridge that gap if every intervening revision was our own write.
      const ownWrites = acknowledged === project.revision && data.revision >= chainStart && data.revision < acknowledged;
      if (data.revision !== project.revision && !ownWrites) {
        notice.replaceChildren(h('div.note.warn', {}, 'The project changed. Try this change again.'));
        return;
      }
      const action = parseCanvasRequest(data.action);
      if (!action) {
        notice.replaceChildren(h('div.note.warn', {}, 'The canvas requested an unsupported change. Nothing was saved.'));
        return;
      }
      void enqueue(action);
    };
    frame.onload = () => {
      if (port !== port1) return;
      frame.onload = fail;
      theme.observe(document.body, { attributeFilter: ['data-theme'] });
      frame.contentWindow?.postMessage(
        { html: page.html, tokens: artifactTheme(), data: projectCanvasData(project), drafts: Object.fromEntries(drafts), readOnly: fallback || readOnly(project), trackScroll: true, scrollY: positions.get(positionKey) },
        '*',
        [port2],
      );
    };
    surface.append(frame);
    watchdog = window.setInterval(() => {
      if (document.hidden) return;
      if (++missed > 4) return fail();
      port1.postMessage({ type: 'ping' });
    }, 1000);
  }
  show(project.canvas);
  return {
    update(next: Project) {
      if (destroyed || next.id !== project.id || next.floorId !== project.floorId || next.revision <= project.revision) return;
      const reload = next.canvas?.revision !== project.canvas?.revision || readOnly(next) !== readOnly(project);
      project = next;
      for (const [key, value] of drafts) if (project.data[key] === value) drafts.delete(key);
      persist();
      if (reload) return show(project.canvas);
      cancelDecision?.();
      port?.postMessage({ type: 'data', data: projectCanvasData(project) });
    },
    destroy() {
      destroyed = true;
      stop();
      root.remove();
    },
  };
}
