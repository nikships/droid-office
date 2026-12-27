import { clip, plural, str, threadList } from './format.js';
import { mcpParts } from './tool-entry.js';
import type { ThreadToolIcon } from './types.js';

export const hiredWorker = (output: string) => /Hired ([^\n(]+?)\s+\(([a-z0-9-]+)\)/.exec(output);

/** Only the Office provider owns these names. Keep free-form prompts and messages inside the disclosure. */
export function officeCall(name: string | undefined, args: Record<string, unknown>, output?: string) {
  const mcp = mcpParts(name);
  if (mcp?.server !== 'droid-office') return;
  const workers = Array.isArray(args.workers) ? args.workers.map(str).filter(Boolean) : [];
  const who = str(args.worker) || str(args.workerId) || str(args.name) || (args.all ? 'all workers' : threadList(workers));
  const worker = who || 'a worker';
  const their = (what: string) => `${who ? `${who}’s` : 'worker'} ${what}`;
  const floor = str(args.floor);
  const card = str(args.title) || str(args.card);
  const unconfirmed =
    output !== undefined &&
    (mcp.tool.startsWith('office_worker_') || mcp.tool === 'office_send_home') &&
    /^(?:office_worker_\w+|Dismissal requested for .+): (?:started; no outcome yet|sent\. The office neither refused nor confirmed it)/.test(output);
  const line = (icon: ThreadToolIcon, label: string, verb: string, past: string, subject: string) => ({
    officeTool: mcp.tool,
    icon,
    label,
    verb: output === undefined ? verb : unconfirmed ? `Requested: ${verb.toLowerCase()}` : past,
    subject: clip(subject.replace(/\s+/g, ' '), 100),
    failedLabel: 'Failed',
  });
  const tool = mcp.tool === 'team' && ['status', 'message', 'dismiss'].includes(str(args.action)) ? `team_${args.action}` : mcp.tool;
  switch (tool) {
    case 'team':
      return line('users', 'team action', 'Run', 'Ran', 'a team action');
    case 'office_look':
      return line('eye', 'status', 'Check', 'Checked', their('status'));
    case 'office_whoami':
      return line('user', 'identity', 'Check', 'Checked', 'my identity');
    case 'office_floors':
      return line('building', 'floors', 'List', 'Listed', 'open floors');
    case 'office_inbox':
      return line('mail', 'inbox', 'Read', 'Read', 'office inbox');
    case 'office_status':
      return line('clock', 'status update', 'Set', 'Set', 'my status');
    case 'office_roster':
      return line('users', 'roster', 'List', 'Listed', `${floor || 'office'} workers`);
    case 'office_send_home':
      return line('user', 'send home', 'Send home', 'Sent home', worker);
    case 'office_worker_spawn':
      return line('user', 'new worker', 'Start', 'Started', floor ? `a worker on ${floor}` : 'a worker');
    case 'office_worker_prompt':
      return line('mail', 'prompt', 'Prompt', 'Prompted', worker);
    case 'office_worker_answer':
      return line('chat', 'menu answer', 'Answer', 'Answered', their('menu'));
    case 'office_worker_interrupt':
      return line('stop', 'interrupt', 'Interrupt', 'Interrupted', their('turn'));
    case 'office_worker_thread':
      return line('report', 'thread', 'Read', 'Read', their('thread'));
    case 'team_hire': {
      const title = str((args.task as Record<string, unknown> | undefined)?.title) || str(args.title);
      const hire = hiredWorker(output ?? '')?.[1]?.trim() || 'a worker';
      return line('users', 'hire', 'Hire', 'Hired', title ? `${hire} for “${title}”` : hire);
    }
    case 'team_watch':
      return args.watch === false ? line('eye', 'watch', 'Stop watching', 'Stopped watching', worker) : line('eye', 'watch', 'Watch', 'Started watching', worker);
    case 'team_status':
      return line('users', 'team status', 'Check', 'Checked', 'team status');
    case 'team_message':
      return line('mail', 'message', 'Message', 'Messaged', worker);
    case 'team_board':
      return line('board', 'board', 'Read', 'Read', 'team board');
    case 'team_note':
      return line('report', 'note', 'Post', 'Posted', 'a team note');
    case 'lead_notify':
      return line('mail', 'lead update', 'Notify', 'Notified', 'my lead');
    case 'team_dismiss':
      return line('user', 'dismissal', 'Dismiss', 'Dismissed', worker);
    case 'team_merge':
      return line('branch', 'merge', 'Merge', 'Merged', their('branch') + (str(args.target) ? ` into ${str(args.target)}` : ''));
    case 'team_pr':
      return line('branch', 'pull request', 'Open', 'Opened', their('pull request'));
    case 'team_wait':
      return line('clock', 'wait', 'Wait for', 'Waited for', who || 'the team');
    case 'team_report':
      return line('report', 'report to lead', 'Report', 'Reported', 'to my lead');
    case 'team_report_get':
      return line('report', 'report', 'Read', 'Read', their('report'));
    case 'worker_diff':
      return line('branch', 'diff', 'Inspect', 'Inspected', their('changes'));
    case 'worker_log':
      return line('eye', 'log', 'Read', 'Read', their('terminal'));
    case 'worker_model':
      return line('gear', 'model change', 'Switch', 'Switched', their('model'));
    case 'models_list':
      return line('gear', 'model list', 'List', 'Listed', 'all models');
    case 'team_models':
      return line('gear', 'team models', 'List', 'Listed', 'eligible models');
    case 'questions_list':
      return line('chat', 'questions', 'Check', 'Checked', 'open questions');
    case 'question_answer':
      return line('chat', 'answer', 'Answer', 'Answered', who ? their('question') : 'a question');
    case 'visit_roster':
      return line('users', 'visit roster', 'List', 'Listed', 'nearby workers');
    case 'visit_look':
      return line('eye', 'visit snapshot', 'View', 'Viewed', their('terminal'));
    case 'visit_message':
      if (output !== undefined && !/^v-[\da-f]+: delivered to /.test(output)) {
        return /^v-[\da-f]+: queued for /.test(output) ? line('chat', 'visit message', 'Queue', 'Queued', `a message for ${worker}`) : line('chat', 'visit message', 'Message', 'Tried to message', worker);
      }
      if (args.kind === 'ask') return line('chat', 'visit question', 'Ask', 'Asked', worker);
      if (args.kind === 'handoff') return line('chat', 'handoff', 'Offer', 'Offered', `a handoff to ${worker}`);
      return line('chat', 'visit message', 'Message', 'Messaged', worker);
    case 'visit_reply':
      return line('mail', 'visit reply', 'Reply to', 'Replied to', `visit ${str(args.visit)}`.trim());
    case 'whiteboard_read':
      return line('board', 'Whiteboard', 'Read', 'Read', args.feedbackOnly ? 'Whiteboard feedback' : card ? `card ${card}` : 'Whiteboard');
    case 'whiteboard_card': {
      if (!args.action) return line('board', 'Whiteboard', 'Use', 'Used', 'the Whiteboard');
      const subject = card ? `card “${card}”` : 'the Whiteboard';
      switch (args.action) {
        case 'init':
        case 'create':
          return line('board', 'new card', 'Create', 'Created', card ? subject : 'a card');
        case 'show':
          return line('board', 'board view', 'Show', 'Showed', subject);
        case 'present':
          return line('board', 'presentation', 'Present', 'Presented', subject);
        case 'preview':
          return line('board', 'preview', 'Preview', 'Previewed', subject);
        case 'checkout':
          return line('board', 'checkout', 'Check out', 'Checked out', subject);
        case 'remove':
          return line('board', 'card removal', 'Remove', 'Removed', subject);
        default:
          return line('board', 'card update', 'Update', 'Updated', subject);
      }
    }
    case 'whiteboard_state': {
      const subject = `card ${str(args.path) || 'state'}`;
      if (args.op === 'del') return line('gear', 'card state', 'Delete', 'Deleted', subject);
      if (args.op === 'merge') return line('gear', 'card state', 'Merge', 'Merged', subject);
      return line('gear', 'card state', 'Set', 'Set', subject);
    }
    case 'whiteboard_marks': {
      if (!args.op) return line('chat', 'Whiteboard feedback', 'Manage', 'Managed', 'Whiteboard feedback');
      const mark = args.kind === 'sticky' ? 'sticky note' : args.kind === 'picture' ? 'picture' : 'comment';
      const verb = str(args.op);
      if (verb === 'reply') return line('chat', mark, 'Reply to', 'Replied to', `a ${mark}`);
      if (['edit', 'resolve', 'reopen', 'move', 'file', 'reattach', 'remove'].includes(verb)) {
        const action = verb[0].toUpperCase() + verb.slice(1);
        return line('chat', mark, action, action + (verb.endsWith('e') ? 'd' : 'ed'), `a ${mark}`);
      }
      return line('chat', mark, 'Add', 'Added', `a ${mark}`);
    }
    case 'whiteboard_apply':
      return line('board', 'board edits', 'Apply', 'Applied', Array.isArray(args.ops) && args.ops.length !== 1 ? plural(args.ops.length, 'board edit') : 'a board edit');
  }
}
