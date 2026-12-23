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
const [id, name, size, user] = process.argv.slice(1);
if (!/^[a-f0-9]{12}$/.test(id || '') || !/^[0-9a-f]{8}-[\w.-]{1,120}$/.test(name || '')) throw new Error('Invalid terminal drop destination');
if (user && os.userInfo().username !== user) throw new Error('The Factory SSH login no longer matches the worker');
const chunks = [];
process.stdin.on('data', (chunk) => chunks.push(chunk));
process.stdin.on('end', () => {
  const bytes = Buffer.concat(chunks);
  if (bytes.length !== Number(size)) throw new Error('Incomplete terminal drop');
  const dir = privateFolder(os.homedir(), '.droid-office', 'workers', id, 'drops');
  const file = path.join(dir, name);
  fs.writeFileSync(file, bytes, { flag: 'wx', mode: 0o600 });
  process.stdout.write(`${JSON.stringify(file)}\n`);
});
