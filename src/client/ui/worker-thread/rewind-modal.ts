import type { DaemonRewindFileSnapshot, DaemonRewindInfo } from '../../../shared/daemon';
import { defaultRewindForkTitle, formatByteSize } from '../../daemon-rpc';
import type { Net } from '../../net';
import { h, openModal, toast } from '../dom';
import { icon } from '../icons';

export interface DaemonRewindOptions {
  net: Net;
  workerId: string;
  workerName: string;
  messageId: string;
  text?: string;
  busy: boolean;
  onRewound?: () => void;
}

/**
 * Structured Daemon Rewind Modal (`worker.daemon.rewind_info` -> `worker.daemon.rewind`):
 * Shows checkable lists of restorable files (with byte sizes), created files to delete,
 * evicted file warnings, an editable fork title, and actions for Conversation Only vs.
 * Conversation & Selected Files.
 */
export function openDaemonRewindModal(opts: DaemonRewindOptions): void {
  const { net, workerId, workerName, messageId, text, busy, onRewound } = opts;
  if (busy) {
    toast('Rewind is only available while Droid is idle.', 'warn');
    return;
  }

  let disposed = false;
  let rewinding = false;
  let info: DaemonRewindInfo | undefined;

  const selectedRestore = new Set<string>();
  const selectedDelete = new Set<string>();

  const forkTitleInput = h('input.input', {
    type: 'text',
    value: defaultRewindForkTitle(text),
    maxlength: 120,
    placeholder: 'Fork title…',
    'aria-label': 'Fork title',
  });

  const filesWrap = h('div.wt-drewind-files.stack.tight', {}, h('div.wt-drewind-loading', {}, h('span.spinner', { 'aria-hidden': 'true' }), h('span', {}, 'Inspecting file snapshots…')));
  const errorNote = h('p.note.bad.hidden', { role: 'alert' });

  const cancelBtn = h('button.btn.ghost', { type: 'button', onclick: () => modal.close() }, 'Cancel');
  const convOnlyBtn = h('button.btn', { type: 'button' }, 'Rewind Conversation Only');
  const withFilesBtn = h('button.btn.accent', { type: 'button', disabled: true }, 'Rewind Conversation & Selected Files');

  const syncButtons = () => {
    const selectedCount = selectedRestore.size + selectedDelete.size;
    convOnlyBtn.disabled = rewinding;
    withFilesBtn.disabled = rewinding || !info || selectedCount === 0;
    withFilesBtn.textContent = selectedCount > 0 ? `Rewind & Restore (${selectedCount})` : 'Rewind Conversation & Selected Files';
  };

  const renderInfo = (data: DaemonRewindInfo) => {
    info = data;
    selectedRestore.clear();
    selectedDelete.clear();
    for (const f of data.availableFiles) selectedRestore.add(f.filePath);
    for (const f of data.createdFiles) selectedDelete.add(f.filePath);

    const sections: HTMLElement[] = [];

    if (data.availableFiles.length) {
      const toggleAll = (checked: boolean) => {
        selectedRestore.clear();
        if (checked) for (const f of data.availableFiles) selectedRestore.add(f.filePath);
        for (const box of restoreList.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')) box.checked = checked;
        syncButtons();
      };
      const restoreList = h(
        'div.wt-drewind-list',
        {},
        ...data.availableFiles.map((file) => {
          const box = h('input', {
            type: 'checkbox',
            checked: true,
            onchange: () => {
              if (box.checked) selectedRestore.add(file.filePath);
              else selectedRestore.delete(file.filePath);
              syncButtons();
            },
          });
          return h('label.wt-drewind-row', { title: file.filePath }, box, h('span.wt-drewind-path', {}, file.filePath), h('span.wt-drewind-meta', {}, formatByteSize(file.size)), h('span.wt-drewind-tag.is-restore', {}, 'restore'));
        }),
      );
      sections.push(
        h(
          'section.wt-drewind-section.stack.tight',
          {},
          h(
            'div.row.between',
            {},
            h('span.eyebrow', {}, `Files to restore · ${data.availableFiles.length}`),
            h('span.wt-drewind-bulk', {}, h('button.btn.ghost.sm', { type: 'button', onclick: () => toggleAll(true) }, 'All'), h('button.btn.ghost.sm', { type: 'button', onclick: () => toggleAll(false) }, 'None')),
          ),
          restoreList,
        ),
      );
    }

    if (data.createdFiles.length) {
      const deleteList = h(
        'div.wt-drewind-list',
        {},
        ...data.createdFiles.map((file) => {
          const box = h('input', {
            type: 'checkbox',
            checked: true,
            onchange: () => {
              if (box.checked) selectedDelete.add(file.filePath);
              else selectedDelete.delete(file.filePath);
              syncButtons();
            },
          });
          return h('label.wt-drewind-row', { title: file.filePath }, box, h('span.wt-drewind-path', {}, file.filePath), h('span.wt-drewind-tag.is-delete', {}, 'delete'));
        }),
      );
      sections.push(h('section.wt-drewind-section.stack.tight', {}, h('span.eyebrow', {}, `Created files to delete · ${data.createdFiles.length}`), deleteList));
    }

    if (!data.availableFiles.length && !data.createdFiles.length) {
      sections.push(h('p.note.info', {}, 'No workspace files were modified after this message. Rewinding will fork the conversation here.'));
    }

    if (data.evictedFiles.length) {
      sections.push(
        h(
          'div.note.warn.wt-drewind-evicted.stack.tight',
          {},
          h('div.row', {}, icon('alert', 14), h('strong', {}, `${data.evictedFiles.length} file snapshot${data.evictedFiles.length === 1 ? '' : 's'} unavailable`)),
          h('ul.wt-drewind-evicted-list', {}, ...data.evictedFiles.map((ev) => h('li', { title: ev.filePath }, h('code', {}, ev.filePath), h('span', {}, ` — ${ev.reason}`)))),
        ),
      );
    }

    filesWrap.replaceChildren(...sections);
    syncButtons();
  };

  const executeRewind = async (includeSelectedFiles: boolean) => {
    if (rewinding) return;
    rewinding = true;
    errorNote.classList.add('hidden');
    cancelBtn.disabled = true;
    convOnlyBtn.disabled = true;
    withFilesBtn.disabled = true;
    forkTitleInput.disabled = true;

    const activeBtn = includeSelectedFiles ? withFilesBtn : convOnlyBtn;
    activeBtn.replaceChildren(h('span.spinner', { 'aria-hidden': 'true' }), h('span', {}, 'Rewinding…'));

    const filesToRestore: DaemonRewindFileSnapshot[] = includeSelectedFiles && info ? info.availableFiles.filter((f) => selectedRestore.has(f.filePath)) : [];
    const filesToDelete: { filePath: string }[] = includeSelectedFiles && info ? info.createdFiles.filter((f) => selectedDelete.has(f.filePath)) : [];
    const forkTitle = forkTitleInput.value.trim() || defaultRewindForkTitle(text);

    const res = await net.requestDaemon(
      {
        t: 'worker.daemon.rewind',
        workerId,
        messageId,
        filesToRestore,
        filesToDelete,
        forkTitle,
      },
      'worker.daemon.rewound',
      60_000,
    );

    if (disposed) return;
    rewinding = false;

    if ('ok' in res && res.ok) {
      modal.close();
      const parts: string[] = [];
      if (res.restoredCount) parts.push(`restored ${res.restoredCount} file${res.restoredCount === 1 ? '' : 's'}`);
      if (res.deletedCount) parts.push(`deleted ${res.deletedCount} file${res.deletedCount === 1 ? '' : 's'}`);
      const failed = (res.failedRestoreCount ?? 0) + (res.failedDeleteCount ?? 0);
      if (failed) parts.push(`${failed} failed`);
      const summary = parts.length ? `Rewound — ${parts.join(', ')}.` : 'Rewound conversation.';
      toast(summary, failed ? 'warn' : 'info');
      onRewound?.();
      return;
    }

    cancelBtn.disabled = false;
    forkTitleInput.disabled = false;
    convOnlyBtn.replaceChildren('Rewind Conversation Only');
    errorNote.textContent = res.error ?? 'Failed to rewind conversation.';
    errorNote.classList.remove('hidden');
    syncButtons();
  };

  convOnlyBtn.addEventListener('click', () => void executeRewind(false));
  withFilesBtn.addEventListener('click', () => void executeRewind(true));

  const content = h(
    'div.modal.wt-daemon-rewind',
    { role: 'dialog', 'aria-label': 'Rewind Session' },
    h('header', {}, h('div.titles', {}, h('h2', {}, 'Rewind Session'), h('p.sub', {}, workerName))),
    h('div.body.stack', {}, text ? h('p.note.wt-drewind-quote', { title: text }, text.slice(0, 200)) : null, h('div.field', {}, h('label', {}, 'Fork Title'), forkTitleInput), filesWrap, errorNote),
    h('footer', {}, cancelBtn, h('span.grow'), convOnlyBtn, withFilesBtn),
  );

  const modal = openModal(content, {
    doing: 'rewinding daemon session',
    escCloses: () => !rewinding,
    backdropCloses: false,
    onClose: () => {
      disposed = true;
    },
  });

  void net.requestDaemon({ t: 'worker.daemon.rewind_info', workerId, messageId }, 'worker.daemon.rewind_info').then((res) => {
    if (disposed) return;
    if ('info' in res && res.info) {
      renderInfo(res.info);
    } else {
      filesWrap.replaceChildren(h('p.note.warn', {}, res.error ?? 'Could not inspect file snapshots. You can still rewind the conversation only.'));
      syncButtons();
    }
  });
}
