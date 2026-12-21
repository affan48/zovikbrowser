/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require('node:assert/strict');
const {app} = require('electron');
const {join} = require('node:path');
const {once} = require('node:events');
const {mkdtempSync} = require('node:fs');
const {setTimeout:delay} = require('node:timers/promises');
const profile = mkdtempSync(join(__dirname,'../.runtime/windows-'));
app.setPath('userData',profile);
app.setPath('sessionData',profile);
app.enableSandbox();
setTimeout(()=>app.exit(1),60000).unref();
app.whenReady().then(async () => {
  const {WindowGroup,createBrowserWindow} = require('../dist-electron/main/window.js');
  const {BrowserData} = require('../dist-electron/main/browser-data.js');
  const db = new BrowserData(join(profile,'browser.sqlite'));
  const windows=[];
  const group = new WindowGroup(async (privateOnly)=>{
    windows.push(await createBrowserWindow(true,undefined,privateOnly?undefined:db,undefined,undefined,group,privateOnly));
  });
  await group.open(false);
  const first=windows[0];
  const command=(browser,name)=>browser.window.webContents.executeJavaScript('window.zovik.command('+JSON.stringify(name)+')');
  await command(first,'newWindow');
  await command(first,'private');
  const [,second,secret]=windows;
  const normal=first.active().contents.session;
  const isolated=secret.active().contents.session;
  assert.equal(normal,second.active().contents.session);
  assert.ok(!isolated.isPersistent() && isolated!==normal);
  assert.equal(secret.state().privateMode,true);
  assert.equal(secret.state().dataAvailable,false);
  assert.deepEqual(secret.state().recentSites,[]);
  const url='https://example.org/';
  await isolated.cookies.set({url,name:'private',value:'one'});
  assert.equal((await normal.cookies.get({url})).length,0);
  await command(secret,'private');
  assert.equal((await windows[3].active().contents.session.cookies.get({url})).length,0);
  await secret.run(['new',secret.state().activeId]);
  assert.equal(secret.active().contents.session,isolated);
  assert.equal(first.tabs().length,1);
  async function close(b){
    const done=once(b.window,'closed');
    b.window.close();
    await done;
  }
  await close(secret);
  await delay(100);
  assert.equal((await isolated.cookies.get({url})).length,0);
  const server = require('node:http').createServer((_request,response)=>{
    response.writeHead(200,{'Content-Type':'text/html'});
    response.end('<title>Static</title><script>document.title="Script"</script>');
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const address='http://127.0.0.1:'+server.address().port+'/';
  try {
    await first.run(['protection','maximum']);
    await second.run(['navigate',address]);
    assert.equal(second.active().contents.getTitle(),'Static');
    await first.run(['protection','standard']);
    await second.run(['navigate',address+'allowed']);
    assert.equal(second.active().contents.getTitle(),'Script');
    console.log('PASS Maximum script restriction and Standard positive control across windows');
  } finally {server.close();}
  await close(first);
  await command(second,'home');
  assert.equal(group.normal.size,1);
  await close(windows[3]);
  await close(second);
  db.close();
  console.log('PASS concurrent normal/private windows, sender routing, cookie isolation, private cleanup and primary handoff');
}).then(()=>app.exit(0)).catch(error=>{console.error(error);app.exit(1);});
