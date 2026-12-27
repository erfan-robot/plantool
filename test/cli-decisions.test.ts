import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const bin=fileURLToPath(new URL('../bin/plantool.ts',import.meta.url));
function run(cwd:string,...args:string[]){return spawnSync(process.execPath,['run','--no-config','--no-lock','--no-npm','--no-remote','--allow-read','--allow-write','--allow-env','--allow-sys','--allow-run=git',bin,...args],{cwd,encoding:'utf8',env:{...process.env,PLANTOOL_NO_REGISTER:'1',PLANTOOL_SIMILAR:'off',PLANTOOL_AGENT:'Dot'}});}
function ok(cwd:string,...args:string[]){const result=run(cwd,...args);assert.equal(result.status,0,result.stderr);return result;}
test('typed decision commands score, recommend, enforce human choice, reopen and preflight product checklist',async t=>{
  const cwd=await fs.mkdtemp(path.join(os.tmpdir(),'cli decisions typed '));t.after(()=>fs.rm(cwd,{recursive:true,force:true}));
  ok(cwd,'init','--name','Decisions','--key','DC');
  const ask=JSON.parse(ok(cwd,'ask','Which API?','--owner','human','--criteria','Speed:3','--options','A;B','--format','json').stdout);
  const d=ask.decision.id,a=ask.options[0].id,b=ask.options[1].id;
  ok(cwd,'option','score',a,'speed=5');ok(cwd,'option','score',b,'speed=1');
  ok(cwd,'recommend',d,a,'--why','Fast');
  const details=JSON.parse(ok(cwd,'decide',d,'--format','json').stdout);assert.equal(details.suggested.option,a);
  assert.match(ok(cwd,'decide',d).stdout,/a person decides/);
  const denied=run(cwd,'decide',d,a,'--why','Fast');assert.equal(denied.status,1);assert.equal(JSON.parse(denied.stderr).code,'CONFLICT');
  const chosen=JSON.parse(ok(cwd,'decide',d,a,'--by','human','--why','I choose A','--format','json').stdout);assert.equal(chosen.chosen,a);
  const reopened=JSON.parse(ok(cwd,'decide',d,'--reopen','--by','human','--format','json').stdout);assert.equal(reopened.chosen,null);
  assert.equal(JSON.parse(ok(cwd,'decisions','--format','json').stdout).length,1);
  const before=JSON.parse(ok(cwd,'ticket','list','--format','json').stdout).length;
  const bad=run(cwd,'new','Product','--checklist','no-such-checklist');assert.notEqual(bad.status,0);
  assert.equal(JSON.parse(ok(cwd,'ticket','list','--format','json').stdout).length,before);
  const newProduct=JSON.parse(ok(cwd,'new','Product','--format','json').stdout);assert.ok(newProduct.created.length>0);
});
