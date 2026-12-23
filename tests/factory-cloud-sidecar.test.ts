import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import test from 'node:test';
import { authenticateCloud } from '../src/server/factory/sdk/clients.js';

const computer = {
  id: 'computer',
  providerType: 'byom',
  relayClientUrl: 'wss://relay.factory.ai/v0/computer/computer/client',
  computerIdentity: { publicKey: 'GtSzvU7iBsjXE/Hi8VyK52xPMo2Z3DJ0SLzNwIkvDUc=', keyId: 'test-key-id' },
};
const key = 'fk-test-stream-1234';

// Compile only the relay entry points, replacing the SDK in the temporary
// tree. Exercise the real native library, subprocess and wire in both directions.
test('persistent SDK relay preserves pin refresh, ordered session events, reply failures and disconnect', { timeout: 30000 }, async (t) => {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const dir = mkdtempSync(path.join(tmpdir(), 'factory relay '));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  execFileSync(
    process.execPath,
    [
      path.join(root, 'node_modules/typescript/bin/tsc'),
      '--noCheck',
      '--noResolve',
      '--target',
      'es2022',
      '--module',
      'esnext',
      '--rootDir',
      'src/server',
      '--outDir',
      dir,
      'src/server/factory/sdk/cloud-sidecar.ts',
      'src/server/factory/sdk/relay.ts',
    ],
    { cwd: root },
  );
  writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}');
  writeFileSync(path.join(dir, 'rust-engine.js'), `export {native} from ${JSON.stringify(new URL('../src/server/rust-engine.ts', import.meta.url).href)};`);
  const sdk = path.join(dir, 'factory/sdk');
  writeFileSync(
    path.join(sdk, 'clients.js'),
    `
 import assert from 'node:assert/strict';
 export function cloudClient(c,key,refresh){
    let msg;
    const sessions=[];
    return {
      onTransportMessage(fn){msg=fn;},onConnectionClose(){},onConnectionError(){},
      async connect(url){
        assert.equal(c.computerIdentity.keyId,'test-key-id');
        assert.equal(url,c.relayClientUrl);
        assert.equal(JSON.stringify([process.env,process.argv]).includes(key),false);
        assert.equal((await refresh()).keyId,'rotated');
      },
      authenticate(token){assert.equal(token,key);},
      async loadSession({sessionId,token,messageLimit}){
        assert.equal(token,key);
        assert.equal(messageLimit,100);
        sessions.push({sessionId,workingState:'idle'});
        msg({type:'response',result:key});
        for(let i=0;i<50;i++)msg({type:'notification',method:'daemon.session_notification',params:{sessionId,notification:{type:'assistant_text_delta',messageId:'assistant-message',blockIndex:0,textDelta:'ok'}}});
        return {session:{title:sessionId,messages:[],env:{key}},workingState:'idle',token:key};
      },
      listOpenedSessions(){return {sessions};},
      getContextStats(){return new Promise(()=>{});},
      sendAskUserResponse(id,result){if(id==='fail')throw new Error(key);assert.equal(result.answers[0].answer,'Here');},
      disconnect(){}
    };
 }
 export const authenticateCloud=(client,key)=>client.authenticate(key);
 `,
  );
  const { relayClient } = (await import(pathToFileURL(path.join(sdk, 'relay.js')).href)) as typeof import('../src/server/factory/sdk/relay.js');
  let refreshed = 0;
  const client = relayClient(computer, key, async () => {
    refreshed++;
    return { ...computer.computerIdentity, keyId: 'rotated' };
  });
  t.after(() => client.disconnect());
  const frames: unknown[] = [];
  client.onTransportMessage((frame) => frames.push(frame));
  await client.connect(computer.relayClientUrl);
  await authenticateCloud(client, key);
  assert.equal(refreshed, 1);
  for (const sessionId of ['first', 'second']) {
    const snapshot = await client.loadSession({ sessionId, token: key, messageLimit: 100 });
    assert.equal(JSON.stringify(snapshot).includes(key), false);
    assert.equal(frames.length, 50);
    assert.equal(JSON.stringify(frames).includes(key), false);
    frames.length = 0;
  }
  assert.deepEqual(
    (await client.listOpenedSessions!()).sessions.map((s) => s.sessionId),
    ['first', 'second'],
  );
  const result = { sessionId: 'second', answers: [{ index: 1, question: 'Where?', answer: 'Here' }] };
  await client.sendAskUserResponse('ok', result);
  await assert.rejects(async () => client.sendAskUserResponse('fail', result), /^Error: Factory relay unavailable$/);
  const pending = client.getContextStats!({ sessionId: 'second' });
  client.disconnect();
  await assert.rejects(pending, /relay unavailable/);
});
