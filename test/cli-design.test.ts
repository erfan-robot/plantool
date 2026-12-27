import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const bin=fileURLToPath(new URL('../bin/plantool.ts',import.meta.url));
function run(cwd:string,...args:string[]){return spawnSync(process.execPath,['run','--no-config','--no-lock','--no-npm','--no-remote','--allow-read','--allow-write','--allow-env','--allow-sys','--allow-run=git',bin,...args],{cwd,encoding:'utf8',env:{...process.env,PLANTOOL_NO_REGISTER:'1',PLANTOOL_SIMILAR:'off'}});}
function ok(cwd:string,...args:string[]){const result=run(cwd,...args);assert.equal(result.status,0,result.stderr);return result;}
test('typed design CLI preserves shorthand, hierarchy, version history and code-plan roles; contract dry-run does not write',async t=>{
  const cwd=await fs.mkdtemp(path.join(os.tmpdir(),'cli design typed '));t.after(()=>fs.rm(cwd,{recursive:true,force:true}));
  ok(cwd,'init','--name','Design','--key','DS');
  ok(cwd,'component','add','--kind','module','--name','Core');
  ok(cwd,'component','add','--kind','service','--name','Api','--parent','Core');
  assert.match(ok(cwd,'component','list').stdout,/Core.Api/);
  const type=JSON.parse(ok(cwd,'type','set','User','--schema','{"name":"string","age":"integer?"}','--format','json').stdout);
  assert.deepEqual(type.schema.required,['name']);
  const before=JSON.parse(ok(cwd,'contract','set','Core.Api','--output','User','--format','json').stdout);
  assert.equal(before.version,1);assert.deepEqual(before.output,{$ref:'User'});
  const preview=JSON.parse(ok(cwd,'contract','set','Core.Api','--output','{"name":"string"}','--dry-run','--format','json').stdout);
  assert.equal(preview.version,2);
  assert.equal(JSON.parse(ok(cwd,'contract','show','Core.Api').stdout).version,1);
  ok(cwd,'contract','set','Core.Api','--output','{"name":"string"}');
  const history=JSON.parse(ok(cwd,'contract','history','Core.Api','--format','json').stdout);assert.deepEqual(history.map((x:{version:number})=>x.version),[1,2]);
  ok(cwd,'ticket','create','--title','Implement');
  ok(cwd,'ticket','create','--title','Consume');
  ok(cwd,'codeplan','add','DS-1','implements','Core.Api','--stage','mock');
  ok(cwd,'codeplan','add','DS-2','consumes','Core.Api','--needs','mock','--requires','name');
  const code=JSON.parse(ok(cwd,'codeplan','show','DS-2').stdout);assert.equal(code.consumes[0].name,'Core.Api');
  for(const args of [['codeplan','add','DS-1','implements','Core.Api','--needs','mock'],['type','set','Broken','--schema','{invalid'],['codeplan','add','DS-1','implements','Core.Api','--stage','bad']]){
    const r=run(cwd,...args);assert.notEqual(r.status,0);assert.ok(JSON.parse(r.stderr).error);
  }
  ok(cwd,'codeplan','remove','DS-2','consumes','Core.Api');assert.deepEqual(JSON.parse(ok(cwd,'codeplan','show','DS-2').stdout),{});
});
