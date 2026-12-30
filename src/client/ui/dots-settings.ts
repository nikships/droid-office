import type { DotBot, DotsState } from '../../shared/remote-mcp';
import type { SettingsCardTitle } from '../../shared/settings-nav';
import { store } from '../state';
import { withToken } from '../token';
import { copyButton } from './clipboard';
import { h, timeAgo, toast } from './dom';
import { apiJson, btn, type Disclosure, disclosure, errMsg, extLink } from './kit';
import type { RowParts } from './settings/helpers';

const DOT_COMPUTERS = 'https://learn.chatgpt.com/docs/dots/computers-and-apps#connect-your-computers';
const REFRESH_MS = 30_000;

const request = (init?: { method: 'POST' | 'PUT'; json: unknown }) => apiJson<DotsState>(withToken('/api/dots'), { credentials: 'same-origin', cache: 'no-store', ...init });
const lastCall = (bot: DotBot) => (bot.lastUsedAt ? `Last call ${timeAgo(bot.lastUsedAt)}` : 'Waiting for its first call');
const setup = () => JSON.stringify([store.subagents.officeMcp ?? true, store.missionControl?.bots.map((b) => [b.worker.id, b.worker.name, b.grokBot, b.lastUsedAt])]);

export function dotsSettings(open: (title: SettingsCardTitle, part?: string) => void): { connect: RowParts; list: RowParts; hideWhenEmpty(el: HTMLElement): void; refresh(): void; dispose(): void } {
  const problem = h('div.stack.tight', { role: 'status' });
  const name = h('input.input', { type: 'text', maxlength: 60, placeholder: 'Dot', 'aria-label': 'Name for this dot', autocomplete: 'off', spellcheck: 'false' });
  const create = h('button.btn.primary', { type: 'button', disabled: true }, 'Create prompt');
  const rows = h('div.stack.tight.dots-list');
  const drawn = new Map<string, { el: Disclosure; paint(bot: DotBot): void }>();
  let listEl: HTMLElement | undefined;
  let state: DotsState | undefined;
  let busy = false;
  let missed = false;
  let closed = false;
  let asked = 0;
  let seen = setup();

  function botRow(bot: DotBot) {
    const status = h('p.note', { role: 'status' });
    const row = disclosure(
      bot.name,
      h(
        'div.stack',
        {},
        status,
        h(
          'div.row.wrap',
          {},
          copyButton('Copy prompt', () => bot.prompt, 'primary'),
          h('small.setting-meta', {}, 'Paste it into your dot’s chat in ChatGPT.'),
        ),
        h('pre.rmcp-config', { tabindex: 0, 'aria-label': `Setup prompt for ${bot.name}` }, bot.prompt),
        h(
          'div.row.wrap',
          {},
          btn('Change key or remove…', () => open('Tailscale MCP', `details[data-bot="${bot.id}"]`), 'sm'),
        ),
      ),
    );
    row.dataset.bot = bot.id;
    const paint = (next: DotBot) => {
      row.meta.textContent = lastCall(next);
      status.className = `note ${next.lastUsedAt ? 'good' : 'info'}`;
      status.textContent = next.lastUsedAt ? `${lastCall(next)}. The office can’t tell whether a schedule is saved in ChatGPT.` : 'No call yet. After you paste the prompt, this changes when your dot reaches the office.';
    };
    return { el: row, paint };
  }

  function paint() {
    if (!state) return;
    const { on, locked, officeMcp, listening, bots } = state;
    const usable = on && !locked;
    name.disabled = create.disabled = busy || !usable;
    problem.replaceChildren(
      ...(locked
        ? [h('p.note.warn', {}, locked)]
        : !on
          ? [
              h('p.note.warn', {}, 'Bots can’t reach this office: Tailscale MCP is off. Turning it on also offers it to your own Tailscale devices, never the internet.'),
              h(
                'div.row',
                {},
                btn('Turn on', () => void act({ method: 'PUT', json: { on: true } }), 'sm'),
              ),
            ]
          : !officeMcp
            ? [
                h('p.note.warn', {}, 'Every bot is refused while Office MCP is off.'),
                h(
                  'div.row',
                  {},
                  btn('Open Office MCP', () => open('Office MCP'), 'sm'),
                ),
              ]
            : !listening
              ? [h('p.note.warn', {}, 'The office’s local connection isn’t running. Restart Droid Office if this stays.')]
              : []),
    );
    for (const [id, row] of drawn) {
      if (bots.some((b) => b.id === id)) continue;
      row.el.remove();
      drawn.delete(id);
    }
    for (const bot of bots) {
      let row = drawn.get(bot.id);
      if (!row) {
        drawn.set(bot.id, (row = botRow(bot)));
        rows.append(row.el);
      }
      row.paint(bot);
    }
    listEl?.classList.toggle('hidden', !bots.length);
  }

  function fail(err: unknown) {
    problem.replaceChildren(
      h('p.note.bad', { role: 'alert' }, errMsg(err, 'Could not reach the office.')),
      h(
        'div.row',
        {},
        btn('Try again', () => void load(), 'sm'),
      ),
    );
  }

  async function load() {
    const mine = ++asked;
    try {
      const next = await request();
      if (closed || mine !== asked) return;
      state = next;
      paint();
    } catch (err) {
      if (!closed && mine === asked) fail(err);
    }
  }

  async function act(init: { method: 'POST' | 'PUT'; json: unknown }): Promise<boolean> {
    if (busy) return false;
    busy = true;
    asked++;
    paint();
    try {
      state = await request(init);
      return true;
    } catch (err) {
      toast(errMsg(err, 'Could not reach the office.'), 'error');
      return false;
    } finally {
      busy = false;
      if (!closed) {
        paint();
        if (missed) void load();
        missed = false;
      }
    }
  }

  async function submit() {
    const wanted = name.value.trim();
    if (!wanted) return name.focus();
    if (!(await act({ method: 'POST', json: { name: wanted } })) || closed) return;
    name.value = '';
    const added = state?.bots.find((b) => b.name === wanted);
    const row = added && drawn.get(added.id)?.el;
    if (!row) return;
    row.open = true;
    // Search and Quick settings show only matching cards.
    if (!row.getClientRects().length) open('Your dots', `details[data-bot="${added.id}"]`);
    row.scrollIntoView({ block: 'nearest' });
    row.querySelector<HTMLElement>('button')?.focus({ preventScroll: true });
  }

  create.addEventListener('click', () => void submit());
  name.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') void submit();
  });
  const changed = () => {
    const now = setup();
    if (now === seen) return;
    seen = now;
    if (busy) missed = true;
    else void load();
  };
  const offs = [store.on('missionControl', changed), store.on('subagents', changed)];
  const refresh = () => {
    if (!busy) void load();
  };
  const timer = setInterval(() => create.offsetParent && refresh(), REFRESH_MS);

  return {
    connect: {
      desc: h('small', {}, 'Let your dot hire workers here, follow them and bring you the results. It runs commands on this computer through the ChatGPT app, so there is no tunnel, plugin or key to copy.'),
      below: [
        problem,
        h(
          'ol.dots-steps',
          {},
          h('li', {}, h('b', {}, 'Let your dot use this computer.'), h('small', {}, 'In the ChatGPT app here, open your dot’s profile. Under Computers, select Allow for this computer. ', extLink(DOT_COMPUTERS, 'ChatGPT’s instructions'))),
          h('li', {}, h('b', {}, 'Name it in the office.'), h('small', {}, 'Your dot joins Mission Control under this name, with its own key. Already added it? Open it below.'), h('div.input-group', {}, name, create)),
          h('li', {}, h('b', {}, 'Paste the prompt into your ChatGPT dot.'), h('small', {}, 'It connects, checks that it reached the right office, then offers to check in on a schedule.')),
        ),
        h('p.note.info', {}, 'The office can’t wake a dot. News waits in its inbox until your dot checks in, which works only while this computer is awake and online with ChatGPT and Droid Office open.'),
      ],
    },
    list: { desc: h('small', {}, 'Every bot that polls this office. A dot needs its own name; don’t reuse one that another client runs as.'), below: [rows] },
    hideWhenEmpty(el) {
      listEl = el;
      el.classList.toggle('hidden', !state?.bots.length);
    },
    refresh,
    dispose() {
      closed = true;
      clearInterval(timer);
      for (const off of offs) off();
    },
  };
}
