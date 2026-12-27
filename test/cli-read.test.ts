import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { openProject } from '../src/project.ts';
const bin=fileURLToPath(new URL('../bin/plantool.js',import.meta.url));
function run(cwd:string,...args:string[]){return spawnSync(process.execPath,['run','--no-config','--no-lock','--no-npm','--no-remote','--allow-read','--allow-write','--allow-env','--allow-sys','--allow-run=git',bin,...args],{cwd,encoding:'utf8',env:{...process.env,PLANTOOL_NO_REGISTER:'1',PLANTOOL_SIMILAR:'off',PLANTOOL_OFFLINE:'1',PLANTOOL_EMBEDDER:''}});}
function ok(cwd:string,...args:string[]){const result=run(cwd,...args);assert.equal(result.status,0,result.stderr);return result;}
test('typed read commands keep canonical keyword pagination, optional offline fallback, context and file evidence',async t=>{
  const cwd=await fs.mkdtemp(path.join(os.tmpdir(),'cli read typed '));t.after(()=>fs.rm(cwd,{recursive:true,force:true}));
  ok(cwd,'init','--name','Read','--key','READ');
  const p=await openProject({cwd});
  const ticket=await p.tickets.create({title:'Navigation controller',description:'x'.repeat(5000),files:['src/nav.ts']});
  await p.tickets.create({title:'Other navigation'});
  const page=JSON.parse(ok(cwd,'search','navigation','--type','ticket','--limit','1','--format','json').stdout);
  assert.deepEqual(page,await p.searchPage('navigation',{types:['ticket'],limit:1,offset:0}));
  const hybrid=JSON.parse(ok(cwd,'search','navigation','--mode','hybrid','--format','json').stdout);
  assert.equal(hybrid.mode,'keyword');assert.equal(hybrid.hits.length,2);assert.ok(hybrid.fallbackReason);
  const index=JSON.parse(ok(cwd,'index','--format','json').stdout);assert.equal(index.available,false);
  assert.deepEqual(index,JSON.parse(ok(cwd,'index','status','--format','json').stdout));
  const packet=ok(cwd,'context','READ-1','--budget','1400');assert.equal(JSON.parse(packet.stdout).truncated,true);assert.match(packet.stderr,/was cut to fit 1400 bytes/);
  const which=JSON.parse(ok(cwd,'which','src\\','--format','json').stdout);
  assert.deepEqual(which,[{id:ticket.id,key:'READ-1',title:ticket.title,status:'todo',planned:['src/nav.ts'],changed:[]}]);
  assert.match(ok(cwd,'which','nonexistent').stdout,/No ticket mentions/);
  assert.equal(ok(cwd,'validate').stdout,'Project is valid.\n');assert.match(ok(cwd,'check').stdout,/Design is consistent/);
  for(const args of [['search','nav','--type','invalid'],['search','nav','--mode','invalid'],['context','READ-1','--budget','bad']]){
    const r=run(cwd,...args);assert.notEqual(r.status,0);assert.ok(JSON.parse(r.stderr).error);
  }
  // Deliberately corrupt a persisted ticket, not the config: validate should report failure with JSON.
  const file=path.join(cwd,'.plan','tickets',ticket.id.slice(0,2),ticket.id+'.json');
  const record=JSON.parse(await fs.readFile(file,'utf8'));record.title=42;await fs.writeFile(file,JSON.stringify(record));
  const invalid=run(cwd,'validate','--format','json');assert.equal(invalid.status,1);assert.equal(JSON.parse(invalid.stdout).valid,false);
});
