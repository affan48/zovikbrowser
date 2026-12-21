import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const require=createRequire(import.meta.url);
const electron=require.resolve('electron');
const cached=require.cache[electron];
require.cache[electron]={exports:{app:{getVersion:()=> '0.3.0',isPackaged:false}}};
const {Updates}=require('../dist-electron/main/updates.js');
if(cached)require.cache[electron]=cached;
else delete require.cache[electron];

test('unsigned configuration stays disabled',async()=>{
  const manager=new Updates(()=>{});
  await manager.start();
  await manager.run('checkUpdates');
  assert.equal(manager.state.phase,'disabled');
});

test('rejects rollback, wrong product, external path, changed bytes and wrong signer',async()=>{
  const manager=new Updates(()=>{});
  const file='package.json';
  const hash=createHash('sha512').update(readFileSync(file)).digest('base64');
  const info={version:'0.3.1',files:[{url:'ZOVIK-Setup-0.3.1-x64.exe',sha512:hash}]};
  let signatures=0;
  let installs=0;
  manager.updater={
    checkForUpdates:async()=>({isUpdateAvailable:true,updateInfo:info}),
    downloadUpdate:async()=>[file],
    verifyUpdateCodeSignature:async()=>{signatures++;return 'untrusted';},
    quitAndInstall:()=>{installs++;},
  };
  for (const [version,url] of [['0.2.0','ZOVIK-Setup-0.2.0-x64.exe'],['0.3.1','Other.exe'],['0.3.1','https://other.invalid/X.exe']]) {
    info.version=version;
    info.files[0].url=url;
    await manager.run('checkUpdates');
    assert.equal(manager.state.phase,'failed');
  }
  info.files[0].url='ZOVIK-Setup-0.3.1-x64.exe';
  for(const digest of [Buffer.alloc(64).toString('base64'),hash]){
    info.files[0].sha512=digest;
    await manager.run('checkUpdates');
    assert.equal(manager.state.phase,'available');
    await manager.run('downloadUpdate');
    assert.equal(manager.state.phase,'failed');
    await manager.run('installUpdate');
  }
  assert.equal(signatures,1);
  assert.equal(installs,0);
});
