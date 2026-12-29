# Projects in the web Companion

On Android, use the existing team and worker conversations to manage and message the lead and specialists. Creation, project navigation and generated workspaces belong to the web Companion.

Open **Projects** before the floor tabs. Choose a floor and describe the outcome. Pick the model and effort for a new lead just as you would in **Hire a worker**, or use the office defaults. Promoting a local independent Droid keeps its model, effort, thread, team and checkout. On the web, ⌘N starts a project while Projects is selected and hires a worker on a floor. ⌘K switches floors.

The lead writes the workspace for this goal and can replace it as the work changes. Use the Composer to steer the lead without leaving the page. Select a lead or specialist in the sidebar to open their Thread inside Projects, even when they work on another floor. Select the project name above the Thread or in the sidebar to return to the same scroll position and drafts. Open project options to edit assignments or the brief, read history, review work or change project status. Direction sent through the owner prompt flow goes into project history and invalidates affected results. A terminal keystroke is not a project edit.

## Work and review

Office MCP must be enabled. The lead uses `project_read`, `project_delegate`, `project_assign`, `project_publish` and `project_update`. Specialists use `project_report` with the goal and assignment revisions they worked against. Blocking questions use `team_report` with `question: true`. Team wake settings still apply. The lead picks each specialist's model and effort from `team_models`, within the owner's allowed subagent models, and can change it later with `worker_model`. A hire without a model uses the default subagent model. Hires use normal desk capacity, worktree setup and team limits.

The lead submits integrated evidence for review. Every current assignment needs evidence of completion or explicit deferral. Open **Review** to read the lead’s evidence, expand specialist reports and check which paused assignments are excluded. Choose **Request changes** or **Accept work**. New directions, confirmed decisions, saved changes and new publications reopen active work. Acceptance records the owner's review only. It never merges or deploys.

Pause stops project instructions and requests cancellation of active turns. It cannot undo a command already running outside Droid. Archive removes the project from the active library without deleting workers or worktrees. Restore does not resume work. Reopening accepted work or resuming a paused project brings the lead back to the saved evidence. Replace an unavailable lead from project options.

## Data and recovery

The office stores projects in its own `.droid-office/projects.json`, separate from floor and team logs. Each change replaces the file atomically. Clients post the revision they saw to `/api/projects/:id`; a conflict returns 409. Reopen the latest version before retrying. If the file cannot be read, the office refuses project writes rather than replacing it. Stop the office and recover the file from a known good backup before restarting.

Back up `.droid-office/project-canvases/` with `projects.json`. The folder holds distinct layouts and large saved history entries. Companion fetches the selected page when you open it and older pages only for recovery. Restoring a layout creates another revision without rolling back decisions, assignments or saved fields. History retains earlier saved values. Expand a long entry to load its full text. Unsent drafts are local to the device. Use the same field keys across layouts to retain edits. When a page fails, project options and the Composer remain outside it; restore an earlier revision or ask the lead to publish a repair.

## Canvas boundary

The web Companion loads a sandboxed frame. Generated scripts run in a worker. The frame filters markup, blocks network access and forwards keyed interactions. The host supplies only the current project's workspace data. It validates the project, revision, state and allowed operation. A gesture may save a field or request a decision; only the owner's confirmation records a decision. The frame cannot choose a project, publish code, hire workers or send worker prompts. The host does not verify the factual accuracy or functionality of generated examples.
