import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { ManagedLocalDaemon } from '../src/server/factory/sdk/local.js';

// Use the actual transport and sidecar with just the local SDK backend stubbed.
// No port, Factory account, CLI install or ambient credentials are needed.
test('managed local SDK pins the daemon lifetime, keeps credentials out of frames and cancels outstanding work', { timeout: 60_000, skip: process.platform === 'win32' }, async (t) => {
  const home = mkdtempSync(path.join(tmpdir(), 'sdk fixture '));
  const entry = path.join(home, 'local.mjs');
  const events = path.join(home, 'events');
  const alias = path.join(home, 'another droid');
  symlinkSync(process.execPath, alias);
  const backend = new URL('../src/server/local-daemon.ts', import.meta.url).href;
  const sidecar = new URL('../src/server/factory/sdk/sidecar.ts', import.meta.url).href;
  writeFileSync(
    entry,
    `
 import {register} from ${JSON.stringify(import.meta.resolve('tsx/esm/api'))};
 import {appendFileSync} from 'node:fs';
 const record=value=>appendFileSync(${JSON.stringify(events)},value+'\\n');
 register();
 const {LocalDaemon}=await import(${JSON.stringify(backend)});
 const key=process.env.DROID_OFFICE_FACTORY_SDK_KEY;
 const write=process.stdout.write.bind(process.stdout);
 process.stdout.write=(frame,...rest)=>{
 if(key&&String(frame).includes(key))process.exit(9);
 return write(frame,...rest);
 };
 const check=daemon=>{
 if(process.env.DROID_OFFICE_FACTORY_SDK_KEY!==undefined||daemon.opts.apiKey()!==key||daemon.opts.home!==${JSON.stringify(home)})throw Error('bad setup');
 };
 Object.assign(LocalDaemon.prototype,{
 async prewarm(folder){check(this);record('warm:'+folder)},
 async provisionSession(opts){
 check(this);
 if(opts.mcp || !opts.denyTask)throw Error('bad options');
 if(opts.title==='hang'){record('waiting');await new Promise(()=>{})}
 if(opts.title==='fail')throw Error('private:'+key);
 return {sessionId:String(process.pid),settings:{token:key},session:{key},...(opts.title==='fallback'?{env:{FACTORY_API_KEY:key}}:{})};
 },
 disconnect(){record('preserve')},
 stop(){record('stop')}
 });
 await import(${JSON.stringify(sidecar)});
 `,
  );
  let key: string | undefined = 'fixture-office-a';
  let droid = process.execPath;
  const local = new ManagedLocalDaemon({ dataDir: home, home, agentCmd: () => droid, apiKey: () => key }, entry);
  t.after(async () => {
    await local.disconnect();
    rmSync(home, { recursive: true, force: true });
  });
  const provision = (title: string) => local.provisionSession({ cwd: home, denyTask: true, title, mcp: { hookUrl: 'http://invalid', workerId: 'fixture', workerHookToken: 'ignored' } });
  await local.prewarm(home);
  const first = await provision('workos');
  assert.equal(first.env, undefined);
  assert.deepEqual(first.settings, {});
  assert.deepEqual(first.session, {});
  const fallback = await provision('fallback');
  assert.equal(first.sessionId, fallback.sessionId);
  assert.deepEqual(fallback.env, { FACTORY_API_KEY: key });
  await assert.rejects(provision('fail'), (e) => e instanceof Error && !e.message.includes('fixture-office') && /Factory SDK request failed/.test(e.message));
  key = 'fixture-office-b';
  const second = await provision('fallback');
  assert.notEqual(second.sessionId, first.sessionId);
  assert.deepEqual(second.env, { FACTORY_API_KEY: key });
  droid = alias;
  const third = await provision('workos');
  assert.notEqual(third.sessionId, second.sessionId);
  await local.disconnect();
  assert.ok(!readFileSync(events, 'utf8').includes('stop'));
  key = undefined;
  await local.prewarm();
  const blocked = assert.rejects(provision('hang'), /disconnected/);
  const queued = assert.rejects(provision('queued'), /disconnected/);
  const start = Date.now();
  while (!readFileSync(events, 'utf8').includes('waiting')) {
    if (Date.now() - start > 5000) assert.fail('fixture was not reached');
    await new Promise((r) => setTimeout(r, 15));
  }
  await Promise.all([local.stop(), blocked, queued]);
  await local.stop();
  const log = readFileSync(events, 'utf8');
  assert.equal(log.split('stop').length, 2);
  assert.ok(log.startsWith(`warm:${home}\n`));
  await assert.rejects(provision('workos'), /stopped/);
});
