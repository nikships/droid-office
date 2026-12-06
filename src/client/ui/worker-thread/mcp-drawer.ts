import type { DaemonMcpServerAddConfig, DaemonMcpServerInfo, DaemonMcpServerStatus, DaemonMcpServerType, DaemonMcpToolInfo, DaemonSkillInfo } from '../../../shared/daemon';
import { filterDaemonMcpServers, safeExternalUrl } from '../../daemon-rpc';
import type { Net } from '../../net';
import { h, openModal, toast } from '../dom';
import { icon } from '../icons';

export interface McpDrawerOptions {
  net: Net;
  workerId: string;
  workerName: string;
  readOnly?: boolean;
  initialTab?: 'mcp' | 'skills';
}

const STATUS_LABEL: Record<DaemonMcpServerStatus, string> = {
  connected: 'Connected',
  connecting: 'Connecting…',
  disconnected: 'Disconnected',
  failed: 'Failed',
  disabled: 'Disabled',
  needs_auth: 'Needs auth',
};

interface AuthFlowState {
  authUrl?: string;
  message?: string;
  submitting?: boolean;
  error?: string;
}

/** Opens the luminous MCP Manager & Skills modal drawer for a daemon-hosted worker. */
export function openMcpDrawer(opts: McpDrawerOptions): void {
  const { net, workerId, workerName, readOnly } = opts;
  let disposed = false;
  let activeTab: 'mcp' | 'skills' = opts.initialTab ?? 'mcp';
  let servers: DaemonMcpServerInfo[] = [];
  let skills: DaemonSkillInfo[] = [];
  let mcpLoaded = false;
  let skillsLoaded = false;
  let mcpError = '';
  let skillsError = '';

  const expandedServers = new Set<string>();
  const serverTools = new Map<string, { loading: boolean; tools: DaemonMcpToolInfo[]; error?: string }>();
  const authFlows = new Map<string, AuthFlowState>();
  const pendingToggles = new Set<string>();

  const mcpTabBtn = h('button.tab', { type: 'button', role: 'tab', 'aria-selected': String(activeTab === 'mcp') }, icon('plug', 13), h('span', {}, 'MCP Servers'));
  const skillsTabBtn = h('button.tab', { type: 'button', role: 'tab', 'aria-selected': String(activeTab === 'skills') }, icon('sparkles', 13), h('span', {}, 'Skills'));
  const refreshBtn = h('button.btn.ghost.sm', { type: 'button', title: 'Refresh' }, icon('refresh', 13), h('span', {}, 'Refresh'));

  const mcpPane = h('div.wt-mcp-pane.stack');
  const skillsPane = h('div.wt-skills-pane.stack', { hidden: activeTab !== 'skills' });
  const tabsBar = h('div.tabs.wt-mcp-tabs', { role: 'tablist', 'aria-label': 'Session tools' }, mcpTabBtn, skillsTabBtn);

  const closeBtn = h('button.btn.ghost', { type: 'button', onclick: () => modal.close() }, 'Close');
  const content = h(
    'div.modal.lg.wt-mcp-modal',
    { role: 'dialog', 'aria-label': `${workerName} MCP servers and skills` },
    h('header', {}, h('div.titles', {}, h('h2', {}, 'MCP & Skills'), h('p.sub', {}, workerName)), h('div.actions', {}, refreshBtn)),
    tabsBar,
    h('div.body.wt-mcp-body', {}, mcpPane, skillsPane),
    h('footer', {}, h('span.grow.wt-mcp-foot-hint', {}, 'Changes apply immediately to this daemon session'), closeBtn),
  );

  // ---- Add Server collapsible form (preserved across repaints) ---------------------------------
  const addNameInput = h('input.input', { type: 'text', placeholder: 'e.g. firecrawl', 'aria-label': 'Server name' });
  const addTypeSelect = h('select.select', { 'aria-label': 'Transport type' }, h('option', { value: 'http' }, 'HTTP'), h('option', { value: 'sse' }, 'SSE'), h('option', { value: 'stdio' }, 'STDIO'));
  const addUrlInput = h('input.input', { type: 'url', placeholder: 'https://mcp.example.com/sse', 'aria-label': 'Server URL' });
  const addHeadersInput = h('textarea.input', { rows: 2, placeholder: 'Authorization: Bearer … (one Header: Value per line)', 'aria-label': 'HTTP headers' });
  const addCmdInput = h('input.input', { type: 'text', placeholder: 'npx', 'aria-label': 'Command' });
  const addArgsInput = h('input.input', { type: 'text', placeholder: '-y @modelcontextprotocol/server-github', 'aria-label': 'Arguments' });
  const addEnvInput = h('textarea.input', { rows: 2, placeholder: 'API_KEY=value (one KEY=VALUE per line)', 'aria-label': 'Environment variables' });
  const addErrNote = h('p.note.bad.hidden', { role: 'alert' });
  const addSubmitBtn = h('button.btn.accent.sm', { type: 'submit' }, icon('plus', 13), h('span', {}, 'Add Server'));

  const httpFields = h('div.stack.tight', {}, h('div.field', {}, h('label', {}, 'URL'), addUrlInput), h('div.field', {}, h('label', {}, 'Headers (optional)'), addHeadersInput));
  const stdioFields = h(
    'div.stack.tight',
    { hidden: true },
    h('div.field', {}, h('label', {}, 'Command'), addCmdInput),
    h('div.field', {}, h('label', {}, 'Args (optional)'), addArgsInput),
    h('div.field', {}, h('label', {}, 'Environment (optional)'), addEnvInput),
  );

  const syncAddType = () => {
    const isStdio = addTypeSelect.value === 'stdio';
    httpFields.hidden = isStdio;
    stdioFields.hidden = !isStdio;
  };
  addTypeSelect.addEventListener('change', syncAddType);

  const addForm = h(
    'form.wt-mcp-add-form.stack.tight',
    {},
    h('div.wt-mcp-add-grid', {}, h('div.field', {}, h('label', {}, 'Server Name'), addNameInput), h('div.field', {}, h('label', {}, 'Transport'), addTypeSelect)),
    httpFields,
    stdioFields,
    addErrNote,
    h('div.row.between', {}, h('span'), addSubmitBtn),
  );

  const addDisclosure = readOnly
    ? null
    : h('details.disclosure.wt-mcp-add-disclosure', {}, h('summary', {}, h('span.disclosure-label', {}, '+ Add MCP Server'), h('span.disclosure-meta', {}, 'HTTP / SSE / STDIO')), h('div.disclosure-body', {}, addForm));

  addForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (readOnly) return;
    const serverName = addNameInput.value.trim();
    const type = addTypeSelect.value as DaemonMcpServerType;
    if (!serverName) {
      addErrNote.textContent = 'Enter a server name.';
      addErrNote.classList.remove('hidden');
      return;
    }
    const config: DaemonMcpServerAddConfig = { type };
    if (type === 'stdio') {
      const command = addCmdInput.value.trim();
      if (!command) {
        addErrNote.textContent = 'Enter a command to launch the stdio server.';
        addErrNote.classList.remove('hidden');
        return;
      }
      config.command = command;
      const args = addArgsInput.value.trim().split(/\s+/).filter(Boolean);
      if (args.length) config.args = args;
      const env: Record<string, string> = {};
      for (const line of addEnvInput.value.split('\n')) {
        const eq = line.indexOf('=');
        if (eq > 0) env[line.slice(0, eq).trim()] = line.slice(eq + 1).trim();
      }
      if (Object.keys(env).length) config.env = env;
    } else {
      const url = addUrlInput.value.trim();
      if (!url) {
        addErrNote.textContent = 'Enter the server URL.';
        addErrNote.classList.remove('hidden');
        return;
      }
      config.url = url;
      const headers: Record<string, string> = {};
      for (const line of addHeadersInput.value.split('\n')) {
        const colon = line.indexOf(':');
        if (colon > 0) headers[line.slice(0, colon).trim()] = line.slice(colon + 1).trim();
      }
      if (Object.keys(headers).length) config.headers = headers;
    }

    addErrNote.classList.add('hidden');
    addSubmitBtn.disabled = true;
    const res = await net.request({ t: 'worker.daemon.mcp_manage', workerId, action: 'add', serverName, config });
    if (disposed) return;
    addSubmitBtn.disabled = false;
    if (!res.ok) {
      addErrNote.textContent = res.error ?? 'Could not add MCP server.';
      addErrNote.classList.remove('hidden');
      return;
    }
    toast(`Added MCP server "${serverName}".`, 'info');
    addNameInput.value = '';
    addUrlInput.value = '';
    addHeadersInput.value = '';
    addCmdInput.value = '';
    addArgsInput.value = '';
    addEnvInput.value = '';
    if (addDisclosure) addDisclosure.open = false;
    void loadMcpServers();
  });

  const serverListEl = h('div.wt-mcp-list.stack.tight');
  mcpPane.replaceChildren(serverListEl, ...(addDisclosure ? [addDisclosure] : []));

  // ---- Tab switching ---------------------------------------------------------------------------
  const setTab = (next: 'mcp' | 'skills') => {
    activeTab = next;
    mcpTabBtn.classList.toggle('on', next === 'mcp');
    skillsTabBtn.classList.toggle('on', next === 'skills');
    mcpTabBtn.setAttribute('aria-selected', String(next === 'mcp'));
    skillsTabBtn.setAttribute('aria-selected', String(next === 'skills'));
    mcpPane.hidden = next !== 'mcp';
    skillsPane.hidden = next !== 'skills';
    if (next === 'mcp' && !mcpLoaded) void loadMcpServers();
    if (next === 'skills' && !skillsLoaded) void loadSkills();
  };
  mcpTabBtn.addEventListener('click', () => setTab('mcp'));
  skillsTabBtn.addEventListener('click', () => setTab('skills'));
  refreshBtn.addEventListener('click', () => {
    if (activeTab === 'mcp') void loadMcpServers();
    else void loadSkills();
  });

  // ---- Data loaders & actions ------------------------------------------------------------------
  const loadServerTools = async (serverName: string) => {
    serverTools.set(serverName, { loading: true, tools: serverTools.get(serverName)?.tools ?? [] });
    paintMcp();
    const res = await net.requestDaemon({ t: 'worker.daemon.mcp_tools', workerId, serverName }, 'worker.daemon.mcp_tools');
    if (disposed) return;
    if ('tools' in res && Array.isArray(res.tools)) {
      serverTools.set(serverName, { loading: false, tools: res.tools });
    } else {
      serverTools.set(serverName, { loading: false, tools: [], error: res.error ?? 'Could not load tools.' });
    }
    paintMcp();
  };

  const loadMcpServers = async () => {
    refreshBtn.disabled = true;
    if (!mcpLoaded) {
      serverListEl.replaceChildren(h('div.wt-mcp-loading', {}, h('span.spinner', { 'aria-hidden': 'true' }), h('span', {}, 'Loading MCP servers…')));
    }
    const res = await net.requestDaemon({ t: 'worker.daemon.mcp_list', workerId }, 'worker.daemon.mcp_list');
    if (disposed) return;
    refreshBtn.disabled = false;
    mcpLoaded = true;
    if ('servers' in res && Array.isArray(res.servers)) {
      servers = filterDaemonMcpServers(res.servers);
      mcpError = '';
      for (const s of servers) {
        if (s.pendingAuthUrl && !authFlows.has(s.name)) {
          authFlows.set(s.name, { authUrl: s.pendingAuthUrl, message: s.pendingAuthMessage });
        }
      }
    } else {
      mcpError = res.error ?? 'Could not load MCP servers.';
    }
    paintMcp();
  };

  const loadSkills = async () => {
    refreshBtn.disabled = true;
    if (!skillsLoaded) {
      skillsPane.replaceChildren(h('div.wt-mcp-loading', {}, h('span.spinner', { 'aria-hidden': 'true' }), h('span', {}, 'Loading skills…')));
    }
    const res = await net.requestDaemon({ t: 'worker.daemon.skills_list', workerId }, 'worker.daemon.skills_list');
    if (disposed) return;
    refreshBtn.disabled = false;
    skillsLoaded = true;
    if ('skills' in res && Array.isArray(res.skills)) {
      skills = res.skills;
      skillsError = '';
    } else {
      skillsError = res.error ?? 'Could not load skills.';
    }
    paintSkills();
  };

  const toggleServer = async (server: DaemonMcpServerInfo, enabled: boolean) => {
    const key = `srv:${server.name}`;
    if (pendingToggles.has(key) || readOnly) return;
    pendingToggles.add(key);
    paintMcp();
    const res = await net.request({ t: 'worker.daemon.mcp_toggle', workerId, serverName: server.name, enabled });
    if (disposed) return;
    pendingToggles.delete(key);
    if (!res.ok) toast(res.error ?? `Failed to update ${server.name}.`, 'warn');
    void loadMcpServers();
  };

  const toggleTool = async (tool: DaemonMcpToolInfo, enabled: boolean) => {
    const key = `tool:${tool.serverName}:${tool.name}`;
    if (pendingToggles.has(key) || readOnly) return;
    pendingToggles.add(key);
    const res = await net.request({ t: 'worker.daemon.mcp_tool_toggle', workerId, serverName: tool.serverName, toolName: tool.name, enabled });
    if (disposed) return;
    pendingToggles.delete(key);
    if (!res.ok) {
      toast(res.error ?? `Failed to update ${tool.name}.`, 'warn');
    } else {
      const state = serverTools.get(tool.serverName);
      if (state) {
        state.tools = state.tools.map((t) => (t.name === tool.name ? { ...t, isEnabled: enabled } : t));
      }
    }
    paintMcp();
  };

  const runAuthAction = async (serverName: string, action: 'start' | 'submit_code' | 'cancel' | 'clear', code?: string) => {
    if (readOnly) return;
    const prev = authFlows.get(serverName) ?? {};
    authFlows.set(serverName, { ...prev, submitting: true, error: undefined });
    paintMcp();
    const res = await net.requestDaemon({ t: 'worker.daemon.mcp_auth', workerId, serverName, action, ...(code ? { code } : {}) }, 'worker.daemon.mcp_auth', 45_000);
    if (disposed) return;
    if ('outcome' in res) {
      if (res.outcome === 'started') {
        authFlows.set(serverName, { authUrl: res.authUrl, message: res.message, submitting: false });
        const safe = safeExternalUrl(res.authUrl);
        if (safe) window.open(safe, '_blank', 'noopener,noreferrer');
      } else if (res.outcome === 'success') {
        authFlows.delete(serverName);
        toast(`Authenticated ${serverName}.`, 'info');
        void loadMcpServers();
      } else if (res.outcome === 'cancelled') {
        authFlows.delete(serverName);
        void loadMcpServers();
      } else if (res.outcome === 'failed' || res.error) {
        authFlows.set(serverName, { ...prev, submitting: false, error: res.error ?? 'Authentication failed.' });
      } else {
        authFlows.delete(serverName);
        void loadMcpServers();
      }
    } else {
      authFlows.set(serverName, { ...prev, submitting: false, error: res.error ?? 'Authentication request failed.' });
    }
    paintMcp();
  };

  const removeServer = async (server: DaemonMcpServerInfo) => {
    if (readOnly || server.builtIn || server.isManaged) return;
    const key = `rm:${server.name}`;
    if (pendingToggles.has(key)) return;
    pendingToggles.add(key);
    paintMcp();
    const res = await net.request({ t: 'worker.daemon.mcp_manage', workerId, action: 'remove', serverName: server.name });
    if (disposed) return;
    pendingToggles.delete(key);
    if (!res.ok) toast(res.error ?? `Could not remove ${server.name}.`, 'warn');
    else toast(`Removed MCP server "${server.name}".`, 'info');
    void loadMcpServers();
  };

  const toggleSkill = async (skill: DaemonSkillInfo, enabled: boolean) => {
    const key = `skill:${skill.name}`;
    if (pendingToggles.has(key) || readOnly) return;
    pendingToggles.add(key);
    const res = await net.request({ t: 'worker.daemon.skill_toggle', workerId, skillName: skill.name, disabled: !enabled });
    if (disposed) return;
    pendingToggles.delete(key);
    if (!res.ok) {
      toast(res.error ?? `Failed to update skill ${skill.name}.`, 'warn');
    } else {
      skills = skills.map((s) => (s.name === skill.name ? { ...s, enabled } : s));
    }
    paintSkills();
  };

  // ---- Renderers -------------------------------------------------------------------------------
  const paintMcp = () => {
    if (mcpError) {
      serverListEl.replaceChildren(h('p.note.bad', {}, mcpError));
      return;
    }
    if (!servers.length) {
      serverListEl.replaceChildren(h('div.empty-state', {}, h('b', {}, 'No MCP servers configured'), h('p', {}, 'Add an HTTP, SSE, or stdio MCP server below to expose tools to this worker.')));
      return;
    }

    serverListEl.replaceChildren(
      ...servers.map((server) => {
        const displayName = server.displayName || server.name;
        const isExpanded = expandedServers.has(server.name);
        const toolsState = serverTools.get(server.name);
        const authState = authFlows.get(server.name);
        const busy = pendingToggles.has(`srv:${server.name}`) || pendingToggles.has(`rm:${server.name}`);
        const enabled = server.status !== 'disabled';

        const toggleInput = h('input', {
          type: 'checkbox',
          checked: enabled,
          disabled: Boolean(readOnly || server.builtIn || busy),
          'aria-label': `Enable ${displayName}`,
          onchange: () => void toggleServer(server, toggleInput.checked),
        });
        const enableSwitch = server.builtIn ? null : h('label.toggle.wt-mcp-switch', {}, toggleInput, h('span.track', {}));

        const toolsBtn = h(
          'button.btn.ghost.sm.wt-mcp-tools-btn',
          {
            type: 'button',
            'aria-expanded': String(isExpanded),
            onclick: () => {
              if (expandedServers.has(server.name)) {
                expandedServers.delete(server.name);
                paintMcp();
              } else {
                expandedServers.add(server.name);
                void loadServerTools(server.name);
              }
            },
          },
          h('span', {}, server.toolCount !== undefined ? `${server.toolCount} tool${server.toolCount === 1 ? '' : 's'}` : 'Tools'),
          icon('chevron', 12),
        );

        const removeBtn =
          !readOnly && !server.builtIn && !server.isManaged
            ? h('button.btn.icon.sm.ghost.wt-mcp-remove', { type: 'button', title: `Remove ${displayName}`, 'aria-label': `Remove ${displayName}`, disabled: busy, onclick: () => void removeServer(server) }, icon('trash', 13))
            : null;

        const needsAuthAction = !readOnly && (server.requiresAuth || server.status === 'needs_auth' || !!authState?.authUrl);
        const authControls: HTMLElement[] = [];
        if (needsAuthAction && !authState?.authUrl) {
          authControls.push(
            h('button.btn.sm.accent', { type: 'button', disabled: !!authState?.submitting, onclick: () => void runAuthAction(server.name, 'start') }, icon('key', 12), h('span', {}, authState?.submitting ? 'Starting…' : 'Authenticate')),
          );
        }
        if (!readOnly && server.hasAuthTokens) {
          authControls.push(h('button.btn.sm.ghost', { type: 'button', disabled: !!authState?.submitting, onclick: () => void runAuthAction(server.name, 'clear') }, 'Clear Auth'));
        }

        let authBox: HTMLElement | null = null;
        if (authState?.authUrl || authState?.error) {
          const safeUrl = safeExternalUrl(authState.authUrl);
          const codeInput = h('input.input.wt-mcp-auth-code', { type: 'text', placeholder: 'Paste authorization code…', 'aria-label': `Authorization code for ${displayName}` });
          authBox = h(
            'div.wt-mcp-auth-box.stack.tight',
            {},
            authState.message ? h('p.wt-mcp-auth-msg', {}, authState.message) : null,
            safeUrl ? h('a.btn.sm.primary.wt-mcp-auth-link', { href: safeUrl, target: '_blank', rel: 'noopener noreferrer' }, icon('external', 12), h('span', {}, 'Open OAuth Sign-in Page')) : null,
            !readOnly && authState.authUrl
              ? h(
                  'div.row.wt-mcp-auth-row',
                  {},
                  codeInput,
                  h(
                    'button.btn.sm.accent',
                    {
                      type: 'button',
                      disabled: !!authState.submitting,
                      onclick: () => {
                        const code = codeInput.value.trim();
                        if (!code) return;
                        void runAuthAction(server.name, 'submit_code', code);
                      },
                    },
                    'Submit Code',
                  ),
                  h('button.btn.sm.ghost', { type: 'button', disabled: !!authState.submitting, onclick: () => void runAuthAction(server.name, 'cancel') }, 'Cancel'),
                )
              : null,
            authState.error ? h('p.note.bad', {}, authState.error) : null,
          );
        }

        let toolsSection: HTMLElement | null = null;
        if (isExpanded) {
          if (toolsState?.loading) {
            toolsSection = h('div.wt-mcp-tools-panel', {}, h('span.spinner', { 'aria-hidden': 'true' }), h('span', {}, 'Loading tools…'));
          } else if (toolsState?.error) {
            toolsSection = h('div.wt-mcp-tools-panel', {}, h('p.note.warn', {}, toolsState.error));
          } else if (!toolsState?.tools.length) {
            toolsSection = h('div.wt-mcp-tools-panel', {}, h('p.wt-mcp-tools-empty', {}, 'No tools exposed by this server.'));
          } else {
            toolsSection = h(
              'div.wt-mcp-tools-panel.stack.tight',
              {},
              ...toolsState.tools.map((tool) => {
                const toolBusy = pendingToggles.has(`tool:${tool.serverName}:${tool.name}`);
                const toolBox = h('input', {
                  type: 'checkbox',
                  checked: tool.isEnabled,
                  disabled: Boolean(readOnly || toolBusy),
                  'aria-label': `Toggle tool ${tool.name}`,
                  onchange: () => void toggleTool(tool, toolBox.checked),
                });
                return h(
                  'div.wt-mcp-tool-item',
                  {},
                  h(
                    'div.wt-mcp-tool-info',
                    {},
                    h('div.wt-mcp-tool-head', {}, h('code.wt-mcp-tool-name', { title: tool.name }, tool.name), tool.isReadOnly ? h('span.wt-mcp-badge.is-readonly', {}, 'Read-only') : null),
                    tool.description ? h('p.wt-mcp-tool-desc', { title: tool.description }, tool.description) : null,
                  ),
                  h('label.toggle.wt-mcp-tool-switch', {}, toolBox, h('span.track', {})),
                );
              }),
            );
          }
        }

        return h(
          `article.wt-mcp-card.is-${server.status}${server.builtIn ? '.is-builtin' : ''}${isExpanded ? '.is-expanded' : ''}`,
          {},
          h(
            'div.wt-mcp-card-head',
            {},
            h('span.wt-mcp-dot', { 'data-status': server.status, 'aria-hidden': 'true' }),
            h(
              'div.wt-mcp-card-main',
              {},
              h(
                'div.wt-mcp-card-title-row',
                {},
                h('span.wt-mcp-card-name', { title: server.name }, displayName),
                h('span.wt-mcp-badge.is-type', {}, server.serverType.toUpperCase()),
                server.builtIn ? h('span.wt-mcp-badge.is-builtin', {}, 'Built-in') : null,
              ),
              h('div.wt-mcp-card-meta', {}, h('span.wt-mcp-status-text', {}, STATUS_LABEL[server.status] ?? server.status), server.source ? h('span', {}, `· ${server.source}`) : null),
            ),
            h('div.wt-mcp-card-actions', {}, ...authControls, toolsBtn, enableSwitch, removeBtn),
          ),
          server.error ? h('p.note.bad.wt-mcp-error', {}, server.error) : null,
          authBox,
          toolsSection,
        );
      }),
    );
  };

  const paintSkills = () => {
    if (skillsError) {
      skillsPane.replaceChildren(h('p.note.bad', {}, skillsError));
      return;
    }
    if (!skills.length) {
      skillsPane.replaceChildren(h('div.empty-state', {}, h('b', {}, 'No skills found'), h('p', {}, 'Project, personal, and bundled skills visible to this daemon session appear here.')));
      return;
    }

    const grouped = new Map<string, DaemonSkillInfo[]>();
    for (const skill of skills) {
      const loc = skill.location || 'other';
      const arr = grouped.get(loc) ?? [];
      arr.push(skill);
      grouped.set(loc, arr);
    }
    const order = ['project', 'personal', 'bundled'];
    const locs = [...grouped.keys()].sort((a, b) => {
      const ia = order.indexOf(a.toLowerCase());
      const ib = order.indexOf(b.toLowerCase());
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b);
    });

    skillsPane.replaceChildren(
      ...locs.map((loc) => {
        const items = grouped.get(loc) ?? [];
        return h(
          'section.wt-skills-group.stack.tight',
          {},
          h('div.eyebrow', {}, `${loc} · ${items.length}`),
          h(
            'div.wt-skills-list.stack.tight',
            {},
            ...items.map((skill) => {
              const busy = pendingToggles.has(`skill:${skill.name}`);
              const checkbox = h('input', {
                type: 'checkbox',
                checked: skill.enabled,
                disabled: Boolean(readOnly || busy),
                'aria-label': `Enable skill ${skill.name}`,
                onchange: () => void toggleSkill(skill, checkbox.checked),
              });
              return h(
                'div.wt-skill-card',
                {},
                h(
                  'div.wt-skill-main',
                  {},
                  h('div.wt-skill-head', {}, h('span.wt-skill-name', { title: skill.filePath ?? skill.name }, skill.name), h('span.wt-mcp-badge.is-scope', {}, loc)),
                  skill.description ? h('p.wt-skill-desc', { title: skill.description }, skill.description) : null,
                ),
                h('label.toggle', {}, checkbox, h('span.track', {})),
              );
            }),
          ),
        );
      }),
    );
  };

  // Subscribe to live MCP pushes while drawer is open
  const offMsg = net.onMessage((msg) => {
    if (disposed || !('workerId' in msg) || msg.workerId !== workerId) return;
    if (msg.t === 'worker.daemon.mcp_list' && !msg.requestId) {
      servers = filterDaemonMcpServers(msg.servers);
      mcpLoaded = true;
      mcpError = msg.error ?? '';
      paintMcp();
    } else if (msg.t === 'worker.daemon.mcp_auth' && !msg.requestId) {
      if (msg.outcome === 'success' || msg.outcome === 'cancelled') {
        authFlows.delete(msg.serverName);
        void loadMcpServers();
      } else if (msg.authUrl || msg.message || msg.error) {
        authFlows.set(msg.serverName, { authUrl: msg.authUrl, message: msg.message, error: msg.error, submitting: false });
      }
      paintMcp();
    }
  });

  const modal = openModal(content, {
    size: 'lg',
    doing: 'managing MCP servers and skills',
    onClose: () => {
      disposed = true;
      offMsg();
    },
  });

  setTab(activeTab);
}
