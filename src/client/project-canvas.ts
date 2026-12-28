import { parseCanvasRequest, projectCanvasData, type ProjectCanvas, type ProjectCanvasAction } from '../shared/project-canvas';
import type { Project } from '../shared/projects';
import runtime from './project-frame.html?raw';
import { h } from './ui/dom';
import { makeNonce } from './ui/whiteboard-surface/storage';

const positions = new Map<string, number>();

function readOnly(p: Project) {
  return p.archived || p.status === 'paused' || p.status === 'accepted';
}

export function mountProjectCanvas(container: HTMLElement, project: Project, onAction: (action: ProjectCanvasAction, expectedRevision: number) => Promise<void>) {
  const root = h('div', { style: 'display:flex;flex-direction:column;min-height:0;height:100%;width:100%' });
  const notice = h('div.stack.tight', { role: 'status', style: 'max-height:50%;overflow:auto;overflow-wrap:anywhere' });
  const surface = h('div', { style: 'flex:1;min-height:0;overflow:auto' });
  root.append(notice, surface);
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
  let watchdog: number | undefined;
  let destroyed = false;
  let pending = false;
  function stop() {
    clearInterval(watchdog);
    port?.close();
    port = undefined;
    surface.replaceChildren();
    notice.replaceChildren();
  }
  async function submit(action: ProjectCanvasAction, revision: number) {
    if (destroyed || pending || revision !== project.revision || readOnly(project)) return;
    pending = true;
    const active = port;
    try {
      await onAction(action, revision);
    } catch {
      if (!destroyed && active === port) notice.replaceChildren(h('div.note.warn', {}, 'Could not save this change. Check the latest project and try again.'));
    } finally {
      pending = false;
    }
  }
  function show(canvas?: ProjectCanvas, fallback = false) {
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
          !readOnly(project) && h('button.btn.sm', { type: 'button', onclick: () => submit({ kind: 'restore', revision: canvas.revision }, project.revision) }, 'Restore this version'),
        ),
      );
    }
    const positionKey = `${storageKey}:${canvas.revision}`;
    const frame = h('iframe', { title: 'Project canvas', sandbox: 'allow-scripts', referrerpolicy: 'no-referrer', style: 'width:100%;height:100%;display:block;border:0' });
    const { port1, port2 } = new MessageChannel();
    port = port1;
    let ready = false;
    let missed = 0;
    function fail() {
      if (port !== port1) return;
      const previous = project.canvases.find((c) => c.revision === lastGood && c.revision !== project.canvas?.revision) ?? project.canvases.at(-2);
      if (!fallback && previous) return show(previous, true);
      stop();
      surface.append(h('div.empty-state', {}, h('b', {}, 'Canvas unavailable'), h('p', {}, 'Project history and conversations are still available.'), retry));
    }
    port1.onmessage = ({ data }) => {
      if (port !== port1) return;
      if (data.type === 'error') return fail();
      if (data.type === 'ready' && !ready) {
        ready = true;
        missed = 0;
        if (!fallback) {
          lastGood = canvas.revision;
          persist();
        }
      }
      if (data.type === 'pong' && ready) missed = 0;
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
      if (data.type !== 'action' || data.revision !== project.revision || pending) return;
      const action = parseCanvasRequest(data.action);
      if (!action) {
        notice.replaceChildren(h('div.note.warn', {}, 'The canvas requested an unsupported change. Nothing was saved.'));
        return;
      }
      const revision = project.revision;
      if (action.kind === 'save') return void submit(action, revision);
      const dismiss = () => notice.replaceChildren();
      notice.replaceChildren(
        h(
          'div.note.info.stack',
          {},
          h('b', {}, 'Record this project decision?'),
          h('div', { style: 'white-space:pre-wrap' }, action.text),
          h(
            'div.row.wrap',
            {},
            h('button.btn.sm', { type: 'button', onclick: dismiss }, 'Cancel'),
            h(
              'button.btn.sm.primary',
              {
                type: 'button',
                onclick: () => {
                  dismiss();
                  if (port === port1) void submit(action, revision);
                },
              },
              'Record decision',
            ),
          ),
        ),
      );
    };
    frame.onload = () => {
      if (port !== port1) return;
      frame.onload = fail;
      frame.contentWindow?.postMessage({ html: canvas.html, data: projectCanvasData(project), drafts: Object.fromEntries(drafts), readOnly: fallback || readOnly(project), trackScroll: true, scrollY: positions.get(positionKey) }, '*', [
        port2,
      ]);
    };
    frame.srcdoc = runtime.replaceAll('__CANVAS_NONCE__', makeNonce());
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
      if (notice.querySelector('.info')) notice.replaceChildren();
      port?.postMessage({ type: 'data', data: projectCanvasData(project) });
    },
    destroy() {
      destroyed = true;
      stop();
      root.remove();
    },
  };
}
