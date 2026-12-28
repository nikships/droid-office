import type { Project } from './projects.js';
import { MAX_STATE_BYTES, utf8Length } from './whiteboard.js';

export type ProjectCanvas = { revision: number; html: string };
export type ProjectCanvasAction = { kind: 'publish'; html: string } | { kind: 'restore'; revision: number } | { kind: 'save'; key: string; value: string } | { kind: 'decision'; text: string };

const decisionExample = `<button data-key="hold">Hold replies</button><script>canvas.onEvent = e => { if (e.type === 'click' && e.key === 'hold') canvas.decision('Hold replies until I tap Send'); };</script>`;
export const PROJECT_CANVAS_GUIDE = `Publish a responsive HTML fragment (up to 256 KiB) with inline <style> and optionally one <script>. The script runs in a dedicated worker: no DOM, network, navigation, imports or inline event handlers. Use HTML controls, CSS and inline SVG. Give interactive elements a stable data-key. Text fields with data-key retain local drafts across revisions.
Keep the page and full-size wrappers transparent over the dark Companion theme. Use the supplied --text, --text-secondary, --accent and --border CSS variables. Give controls and select options contrasting text and backgrounds. If the owner requests a light page, set color-scheme: light on :root and supply a light background.
Render each choice yourself. canvas.decision(text) requests owner confirmation after a gesture. Pass one string, never an options object. The host handles the prompt. Cancel sends no callback or data update, so keep every choice clickable without a pending lock. Show approval only when a new matching decision appears in project history. Example: ${decisionExample}
canvas.data contains name, goal, goalRevision, revision, status, archived, members [{workerId,assignment,revision?,status?,evidence?,dependencies?}], history [{at,kind,text,workerId?,preview?}] and data (saved strings). For a history entry marked preview, use await canvas.historyText(index) to read its full text on demand by zero-based index. It returns null if unavailable. Never restore from a preview.
On open or revisit, initialize from canvas.data and canvas.drafts immediately, including any recorded decisions. canvas.onData runs only on later updates. For example, define a function sync(data), then call sync(canvas.data); canvas.onData = sync;
canvas.render(html) replaces the body; canvas.escape(text) escapes dynamic HTML. canvas.onEvent = e => ... receives click, input, change, keydown, pointerdown/move/up/cancel with e.key (data-key), value, checked, keyboardKey, x, y, width, height, buttons. Use touch-action:none for drag targets. On click, change or Enter request canvas.save(key,value) for a durable string (key: 1-80 letters, digits, dots, underscores or hyphens, value up to 64000 characters) or canvas.decision(text) for owner confirmation. One request per gesture. Read canvas.drafts[key] for unfinished text and canvas.data.data[key] for committed values.`;

// Do not spread records across the sandbox boundary: new server fields stay private by default.
export function projectCanvasData({ name, goal, goalRevision, revision, status, archived, members, history, data }: Project) {
  return {
    name,
    goal,
    goalRevision,
    revision,
    status,
    archived,
    members: members.map(({ workerId, assignment, revision, status, evidence, dependencies }) => ({ workerId, assignment, revision, status, evidence, dependencies })),
    history: history.map(({ at, kind, text, workerId, source }) => ({ at, kind, text, workerId, ...(source ? { preview: true } : {}) })),
    data: { ...data },
  };
}

// The sandbox never chooses a target project, revision to restore, or source to publish.
export function parseCanvasRequest(input: unknown) {
  if (!input || typeof input !== 'object') return;
  const { kind, key, value, text } = input as Record<string, unknown>;
  if (kind === 'save' && typeof key === 'string' && /^[a-zA-Z0-9_.-]{1,80}$/.test(key) && !Object.hasOwn(Object.prototype, key) && typeof value === 'string' && value.length <= 64_000) return { kind, key, value } as const;
  if (kind === 'decision' && typeof text === 'string' && text.trim() && text.length <= 4_000) return { kind, text: text.trim() } as const;
}

// The project transaction checks caller, lifecycle and expected revision, then stamps history.
export function applyProjectCanvas(project: Project, input: unknown, archived?: ProjectCanvas): string {
  if (!input || typeof input !== 'object') throw new Error('Invalid canvas action');
  const { kind, html, revision } = input as Record<string, unknown>;
  if (kind === 'publish' || kind === 'restore') {
    const source = kind === 'publish' ? html : archived && archived.revision === revision ? archived.html : project.canvases.find((c) => c.revision === revision)?.html;
    if (typeof source !== 'string' || !source.trim() || utf8Length(source) > MAX_STATE_BYTES) throw new Error('Missing canvas or source exceeds 256 KiB');
    // Catch common authoring mistakes without executing generated code. The frame still
    // enforces real gestures and the host validates the actual payload at runtime.
    const script = source.split(/<script\b[^<>]*>/i, 2)[1]?.split(/<\/script\s*>/i, 1)[0];
    if (script && /\bcanvas\s*\.\s*onEvent\s*\(/.test(script)) {
      throw new Error('Assign the event handler instead of calling canvas.onEvent(...). Use canvas.onEvent = event => { if (event.type === "click") { /* handle event.key */ } };');
    }
    if (script && /\bcanvas\s*\.\s*(?:decision|save)\s*\(/.test(script)) {
      if (!/\bcanvas\s*\.\s*onEvent\s*=/.test(script) || /\bcanvas\s*\.\s*decision\s*\(\s*\{/.test(script)) {
        throw new Error(`Render your own controls. Call canvas.save(key, value) or canvas.decision(text) from canvas.onEvent after a gesture, never on load or with an options object. Example: ${decisionExample}`);
      }
    }
    const canvas = { revision: project.revision + 1, html: source };
    project.canvases.push(canvas);
    project.canvas = { revision: canvas.revision };
    return kind === 'publish' ? `Published canvas ${canvas.revision}` : `Restored canvas ${revision} as ${canvas.revision}`;
  }
  const action = parseCanvasRequest(input);
  if (!action) throw new Error('Invalid canvas action');
  if (action.kind === 'decision') return action.text;
  const next = { ...project.data, [action.key]: action.value };
  if (utf8Length(JSON.stringify(next)) > MAX_STATE_BYTES) throw new Error('Project canvas data exceeds 256 KiB');
  project.data = next;
  return `Saved ${action.key} at revision ${project.revision + 1}\n${action.value}`;
}
