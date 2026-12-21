/* eslint-disable @typescript-eslint/no-require-imports */
const { randomUUID } = require('node:crypto');
const { join, resolve } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const fs = require('node:fs/promises');
const assert = require('node:assert/strict');
const { startElevated, waitForPhase, bind, normalControl, worker } = require('./tor-ale-controlled.cjs');

async function main(){
  const port=Number(process.argv[2]);
  assert.equal(port,49175);
  const deployment=randomUUID().replaceAll('-','');
  const dir=resolve('.runtime','tor-ale-tests',deployment);
  const stage=join(process.env.ProgramData,'ZovikTorWorkers',deployment);
  await fs.mkdir(dir);
  await fs.writeFile(join(dir,'keep-existing-root'),'1');
  console.log('Protected rendering trial',deployment);
  const hits={socks:0,tcp4:0,tcp6:0,udp4:0,udp6:0};
  const servers=[];
  let elevation;
  let passed=false;
  try{
    await bind(port,hits,servers,true);
    await normalControl(port);
    assert.deepEqual(hits,{socks:0,tcp4:1,tcp6:1,udp4:1,udp6:1});
    elevation=await startElevated(dir,deployment,port,{managedDaemon:true});
    await waitForPhase(dir,'worker-ready',elevation);
    const report=await worker(stage,deployment,join(dir,'profile'),port,true);
    await delay(1000);
    console.log({report,hits});
    assert.equal(report.id,2);
    assert.equal(report.rendered,true);
    assert.equal(report.dns,'rejected');
    assert.notEqual(report.tcp4,'connected');
    assert.notEqual(report.tcp6,'connected');
    assert.deepEqual(hits,{socks:1,tcp4:1,tcp6:1,udp4:1,udp6:1});
    passed=true;
  }finally{
    if(elevation){
      await fs.writeFile(join(dir,passed?'worker-done':'abort'),'1');
      const [code]=await elevation.closed;
      const result=await fs.readFile(join(dir,'elevated-result.json'),'utf8').then(JSON.parse,()=>null);
      console.log({code,result});
      assert.equal(result?.Cleanup,true);
      await assert.rejects(fs.stat(stage),{code:'ENOENT'});
      assert.equal(code,0);
    }
    for(const server of servers)server.close();
  }
}
main().catch(error=>{console.error(error);process.exit(1);});
