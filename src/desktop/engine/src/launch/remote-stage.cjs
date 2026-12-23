const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
function privateFolder(home, ...names) {
  let dir = home;
  for (const name of names) {
    dir = path.join(dir, name);
    try {
      fs.mkdirSync(dir, { mode: 0o700 });
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
    }
    if (!fs.lstatSync(dir).isDirectory()) throw new Error('Unsafe remote directory');
  }
  return dir;
}
const cp = require('node:child_process');
let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => (input += chunk));
process.stdin.on('end', () => {
  const payload = JSON.parse(input);
  if (!/^[a-f0-9]{12}$/.test(payload.workerId || '')) throw new Error('Invalid office worker id');
  if (
    typeof payload.settings !== 'string' ||
    typeof payload.hook !== 'string' ||
    (payload.apiKey !== undefined && (typeof payload.apiKey !== 'string' || !payload.apiKey)) ||
    (payload.connection !== undefined && (!payload.connection || typeof payload.connection !== 'object' || Array.isArray(payload.connection)))
  )
    throw new Error('Invalid office launch payload');
  const home = os.homedir();
  const dir = privateFolder(home, '.droid-office', 'workers', payload.workerId);
  privateFolder(dir, 'hook-spool');
  const write = (name, body) => {
    const file = path.join(dir, name);
    const tmp = `${file}.${require('node:crypto').randomUUID()}`;
    fs.writeFileSync(tmp, body, { mode: 0o600, flag: 'wx' });
    fs.renameSync(tmp, file);
  };
  const marker = JSON.stringify(dir.replaceAll("'", "'\\''")).slice(1, -1);
  write(
    'settings.json',
    payload.settings.replaceAll('__DROID_OFFICE_REMOTE_DIR__', () => marker),
  );
  write('hook.cjs', payload.hook);
  if (payload.systemPrompt) write('system.md', payload.systemPrompt);
  const mcpFile = path.join(home, '.factory', 'mcp.json');
  const writeProfile = (profile) => {
    privateFolder(home, '.factory');
    const tmp = `${mcpFile}.${require('node:crypto').randomUUID()}`;
    fs.writeFileSync(tmp, `${JSON.stringify(profile, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
    fs.renameSync(tmp, mcpFile);
  };
  let profile;
  try {
    profile = JSON.parse(fs.readFileSync(mcpFile, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT' && payload.connection) throw new Error('Could not read the remote Factory MCP profile');
  }
  const validProfile = profile && typeof profile === 'object' && !Array.isArray(profile);
  if (payload.connection && profile !== undefined && !validProfile) throw new Error('The remote Factory MCP profile is not a JSON object');
  const servers = validProfile && profile.mcpServers && typeof profile.mcpServers === 'object' && !Array.isArray(profile.mcpServers) ? profile.mcpServers : {};
  const existing = servers['droid-office'];
  const headers = existing?.headers || {};
  const owned = existing && headers.Authorization === 'Bearer $' + '{DROID_OFFICE_HOOK_TOKEN}' && headers['x-droid-office-worker-id'] === '$' + '{DROID_OFFICE_WORKER_ID}';
  if (payload.connection) {
    if (existing && !owned) throw new Error('The remote Factory MCP profile has a droid-office entry the office does not own');
    profile = validProfile ? profile : {};
    profile.mcpServers = { ...servers, 'droid-office': payload.connection };
    writeProfile(profile);
  } else if (owned) {
    delete servers['droid-office'];
    profile.mcpServers = servers;
    writeProfile(profile);
  }
  if (payload.apiKey || payload.hookToken) {
    const quote = (value) => `'${value.replaceAll("'", "'\\''")}'`;
    let auth = payload.apiKey ? `export FACTORY_API_KEY=${quote(payload.apiKey)}\n` : '';
    if (payload.hookToken) auth += `export DROID_OFFICE_HOOK_TOKEN=${quote(payload.hookToken)}\n`;
    write('auth.sh', auth);
  } else fs.rmSync(path.join(dir, 'auth.sh'), { force: true });
  let droid = 'droid';
  try {
    const found = cp.execFileSync('/bin/sh', ['-lc', 'command -v droid'], { encoding: 'utf8' }).trim().split('\n').pop();
    if (found) droid = found;
  } catch {}
  process.stdout.write(`${JSON.stringify({ dir, user: os.userInfo().username, droid })}\n`);
});
