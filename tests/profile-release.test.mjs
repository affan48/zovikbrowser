import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { Profiles, linkArgument } from '../dist-electron/main/profiles.js';
import { validateCommand } from '../dist-electron/main/commands.js';
import { validLogin } from '../dist-electron/main/logins.js';

test('profile metadata roundtrip, isolation and archive preserve directory',()=>{
  const base=mkdtempSync(join('.runtime','profiles-check-'));
  const profiles=new Profiles(base,true,'profile');
  const id=profiles.save('','Work','WK');
  assert.notEqual(profiles.directory(id),base);
  assert.throws(()=>profiles.directory('../other'));
  assert.throws(()=>profiles.save('','WORK','A'));
  profiles.save(id,'Research','RS');
  profiles.archive(id);
  assert.deepEqual(new Profiles(base,true,'profile').list().find(row=>row.id===id),{id,name:'Research',avatar:'RS',archived:true});
  profiles.archive(id);
  assert.throws(()=>new Profiles(base,true,id).archive(id));
  assert.throws(()=>profiles.archive('profile'));
  mkdirSync(join(base,'profiles','profile-legacy'));
  assert.equal(profiles.list().length,3);
});

test('Windows URL handoff accepts exactly one explicit web link',()=>{
  const args=['ZOVIK.exe','--zovik-link','--'];
  assert.equal(linkArgument([...args,'https://example.org/a?q=1']),'https://example.org/a?q=1');
  for(const url of ['--profile=untrusted','file:///C:/test','x.onion','https://user@example.org/','http://x.onion','example.org'])assert.equal(linkArgument([...args,url]),undefined);
  assert.equal(linkArgument([...args,'https://example.org','--extra']),undefined);
});

test('strict credential and profile inputs',()=>{
  assert.equal(validLogin('https://example.org','name','x'),true);
  for(const origin of ['http://example.org','https://example.org/a','https://a.onion','https://user@example.org'])assert.equal(validLogin(origin,'name','x'),false);
  for(const args of [['loginSave','x','name'],['loginFill','x','name','x'],['profileSwitch','../x'],['defaultApps','http://x'],['profileSave','','x','ABC']])assert.throws(()=>validateCommand(args));
});
