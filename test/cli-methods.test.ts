import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const bin=fileURLToPath(new URL('../bin/plantool.js',import.meta.url));
function run(cwd:string,...args:string[]){return spawnSync(process.execPath,['run','--no-config','--no-lock','--no-npm','--no-remote','--allow-read','--allow-write','--allow-env','--allow-sys','--allow-run=git',bin,...args],{cwd,encoding:'utf8',env:{...process.env,PLANTOOL_NO_REGISTER:'1',PLANTOOL_SIMILAR:'off'}});}
function ok(cwd:string,...args:string[]){const result=run(cwd,...args);assert.equal(result.status,0,result.stderr);return result;}
test('typed blueprint and checklist CLI preserves templates, project fields, dry runs, answers and skip state',async t=>{
  const cwd=await fs.mkdtemp(path.join(os.tmpdir(),'cli methods typed '));t.after(()=>fs.rm(cwd,{recursive:true,force:true}));
  ok(cwd,'init','--name','Methods','--key','MT');
  assert.deepEqual(JSON.parse(ok(cwd,'blueprint','--format','json').stdout),JSON.parse(ok(cwd,'blueprint','list','--format','json').stdout));
  const field=JSON.parse(ok(cwd,'blueprint','expect','bug','severity','--type','enum','--values','low,high','--before','repro','--format','json').stdout);assert.equal(field.created,true);
  await fs.writeFile(path.join(cwd,'template.txt'),'Details\n');
  ok(cwd,'blueprint','template','bug','--file',path.join(cwd,'template.txt'));
  const bug=JSON.parse(ok(cwd,'ticket','create','--title','Bug','--kind','bug','--format','json').stdout);assert.equal(bug.description,'Details\n');
  const status=JSON.parse(ok(cwd,'blueprint','status',bug.id,'--format','json').stdout);assert.ok(status.missing.includes('severity'));
  ok(cwd,'ticket','update',bug.id,'--set','severity=high');assert.match(ok(cwd,'blueprint','status',bug.id).stdout,/✓ severity/);
  ok(cwd,'blueprint','reset','bug');assert.equal(JSON.parse(ok(cwd,'blueprint','show','bug','--format','json').stdout).source,'built-in');
  const feature=JSON.parse(ok(cwd,'ticket','create','--title','Feature','--kind','feature','--format','json').stdout);
  const preview=JSON.parse(ok(cwd,'checklist','apply',feature.id,'feature','--dry-run','--format','json').stdout);assert.ok(preview.create.length>0);
  assert.equal(JSON.parse(ok(cwd,'checklist','status',feature.id,'--format','json').stdout).checklist,null);
  ok(cwd,'checklist','attach',feature.id,'feature');
  const answered=JSON.parse(ok(cwd,'checklist','answer',feature.id,'states','--note','see description','--format','json').stdout);
  assert.equal(answered.items.find((i:{id:string;state:string})=>i.id==='states').state,'answered');
  const skipped=JSON.parse(ok(cwd,'checklist','skip',feature.id,'states','--reason','not applicable','--format','json').stdout);
  assert.equal(skipped.items.find((i:{id:string;state:string})=>i.id==='states').state,'skipped');
  const open=JSON.parse(ok(cwd,'checklist','unskip',feature.id,'states','--format','json').stdout);assert.equal(open.items.find((i:{id:string;state:string})=>i.id==='states').state,'open');
  const result=JSON.parse(ok(cwd,'checklist','apply',feature.id,'feature','--format','json').stdout);assert.ok(result.created.length>0);
});
