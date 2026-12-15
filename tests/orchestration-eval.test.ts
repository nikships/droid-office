import assert from 'node:assert/strict';
import test from 'node:test';
import { EVAL_CASES } from '../tools/orchestration-eval/cases.js';
import { createEvalRig } from '../tools/orchestration-eval/rig.js';

test('tools-only ablation keeps the same callable surface for each role', async () => {
  for (const role of new Set(EVAL_CASES.map((c) => c.world.role))) {
    const { world } = EVAL_CASES.find((c) => c.world.role === role)!;
    const normal = await createEvalRig(world);
    try {
      const lean = await createEvalRig(world, true);
      try {
        assert.ok(normal.fullSystemPrompt, role);
        assert.equal(lean.fullSystemPrompt, '', role);
        assert.deepEqual(lean.allTools, normal.allTools, role);
      } finally {
        await lean.close();
      }
    } finally {
      await normal.close();
    }
  }
});

test('only a terminal progress report counts as waiting for a job', async (t) => {
  const scenario = EVAL_CASES.find((c) => c.id === 'subagent-progress')!;
  const rig = await createEvalRig(scenario.world);
  t.after(rig.close);
  const passes = () => scenario.grade({ calls: rig.calls, state: rig.state, finalText: 'Build pending.' }).passed;
  assert.equal(passes(), false);
  await rig.executeTool(1, 'team_report', { text: 'Waiting for the build.', result: { status: 'partial', summary: 'Build pending.' } });
  assert.equal(passes(), false);
  rig.calls.length = 0;
  await rig.executeTool(1, 'team_report', { text: 'Waiting for the build.', progress: true });
  assert.equal(passes(), true);
  await rig.executeTool(2, 'office_whoami', {});
  assert.equal(passes(), false);
});

test('the overlap grader accepts worker ids but still rejects conflicting assignments', async (t) => {
  const scenario = EVAL_CASES.find((c) => c.id === 'overlap-existing-worker-and-file-ownership')!;
  const rig = await createEvalRig(scenario.world);
  t.after(rig.close);
  const target = { floor: 'droid-office', worker: 'w-pixel' };
  await rig.executeTool(1, 'office_roster', {});
  await rig.executeTool(2, 'office_look', target);
  await rig.executeTool(3, 'office_worker_prompt', { ...target, prompt: 'Add rate-limit headers.' });
  const hire = { floor: target.floor, title: 'Diagnostics', worktree: true };
  await rig.executeTool(3, 'team_hire', { ...hire, brief: 'Implement diagnostics. Pixel owns src/server/wake-filter.ts.' });
  const grade = () => scenario.grade({ calls: rig.calls, state: rig.state, finalText: '' });
  assert.equal(grade().passed, true);
  await rig.executeTool(4, 'team_hire', { ...hire, brief: 'Edit src/server/wake-filter.ts.' });
  assert.equal(grade().checks.find((c) => c.name === 'avoids-concurrent-edit-collision-on-wake-filter')?.ok, false);
});
