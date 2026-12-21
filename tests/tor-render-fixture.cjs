/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { spawn } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { mkdtempSync, rmSync, copyFileSync, mkdirSync, readFileSync } = require('node:fs');
const { join, resolve } = require('node:path');
const { createInterface } = require('node:readline');
const { socksServer } = require('./tor-ale-controlled.cjs');

async function main(){
  const hits = {socks:0};
  const server = socksServer(hits,true);
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const env = {...process.env,LOCALAPPDATA:mkdtempSync(join(resolve('.runtime'),'render-'))};
  delete env.ELECTRON_RUN_AS_NODE;
  let entry = resolve('dist-electron/main/tor-isolated-worker.js');
  if (process.argv.includes('--staged')) {
    const app = join(env.LOCALAPPDATA, 'worker-app');
    const installation = readFileSync(resolve('scripts/Install-ZovikTorAleWorker.ps1'), 'utf8');
    const dependencies = installation.split(/\r?\n/).find(line => line.includes("'tor-isolated-worker.js'"));
    mkdirSync(join(app, 'node_modules/js-sha3'), { recursive: true });
    for (const [, name] of dependencies.matchAll(/'([a-z-]+\.js)'/g)) {
      copyFileSync(resolve('dist-electron/main', name), join(app, name));
    }
    copyFileSync(resolve('node_modules/js-sha3/src/sha3.js'), join(app, 'node_modules/js-sha3/index.js'));
    entry = join(app, 'tor-isolated-worker.js');
  }
  const child = spawn(require('electron'),[entry, '--user-data-dir=' + env.LOCALAPPDATA,
    '--zovik-diagnostic-socks='+server.address().port],{env,windowsHide:true,stdio:['pipe','pipe','inherit']});
  const closed = once(child,'close');
  const timeout = setTimeout(()=>child.kill(),25000);
  try {
    const proof=randomBytes(32).toString('hex');
    const lines=createInterface({input:child.stdout})[Symbol.asyncIterator]();
    const send=(id,op,...args)=>child.stdin.write(JSON.stringify([proof,id,op,...args])+'\n');
    async function receive(){
      for(;;){
        const line=await lines.next();
        if(line.done)throw Error('Worker exited before acknowledgement');
        if(line.value.trim())return JSON.parse(line.value);
      }
    }
    send(1,'authenticate');
    assert.deepEqual(await receive(),{id:1,authenticated:true});
    if (process.argv.includes('--session')) {
      const url = 'http://a4dqobyha4dqobyha4dqobyha4dqobyha4dqobyha4dqobyha4dwc6ad.onion/';
      let id = 1;
      async function command(op, ...args) {
        send(++id, op, ...args);
        const response = await receive();
        assert.equal(response.id, id);
        return response.state;
      }
      assert.equal((await command('page')).url, '');
      await command('show');
      for (const op of ['navigate', 'reload']) {
        let state = await command(op, ...(op === 'navigate' ? [url] : []));
        for(let count=0; count<60 && (state.loading || !state.title); count++){
          await new Promise(resolve=>setTimeout(resolve,100));
          state = await command('state');
        }
        assert.equal(state.title, 'ZOVIK fixture');
        assert.equal(state.url, url);
        assert.equal(state.loading, false);
        assert.equal(state.error, '');
      }
      await command('hide');
      send(++id, 'navigate', url + 'forbidden');
      assert.equal((await closed)[0], 1);
      assert.equal(hits.socks, 2);
      console.log('PASS native worker session navigation, reload, state and destination denial');
      return;
    }
    send(2,'renderFixture');
    assert.deepEqual(await receive(),{id:2,rendered:true});
    send(3,'stop');
    assert.equal((await closed)[0],0);
    assert.equal(hits.socks,1);
    console.log('PASS authenticated worker rendered local synthetic onion fixture via loopback SOCKS');
  }finally{
    clearTimeout(timeout);
    if(child.exitCode===null)child.kill();
    server.close();
    await closed;
    rmSync(env.LOCALAPPDATA, {recursive:true, maxRetries:3});
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
