import type { DaemonContextBreakdown, DaemonContextUsage } from '../../../shared/daemon';
import { contextBreakdownSegments, contextUsagePercent, contextUsageTone, formatTokenCount } from '../../daemon-rpc';
import type { Net } from '../../net';
import { h, openModal, toast } from '../dom';
import { icon } from '../icons';

export interface ContextPopoverOptions {
  net: Net;
  workerId: string;
  workerName: string;
  usage?: DaemonContextUsage;
  readOnly?: boolean;
}

/** Opens the luminous Context Breakdown & Compaction modal for a daemon-hosted worker. */
export function openContextPopover(opts: ContextPopoverOptions): void {
  const { net, workerId, workerName, readOnly } = opts;
  let compacting = false;
  let disposed = false;

  const summaryWrap = h('div.wt-ctx-summary');
  const barTrack = h('div.wt-ctx-bar', { role: 'img', 'aria-label': 'Context token usage by category' });
  const categoriesList = h('div.wt-ctx-cats');
  const tablesWrap = h('div.wt-ctx-tables.stack.tight');
  const statusBanner = h('div.note.hidden', { role: 'status' });

  const instructionsInput = h('textarea.input.wt-ctx-instructions', {
    rows: 2,
    placeholder: 'Optional focus instructions (e.g. "Preserve API contracts and failing test details")…',
    'aria-label': 'Custom compaction instructions',
  });
  const compactBtn = h('button.btn.accent.sm', { type: 'button' }, icon('layers', 13), h('span', {}, 'Compact Session'));
  const refreshBtn = h('button.btn.ghost.sm', { type: 'button', title: 'Refresh breakdown' }, icon('refresh', 13), h('span', {}, 'Refresh'));

  const compactSection = readOnly
    ? null
    : h(
        'section.wt-ctx-compact.section',
        {},
        h('div.eyebrow', {}, 'Manual Compaction'),
        h('p.wt-ctx-compact-copy', {}, 'Summarize older messages to free context space while keeping key decisions and state.'),
        instructionsInput,
        h('div.row.between', {}, h('span.wt-ctx-compact-hint', {}, 'Runs in-place on the active daemon session'), compactBtn),
      );

  const body = h('div.body.stack', {}, statusBanner, summaryWrap, barTrack, categoriesList, tablesWrap, compactSection);
  const closeBtn = h('button.btn.ghost', { type: 'button', onclick: () => modal.close() }, 'Close');
  const content = h(
    'div.modal.wt-context-modal',
    { role: 'dialog', 'aria-label': `${workerName} context breakdown` },
    h('header', {}, h('div.titles', {}, h('h2', {}, 'Context Breakdown'), h('p.sub', {}, workerName)), h('div.actions', {}, refreshBtn)),
    body,
    h('footer', {}, h('span.grow'), closeBtn),
  );

  const modal = openModal(content, {
    doing: 'inspecting context usage',
    escCloses: () => !compacting,
    onClose: () => {
      disposed = true;
    },
  });

  const showBanner = (text: string, tone: 'good' | 'bad' | 'info' | '') => {
    statusBanner.className = tone ? `note ${tone}` : 'note hidden';
    statusBanner.textContent = text;
  };

  const renderUsageHeader = (usage: DaemonContextUsage, modelDisplayName?: string) => {
    const pct = contextUsagePercent(usage.usedTokens, usage.contextBudget);
    const tone = contextUsageTone(pct);
    summaryWrap.dataset.tone = tone;
    summaryWrap.replaceChildren(
      h(
        'div.wt-ctx-metrics',
        {},
        h('div.wt-ctx-metric', {}, h('span.wt-ctx-metric-label', {}, 'Used'), h('strong.wt-ctx-metric-val', {}, `${formatTokenCount(usage.usedTokens)}`), h('small', {}, `${pct}%`)),
        h('div.wt-ctx-metric', {}, h('span.wt-ctx-metric-label', {}, 'Free'), h('strong.wt-ctx-metric-val', {}, formatTokenCount(usage.freeTokens))),
        h('div.wt-ctx-metric', {}, h('span.wt-ctx-metric-label', {}, 'Budget'), h('strong.wt-ctx-metric-val', {}, formatTokenCount(usage.contextBudget))),
      ),
      ...(modelDisplayName || usage.modelId ? [h('div.wt-ctx-model', { title: usage.modelId }, modelDisplayName || usage.modelId)] : []),
    );
  };

  const renderBreakdown = (breakdown: DaemonContextBreakdown) => {
    renderUsageHeader(breakdown, breakdown.modelDisplayName);
    const segments = contextBreakdownSegments(breakdown);
    barTrack.replaceChildren(
      ...segments.map((seg) => {
        const el = h('div.wt-ctx-seg', {
          'data-color': seg.colorKey,
          title: `${seg.name}: ${formatTokenCount(seg.tokens)} (${Math.round(seg.percent)}%)`,
        });
        el.style.width = `${seg.percent.toFixed(2)}%`;
        return el;
      }),
    );

    const budget = Math.max(1, breakdown.contextBudget || breakdown.usedTokens + breakdown.freeTokens);
    categoriesList.replaceChildren(
      ...breakdown.categories.map((cat, idx) => {
        const pct = Math.round((cat.tokens / budget) * 100);
        const swatch = h('span.wt-ctx-swatch', { 'data-color': cat.colorKey || `cat-${idx % 6}`, 'aria-hidden': 'true' });
        return h('div.wt-ctx-cat-row', {}, swatch, h('span.wt-ctx-cat-name', { title: cat.name }, cat.name), h('span.wt-ctx-cat-tokens', {}, formatTokenCount(cat.tokens)), h('span.wt-ctx-cat-pct', {}, `${pct}%`));
      }),
    );

    const disclosures: HTMLElement[] = [];
    if (breakdown.mcpServers?.length) {
      const totalTokens = breakdown.mcpServers.reduce((sum, s) => sum + s.tokens, 0);
      disclosures.push(
        h(
          'details.disclosure.wt-ctx-disclosure',
          {},
          h('summary', {}, h('span.disclosure-label', {}, `MCP Servers (${breakdown.mcpServers.length})`), h('span.disclosure-meta', {}, `${formatTokenCount(totalTokens)} tok`)),
          h(
            'div.disclosure-body',
            {},
            h(
              'table.wt-ctx-table',
              {},
              h('thead', {}, h('tr', {}, h('th', {}, 'Server'), h('th.num', {}, 'Tools'), h('th.num', {}, 'Tokens'))),
              h('tbody', {}, ...breakdown.mcpServers.map((s) => h('tr', {}, h('td.wt-ctx-cell-name', { title: s.name }, s.name), h('td.num', {}, String(s.toolCount)), h('td.num', {}, formatTokenCount(s.tokens))))),
            ),
          ),
        ),
      );
    }
    if (breakdown.skills?.length) {
      const totalTokens = breakdown.skills.reduce((sum, s) => sum + s.tokens, 0);
      disclosures.push(
        h(
          'details.disclosure.wt-ctx-disclosure',
          {},
          h('summary', {}, h('span.disclosure-label', {}, `Skills (${breakdown.skills.length})`), h('span.disclosure-meta', {}, `${formatTokenCount(totalTokens)} tok`)),
          h(
            'div.disclosure-body',
            {},
            h(
              'table.wt-ctx-table',
              {},
              h('thead', {}, h('tr', {}, h('th', {}, 'Skill'), h('th', {}, 'Scope'), h('th.num', {}, 'Tokens'))),
              h('tbody', {}, ...breakdown.skills.map((s) => h('tr', {}, h('td.wt-ctx-cell-name', { title: s.name }, s.name), h('td', {}, s.location), h('td.num', {}, formatTokenCount(s.tokens))))),
            ),
          ),
        ),
      );
    }
    if (breakdown.droids?.length) {
      const totalTokens = breakdown.droids.reduce((sum, d) => sum + d.tokens, 0);
      disclosures.push(
        h(
          'details.disclosure.wt-ctx-disclosure',
          {},
          h('summary', {}, h('span.disclosure-label', {}, `Droids (${breakdown.droids.length})`), h('span.disclosure-meta', {}, `${formatTokenCount(totalTokens)} tok`)),
          h(
            'div.disclosure-body',
            {},
            h(
              'table.wt-ctx-table',
              {},
              h('thead', {}, h('tr', {}, h('th', {}, 'Droid'), h('th', {}, 'Scope'), h('th.num', {}, 'Tokens'))),
              h('tbody', {}, ...breakdown.droids.map((d) => h('tr', {}, h('td.wt-ctx-cell-name', { title: d.name }, d.name), h('td', {}, d.location), h('td.num', {}, formatTokenCount(d.tokens))))),
            ),
          ),
        ),
      );
    }
    tablesWrap.replaceChildren(...disclosures);
  };

  const loadBreakdown = async () => {
    refreshBtn.disabled = true;
    if (!categoriesList.childElementCount) {
      categoriesList.replaceChildren(h('div.wt-ctx-loading', {}, h('span.spinner', { 'aria-hidden': 'true' }), h('span', {}, 'Loading context breakdown…')));
    }
    const res = await net.requestDaemon({ t: 'worker.daemon.context', workerId }, 'worker.daemon.context');
    if (disposed) return;
    refreshBtn.disabled = false;
    if ('breakdown' in res && res.breakdown) {
      renderBreakdown(res.breakdown);
    } else {
      categoriesList.replaceChildren(h('p.note.warn', {}, res.error ?? 'Could not load detailed context breakdown.'));
    }
  };

  refreshBtn.addEventListener('click', () => void loadBreakdown());

  compactBtn.addEventListener('click', async () => {
    if (compacting || readOnly) return;
    compacting = true;
    compactBtn.disabled = true;
    instructionsInput.disabled = true;
    compactBtn.replaceChildren(h('span.spinner', { 'aria-hidden': 'true' }), h('span', {}, 'Compacting…'));
    showBanner('Compacting session context…', 'info');

    const customInstructions = instructionsInput.value.trim() || undefined;
    const res = await net.requestDaemon({ t: 'worker.daemon.compact', workerId, ...(customInstructions ? { customInstructions } : {}) }, 'worker.daemon.compacted', 90_000);
    if (disposed) return;
    compacting = false;
    compactBtn.disabled = false;
    instructionsInput.disabled = false;
    compactBtn.replaceChildren(icon('layers', 13), h('span', {}, 'Compact Session'));

    if ('ok' in res && res.ok) {
      const removed = res.removedCount !== undefined ? ` — removed ${res.removedCount} message${res.removedCount === 1 ? '' : 's'}` : '';
      const msg = `Compacted${removed}`;
      showBanner(msg, 'good');
      toast(msg, 'info');
      instructionsInput.value = '';
      void loadBreakdown();
    } else {
      const err = res.error ?? 'Compaction failed.';
      showBanner(err, 'bad');
      toast(err, 'warn');
    }
  });

  if (opts.usage) renderUsageHeader(opts.usage);
  void loadBreakdown();
}
