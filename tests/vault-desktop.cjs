/* eslint-disable @typescript-eslint/no-require-imports */
const {app,BrowserWindow,session}=require('electron');
const {mkdtempSync,readFileSync}=require('node:fs');
const {join}=require('node:path');
const {randomUUID}=require('node:crypto');
const assert=require('node:assert/strict');
const root=mkdtempSync(join(__dirname,'../.runtime/vault-check-'));
app.setPath('userData',root);
app.setPath('sessionData',root);
app.enableSandbox();
setTimeout(()=>app.exit(1),35000).unref();
app.whenReady().then(async()=>{
  const {LoginVault}=require('../dist-electron/main/logins.js');
  const origin='https://fixture.invalid';
  const password=randomUUID();
  const vault=new LoginVault(root);
  await vault.change(origin,'fixture',password);
  const blob=readFileSync(join(root,'logins.dpapi'));
  assert.ok(!blob.includes(password) && !blob.includes('fixture'));
  const reopened=new LoginVault(root);
  assert.deepEqual(await reopened.accounts(origin),['fixture']);
  assert.deepEqual(await reopened.accounts('https://other.invalid'),[]);
  const ses=session.fromPartition('vault-test-'+randomUUID(),{cache:false});
  ses.protocol.handle('https',request=>{
    const path=new URL(request.url).pathname;
    const action=path==='/other'?'https://other.invalid/':'/login';
    return new Response('<form action="'+action+'" method="POST"><input type=email><input type=password></form>',{headers:{'Content-Type':'text/html'}});
  });
  const window=new BrowserWindow({show:true,webPreferences:{session:ses,sandbox:true,contextIsolation:true,nodeIntegration:false,webSecurity:true}});
  const page=window.webContents;
  async function visit(url){
    await page.loadURL(url);
    for (let i=0;i<40 && page.isLoadingMainFrame();i++) await new Promise(resolve=>setTimeout(resolve,50));
    assert.equal(page.getURL(),url);
  }
  await visit(origin+'/other');
  await assert.rejects(reopened.fill(page,origin,'fixture'));
  await visit('https://other.invalid/');
  await assert.rejects(reopened.fill(page,origin,'fixture'));
  await visit(origin+'/');
  await reopened.fill(page,origin,'fixture');
  assert.equal(await page.executeJavaScript('document.querySelector("input[type=password]").value.length'),password.length);
  assert.equal(page.getURL(),origin+'/');
  await reopened.change(origin,'fixture','replacement');
  await reopened.change(origin,'fixture');
  assert.deepEqual(await vault.accounts(origin),[]);
  window.destroy();
  console.log('PASS Windows encrypted vault, reopen, exact-origin fill, cross-origin rejection, no submission, replacement and deletion');
}).then(()=>app.exit(0)).catch(error=>{console.error(error);app.exit(1);});
