export type Shot = { title: string; label: string; src: string; width: number; height: number };
export const GITHUB_URL = 'https://github.com/nikships/droid-office';
export const RELEASES_URL = 'https://github.com/nikships/droid-office/releases/latest';
export const IOS_URL = 'https://github.com/nikships/droid-office/blob/main/ios/README.md';
export const UPSTREAM_URL = 'https://github.com/AgentSystemLabs/agent-office';
export const DROID_CLI_URL = 'https://docs.factory.ai/cli/getting-started/quickstart';
export const images = {
  workspace: { src: '/images/companion-workspace.jpg', width: 2000, height: 1255 },
  theme: { src: '/images/companion-theme.jpg', width: 2000, height: 1255 },
  layouts: { src: '/images/companion-layouts.webp', width: 1440, height: 864 },
  themes: { src: '/images/companion-themes.webp', width: 880, height: 960 },
  phoneWorkers: '/images/phone-workers.jpg',
  phoneThread: '/images/phone-thread.jpg',
  phoneHire: '/images/phone-hire.jpg',
  phoneNotification: '/images/phone-notification.jpg',
};
export const navLinks = [
  ['#workspace', 'Workspace'],
  ['#tour', 'Tour'],
  ['#agents', 'Agents'],
  ['#workers', 'Workers'],
  ['#why', 'Why'],
  ['#pocket', 'Mobile'],
  ['#install', 'Install'],
] as const;
export const pillars = [
  { id: 'panes', title: 'Everything side by side', body: 'Keep up to eight panes open at once. Each local Droid worker has a readable Thread and a live TTY, so you pick the view that fits the work.' },
  { id: 'floors', title: 'A floor for every project', body: 'Each of your git projects is a floor with its own workers, issues, pull requests and pipelines. Jump between floors from the keyboard with ⌘ K.' },
  { id: 'glance', title: 'The whole team in view', body: 'Mission Control and its teams stay in the sidebar, and the Crew deck lists every task across floors. The Orchestrator can plan and delegate work between them.' },
  { id: 'boards', title: 'Issues, PRs and CI at hand', body: 'Open the issue, pull request, Pipelines and CI boards from the workspace with ⌘ B, take a card and hand it to a worker.' },
  { id: 'whiteboard', title: 'A Whiteboard you share', body: 'Workers put live HTML pages, screenshots and forms on the floor’s Whiteboard. Mark them up with comments and stickies, and the next read picks up your changes.' },
  { id: 'worktrees', title: 'Parallel work, no collisions', body: 'A worker can take its own git worktree and branch, so parallel workers never share a checkout, or work across several repositories at once.' },
] as const;
export const lookThings = [
  ['Artwork themes', 'eight to pick from, Carbon’s Copy to Sakura Mist'],
  ['Your own wallpaper', 'behind the glass, with the blur adjustable'],
  ['Pane layouts', 'one pane up to a grid of eight'],
  ['Terminal text', 'bigger or smaller with A+ and A−'],
  ['Keyboard first', '⌘ N hires, ⌘ 1–8 sets the layout'],
  ['Menu bar', 'close the window, workers keep running'],
] as const;
export const tourShots = [
  {
    id: 'panes',
    index: '01',
    title: 'Threads and terminals, side by side',
    summary: 'Two workers open at once, each as its live TTY or its Thread. The sidebar keeps the floors, Mission Control and every worker on the floor in view.',
    shot: { title: 'Two worker terminals side by side in the Mac companion', label: 'Mac companion', ...images.workspace },
    alt: 'The Mac companion with two worker terminals side by side, project floors across the top and Mission Control and workers in the sidebar',
  },
  {
    id: 'layouts',
    index: '02',
    title: 'From one pane to a grid of eight',
    summary: 'The layout menu offers one pane, side by side, one plus two, a grid of four and up to a grid of eight. Auto picks for you, and the terminal text size is right there too.',
    shot: { title: 'The layout menu on a floor with no workers yet', label: 'Layout menu', ...images.layouts },
    alt: 'The companion’s Layout menu listing Auto, One pane, Side by side, One plus two, Grid of four, One plus four, Grid of six and Grid of eight, with a terminal text size control, over an empty project floor',
  },
  {
    id: 'themes',
    index: '03',
    title: 'Make the workspace yours',
    summary: 'Choose an artwork theme or your own wallpaper and adjust the glass and background. This is the Orbital Foundry theme on a floor that is waiting for its first worker.',
    shot: { title: 'The Orbital Foundry artwork theme on an empty floor', label: 'Artwork theme', ...images.theme },
    alt: 'The Mac companion with the Orbital Foundry artwork theme on an empty project floor, offering to hire a Droid',
  },
] as const;
export const runsOn = [
  {
    id: 'local',
    name: 'This Mac',
    where: 'Desk · live terminal',
    tool: 'Droid CLI',
    body: 'A Droid session in a real terminal, in the floor’s checkout or a git worktree of its own.',
    does: ['Thread or live terminal', 'Its own branch and worktree', 'View existing pull requests'],
  },
  {
    id: 'cloud',
    name: 'Factory computer',
    where: 'Desk · Runs on',
    tool: 'Factory cloud',
    body: 'Pick Runs on when you hire. Its first message names the floor’s repository, the folder it starts in and its default branch.',
    does: ['A fresh computer from an Environment', 'Or one of your own computers', 'Its Thread, with Stop, on web and Android'],
  },
  {
    id: 'tailnet',
    name: 'Bot on your tailnet',
    where: 'Mission Control · external',
    tool: 'Tailscale MCP',
    body: 'An outside bot, such as an OpenClaw agent, joins Mission Control with a key of its own. Only your Tailscale devices can reach it.',
    does: ['Add bot in Settings → Phone & web', 'Hires, visits, uses the Whiteboard', 'Reports its own status'],
  },
] as const;
export const hookSignals = [
  ['Status', 'working, needs input or done'],
  ['Questions', 'the whole question, on web and Android'],
  ['Todo progress', 'its TodoWrite list as a bar and 3/5'],
  ['Notices', 'office news between tool calls'],
  ['Refreshes', 'Changes, branch, boards and CI'],
] as const;
export const todoDemo = { worker: 'Pixel', desk: 'desk 07', title: 'Refresh the marketing site', done: 3, total: 5, now: 'Screenshot the changed sections' };
export const officeTools = [
  ['team_hire', 'hire a subagent to a desk'],
  ['team', 'check on, message or dismiss them'],
  ['team_report', 'a subagent reports to its lead'],
  ['visit_message', 'tell, ask or hand over to a peer'],
  ['whiteboard_card', 'put a page on the Whiteboard'],
  ['whiteboard_read', 'read the board and your marks'],
  ['office_inbox', 'a tailnet bot’s messages'],
] as const;
export const whyPoints = [
  { id: 'droid', title: 'Droid is the star', body: 'Every worker is a Droid session on any model you’ve configured, custom models included, at the reasoning effort you choose. Each desk remembers its pick across restarts.' },
  { id: 'gitlab', title: 'GitLab is first class', body: 'A floor can be a GitLab project on gitlab.com or your own host. Merge requests fill the PR board and workers open them with glab.' },
  { id: 'jira', title: 'Jira alongside', body: 'Connect Jira Cloud once with a read-only token and give a floor an epic. Its tickets appear as a tab on the board. The office never writes to Jira.' },
  { id: 'factory', title: 'Built like a Factory', body: 'A dark, industrial look in Factory orange, with artwork themes and your own wallpaper when you want more. The Mac app keeps itself up to date.' },
  {
    id: 'companion',
    title: 'Mac, browser and phone',
    body: 'The same pane-based workspace opens in the Mac app and in a browser, locally or on a paired device over Tailscale. The Android and iOS apps show the same workers.',
  },
  { id: 'plans', title: 'Runs on the plan you have', body: 'The welcome installs Droid and signs it in to Factory. It can also connect the Claude or ChatGPT plan you already pay for, through DroidProxy.' },
] as const;
export const stats = [
  ['8', 'panes in one workspace'],
  ['16', 'desks per floor'],
  ['8', 'subagents per team lead'],
  ['3,000', 'lines of scrollback per worker'],
] as const;
export const macSteps = [
  'Download Droid-Office-<version>-arm64.dmg from the latest release.',
  'Open it and drag Droid Office into Applications.',
  'Launch it. The welcome installs and signs in Droid if you need it, then your workspace opens and keeps itself up to date.',
];
export const requirements = [
  ['macOS 14+', 'Any Apple M-series chip (M1 or later)'],
  ['git', 'on your PATH'],
  ['droid', 'installed by the welcome if missing'],
  ['gh / glab', 'for the GitHub or GitLab boards'],
] as const;
export const devCommands = 'git clone https://github.com/nikships/droid-office.git\ncd droid-office\nnpm ci\nnpm run dev';
export const pocketSteps = [
  ['Install the APK', 'Grab Droid-Office-<version>.apk from the latest release.'],
  ['Scan to pair', 'In Droid Office, open Settings → Phone & web and scan the code.'],
  ['Answer from anywhere', 'On your Wi-Fi or over Tailscale. Answer questions in Asks, or reply to a worker right from the notification.'],
] as const;
