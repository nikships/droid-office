import { DROP_MAX_BYTES, PROMPT_IMAGES_MAX, PROMPT_IMAGE_TYPES } from '../../shared/drops';
import { store } from '../state';
import { withToken } from '../token';
import { h, toast } from './dom';
export type PromptImages = {
  element: HTMLElement;
  add(files: File[]): void;
  /** Attaches pictures the office already has, all or none. */
  attach(ids: readonly string[]): boolean;
  ids(): string[];
  busy(): boolean;
  settled(): Promise<void>;
  take(): string[];
  discard(): void;
  /** Keep draft pictures for this worker's next composer. */
  part(): void;
  restage(): void;
  setEnabled(enabled: boolean): void;
  dropZone(zone: HTMLElement, mark?: HTMLElement): void;
};
const dropped = new WeakSet<Event>();
const pending = new Set<Promise<unknown>>();
function track(request: Promise<unknown>) {
  pending.add(request);
  const done = () => pending.delete(request);
  void request.then(done, done);
}
export const settlePromptImages = () => Promise.allSettled(pending);
/** Staged pictures and any files still uploading when the worker pane closed. */
const parted = new Map<string, (string | File)[]>();
type Item = { file?: File; url: string; id?: string; removed?: boolean };
export function promptImages(textarea: HTMLTextAreaElement, worker?: string, floor = store.floor ?? ''): PromptImages {
  const items: Item[] = [];
  const waiting: (() => void)[] = [];
  let enabled = true;
  const element = h('div.pimgs', { role: 'list', 'aria-label': 'Attached pictures' });
  const query = (extra: Record<string, string>) => new URLSearchParams({ floor, ...(worker ? { worker } : {}), ...extra });
  const upload = async (f: File): Promise<string> => {
    const name = f.name || 'That picture';
    const res = await fetch(withToken(`/api/prompt/image?${query({ name: f.name })}`), { method: 'POST', headers: { 'content-type': f.type }, body: f });
    const r = (await res.json().catch(() => ({}))) as { id?: string; error?: string };
    if (!res.ok || !r.id) throw new Error(r.error ?? `${name} could not be attached`);
    return r.id;
  };
  const forget = (id: string) => fetch(withToken(`/api/prompt/image?${query({ id })}`), { method: 'DELETE' }).catch(() => {});
  const ids = () => items.flatMap((i) => (i.id ? [i.id] : []));
  const busy = () => items.some((i) => !i.id);
  const settle = () => {
    if (!busy()) for (const fn of waiting.splice(0)) fn();
  };
  const render = () => {
    element.replaceChildren(
      ...items.map((item, i) =>
        h(
          'div.pimg',
          { role: 'listitem', class: item.id ? '' : 'uploading', title: `Image ${i + 1}: ${item.file?.name || 'pasted picture'}` },
          h('img', { src: item.url, alt: `Image ${i + 1}` }),
          h('span.pimg-n', {}, String(i + 1)),
          h('button.pimg-x', { type: 'button', 'aria-label': `Remove image ${i + 1}`, title: 'Remove', onclick: () => remove(item) }, '✕'),
        ),
      ),
    );
  };
  const remove = (item: Item) => {
    void (items.splice(items.indexOf(item), 1), (item.removed = true), URL.revokeObjectURL(item.url));
    if (item.id) track(forget(item.id));
    void (render(), settle(), textarea.focus());
  };
  const add = (files: File[]) => {
    if (!enabled) return;
    for (const file of files) {
      if (!PROMPT_IMAGE_TYPES.includes(file.type)) {
        toast(`${file.name || 'That file'} isn't a PNG, JPEG, GIF or WebP picture`, 'warn');
        continue;
      }
      if (file.size > DROP_MAX_BYTES) {
        toast(`${file.name || 'That picture'} is too big to send (${DROP_MAX_BYTES / 1024 / 1024} MB at most)`, 'warn');
        continue;
      }
      if (items.length >= PROMPT_IMAGES_MAX) {
        toast(`A prompt takes at most ${PROMPT_IMAGES_MAX} pictures`, 'warn');
        break;
      }
      const item: Item = { file, url: URL.createObjectURL(file) };
      items.push(item);
      const staged = upload(file).then(
        (id) => {
          if (item.removed) return forget(id);
          void ((item.id = id), render(), settle());
        },
        (err: Error) => {
          if (item.removed) return;
          const at = items.indexOf(item);
          if (at >= 0) items.splice(at, 1);
          void (URL.revokeObjectURL(item.url), toast(err.message, 'warn'), render(), settle());
        },
      );
      track(staged);
    }
    render();
  };
  textarea.addEventListener('paste', (e) => {
    if (!enabled) return;
    const files = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith('image/'));
    if (!files.length || e.clipboardData?.getData('text/plain')) return;
    void (e.preventDefault(), add(files));
  });
  const release = () => {
    for (const item of items.splice(0)) URL.revokeObjectURL(item.url);
    render();
  };
  const attach = (staged: readonly string[]) => {
    if (items.length + staged.length > PROMPT_IMAGES_MAX) return false;
    for (const id of staged) items.push({ id, url: withToken(`/api/prompt/image?${query({ id })}`) });
    return render(), true;
  };
  const key = worker && `${floor}:${worker}`;
  if (key) {
    const pending = parted.get(key) ?? [];
    for (const picture of pending.splice(0, PROMPT_IMAGES_MAX)) {
      if (typeof picture === 'string') attach([picture]);
      else add([picture]);
    }
    if (!pending.length) parted.delete(key);
  }
  return {
    element,
    add,
    attach,
    ids,
    busy,
    settled: () => (busy() ? new Promise<void>((resolve) => waiting.push(resolve)) : Promise.resolve()),
    take() {
      const taken = ids();
      return release(), taken;
    },
    discard() {
      for (const item of items) {
        item.removed = true;
        if (item.id) track(forget(item.id));
      }
      release();
    },
    part() {
      if (!key) return this.discard();
      if (items.length) parted.set(key, [...(parted.get(key) ?? []), ...items.map((item) => item.id ?? item.file!)]);
      // A pending upload may finish after another pane starts staging the file.
      for (const item of items) item.removed = true;
      release();
    },
    restage() {
      const files = items.flatMap((item) => item.file ?? []);
      this.discard();
      add(files);
    },
    setEnabled(next) {
      enabled = next;
    },
    dropZone(zone, mark = zone) {
      const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files');
      let depth = 0;
      const end = () => void ((depth = 0), mark.classList.remove('dropping'));
      zone.addEventListener('dragenter', (e) => {
        if (!hasFiles(e)) return;
        if (!enabled) return e.preventDefault();
        void (e.preventDefault(), depth++, mark.classList.add('dropping'));
      });
      zone.addEventListener('dragover', (e) => {
        if (!hasFiles(e)) return;
        void (e.preventDefault(), (e.dataTransfer!.dropEffect = enabled ? 'copy' : 'none'));
      });
      zone.addEventListener('dragleave', (e) => {
        if (!enabled) return end();
        if (hasFiles(e) && --depth <= 0) end();
      });
      zone.addEventListener('drop', (e) => {
        if (!hasFiles(e)) return;
        void (e.preventDefault(), end());
        if (!enabled || dropped.has(e)) return;
        void (dropped.add(e), add([...e.dataTransfer!.files]));
      });
    },
  };
}
