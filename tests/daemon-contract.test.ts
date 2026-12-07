import assert from 'node:assert/strict';
import test from 'node:test';
import { isOfficeMcpServerName, OFFICE_MCP_SESSION_NAME, OFFICE_MCP_USER_NAME } from '../src/shared/daemon.js';
import type { FactoryMessage } from '../src/shared/factory-sessions.js';
import { GUEST_INBOUND, GUEST_OUTBOUND, guestAdmit, guestOutbound, type GuestScopeGrant, type GuestWorld } from '../src/shared/guest-policy.js';
import { syntheticScreen } from '../src/shared/synthetic-screen.js';
import { liveStatus } from '../src/shared/thread-live.js';
import { isOfficeMcpTool, mcpServerLabel, presentThread } from '../src/shared/thread-presentation.js';
import type { ThreadEntry } from '../src/shared/worker-thread.js';

test('office MCP server recognition covers both PTY and daemon-session names', () => {
  assert.equal(isOfficeMcpServerName(OFFICE_MCP_USER_NAME), true);
  assert.equal(isOfficeMcpServerName(OFFICE_MCP_SESSION_NAME), true);
  assert.equal(isOfficeMcpServerName('droid_office'), true);
  assert.equal(isOfficeMcpServerName('droid_office_session'), true);
  assert.equal(isOfficeMcpServerName('DROID-OFFICE-SESSION'), true);
  assert.equal(isOfficeMcpServerName('linear'), false);

  assert.equal(isOfficeMcpTool('mcp__droid-office-session__team_hire'), true);
  assert.equal(isOfficeMcpTool('droid-office-session___whiteboard_card'), true);
  assert.equal(isOfficeMcpTool('droid-office___visit_message'), true);
  assert.equal(isOfficeMcpTool('mcp__linear__create_issue'), false);

  assert.equal(mcpServerLabel('droid-office-session'), 'Droid Office');
  assert.equal(mcpServerLabel('droid-office'), 'Droid Office');
  assert.equal(mcpServerLabel('linear'), 'Linear');
});

test('presentThread enriches Droid Office (droid-office-session) and generic MCP tool actions', () => {
  const entries: ThreadEntry[] = [
    {
      id: 'tool:1',
      seq: 1,
      role: 'assistant',
      kind: 'tool',
      name: 'mcp__droid-office-session__team_hire',
      input: JSON.stringify({ title: 'Build API', model: 'gemini-4-neon', task: { title: 'Build API', branch: 'feat/api' } }),
      output: 'Hired Nova (abc12345), starting.\nWorktree: /tmp/wt on feat/api.',
    },
    {
      id: 'tool:2',
      seq: 2,
      role: 'assistant',
      kind: 'tool',
      name: 'droid-office-session___whiteboard_card',
      input: JSON.stringify({ title: 'Architecture Map', card: 'card-1' }),
      output: '{"ok":true}',
    },
    {
      id: 'tool:3',
      seq: 3,
      role: 'assistant',
      kind: 'tool',
      name: 'mcp__droid-office-session__visit_message',
      input: JSON.stringify({ worker: 'Nova', text: 'Heads up on contract', urgent: true }),
      output: '{"delivered":true}',
    },
    {
      id: 'tool:4',
      seq: 4,
      role: 'assistant',
      kind: 'tool',
      name: 'mcp__linear__create_issue',
      input: JSON.stringify({ title: 'Ship native daemon threads' }),
      output: '{"id":"ENG-42"}',
    },
  ];

  const rows = presentThread(entries, false);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].kind, 'activity');
  if (rows[0].kind !== 'activity') return;

  const actions = rows[0].blocks.flatMap((b) => (b.kind === 'tools' ? b.actions : []));
  assert.equal(actions.length, 4);

  const hire = actions[0];
  assert.equal(hire.card, 'delegate');
  assert.equal(hire.mcp?.serverLabel, 'Droid Office');
  assert.equal(hire.mcp?.office?.group, 'team');
  assert.equal(hire.mcp?.office?.workerName, 'Nova');
  assert.equal(hire.mcp?.office?.branch, 'feat/api');

  const wb = actions[1];
  assert.equal(wb.card, 'office');
  assert.equal(wb.icon, 'whiteboard');
  assert.equal(wb.mcp?.office?.group, 'whiteboard');
  assert.equal(wb.mcp?.office?.cardTitle, 'Architecture Map');

  const visit = actions[2];
  assert.equal(visit.card, 'office');
  assert.equal(visit.icon, 'visit');
  assert.equal(visit.mcp?.office?.group, 'visit');
  assert.equal(visit.mcp?.office?.urgent, true);

  const linear = actions[3];
  assert.equal(linear.icon, 'mcp');
  assert.equal(linear.mcp?.serverLabel, 'Linear');
  assert.equal(linear.mcp?.toolLabel, 'Create Issue');
  assert.equal(linear.mcp?.primaryArg, 'Ship native daemon threads');
});

test('syntheticScreen renders header badge, worktree setup, live tools, and streaming text', () => {
  const setupFrame = syntheticScreen([], {
    model: 'Gemini 4 Neon',
    interactionMode: 'spec',
    setup: { running: true, lines: ['npm ci', 'added 412 packages'] },
  });
  assert.ok(setupFrame);
  const setupText = Object.values(setupFrame.lines)
    .map((runs) => runs.map((r) => r[0]).join(''))
    .join('\n');
  assert.match(setupText, /Gemini 4 Neon/);
  assert.match(setupText, /SPEC MODE/);
  assert.match(setupText, /Setting up worktree/);
  assert.match(setupText, /added 412 packages/);

  const messages: FactoryMessage[] = [{ role: 'user', blocks: [{ type: 'text', text: 'Run checks' }] }];
  const liveFrame = syntheticScreen(messages, {
    liveTools: [{ name: 'Execute', detail: 'npm test', output: 'pass 42\nfail 0', phase: 'running' }],
    stream: { kind: 'text', text: 'All 42 tests passed.' },
  });
  assert.ok(liveFrame);
  const liveText = Object.values(liveFrame.lines)
    .map((runs) => runs.map((r) => r[0]).join(''))
    .join('\n');
  assert.match(liveText, /Run checks/);
  assert.match(liveText, /Execute npm test/);
  assert.match(liveText, /All 42 tests passed\./);
});

test('guest policy enforces owner-only boundaries on handoff, MCP, and skills RPCs', () => {
  assert.equal(GUEST_INBOUND['worker.handoff'].access, 'never');
  assert.equal(GUEST_INBOUND['worker.daemon.mcp_list'].access, 'never');
  assert.equal(GUEST_INBOUND['worker.daemon.mcp_auth'].access, 'never');
  assert.equal(GUEST_INBOUND['worker.daemon.skills_list'].access, 'never');
  assert.equal(GUEST_OUTBOUND['worker.daemon.mcp_list'].pass, 'drop');
  assert.equal(GUEST_OUTBOUND['worker.daemon.mcp_auth'].pass, 'drop');
  assert.equal(GUEST_OUTBOUND['worker.daemon.skills_list'].pass, 'drop');

  const world: GuestWorld = {
    floorOf: (id) => (id === 'w1' ? 'f1' : undefined),
    isOpen: (f) => f === 'f1',
    reposOf: () => undefined,
    kindOf: () => 'agent',
    visitOf: () => undefined,
  };
  const editGrant: GuestScopeGrant = { preset: 'edit-floor', floorId: 'f1' };
  const viewGrant: GuestScopeGrant = { preset: 'view-floor', floorId: 'f1' };

  assert.equal(guestAdmit(editGrant, { t: 'worker.handoff', workerId: 'w1', to: 'pty' }, 'f1', world), undefined);
  assert.equal(guestAdmit(viewGrant, { t: 'worker.daemon.settings', workerId: 'w1', interactionMode: 'spec' }, 'f1', world), undefined);
  assert.ok(guestAdmit(editGrant, { t: 'worker.daemon.settings', workerId: 'w1', interactionMode: 'spec' }, 'f1', world));
  assert.ok(guestAdmit(viewGrant, { t: 'worker.daemon.context', workerId: 'w1' }, 'f1', world));
  assert.equal(guestOutbound(viewGrant, { t: 'worker.daemon.rewind_info', workerId: 'w1', messageId: 'm1' }, { via: 'direct', here: 'f1' }, world), undefined);
  assert.ok(guestOutbound(editGrant, { t: 'worker.daemon.rewind_info', workerId: 'w1', messageId: 'm1' }, { via: 'direct', here: 'f1' }, world));
  assert.equal(liveStatus('authenticating', false), 'pondering');
});
