import type { ContextMenuParams, MenuItemConstructorOptions } from 'electron';
export type EditTarget = { undo(): void; redo(): void; cut(): void; copy(): void; paste(): void; selectAll(): void };
export type ContextParams = Pick<ContextMenuParams, 'linkURL' | 'isEditable' | 'selectionText' | 'editFlags'> & Partial<Pick<ContextMenuParams, 'misspelledWord' | 'dictionarySuggestions'>>;
export const companionEditMenu = (): MenuItemConstructorOptions => ({
  label: 'Edit',
  submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'pasteAndMatchStyle' }, { role: 'delete' }, { role: 'selectAll' }],
});
export function contextMenu(params: ContextParams, target: EditTarget, openLink: (url: string) => void, copyText: (text: string) => void, spell?: { replace(w: string): void; add(w: string): void }): MenuItemConstructorOptions[] {
  const items: MenuItemConstructorOptions[] = [];
  const gap = () => {
    if (items.length > 0 && items.at(-1)?.type !== 'separator') items.push({ type: 'separator' });
  };
  if (spell && params.isEditable && params.misspelledWord) {
    for (const w of params.dictionarySuggestions?.slice(0, 5) ?? []) items.push({ label: w, click: () => spell.replace(w) });
    items.push({ label: 'Add to Dictionary', click: () => spell.add(params.misspelledWord!) });
  }
  if (params.linkURL) void (gap(), items.push({ label: 'Open Link in Browser', click: () => openLink(params.linkURL) }, { label: 'Copy Link Address', click: () => copyText(params.linkURL) }));
  const f = params.editFlags;
  if (params.isEditable) {
    gap();
    items.push(
      { label: 'Undo', enabled: f.canUndo, click: () => target.undo() },
      { label: 'Redo', enabled: f.canRedo, click: () => target.redo() },
      { type: 'separator' },
      { label: 'Cut', enabled: f.canCut, click: () => target.cut() },
      { label: 'Copy', enabled: f.canCopy, click: () => target.copy() },
      { label: 'Paste', enabled: f.canPaste, click: () => target.paste() },
      { label: 'Select All', enabled: f.canSelectAll, click: () => target.selectAll() },
    );
  } else if (params.selectionText) void (gap(), items.push({ label: 'Copy', enabled: f.canCopy, click: () => target.copy() }));
  return items;
}
