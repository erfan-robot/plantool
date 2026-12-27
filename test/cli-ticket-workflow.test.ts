import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ticketCommand } from '../src/cli-ticket-workflow.ts';
import { createCliOutput } from '../src/cli-output.ts';
import { openProject } from '../src/project.ts';
const bin=fileURLToPath(new URL('../bin/plantool.js',import.meta.url));
function run(cwd:string,...args:string[]){return spawnSync(process.execPath,['run','--no-config','--no-lock','--no-npm','--no-remote','--allow-read','--allow-write','--allow-env','--allow-sys','--allow-run=git',bin,...args],{cwd,encoding:'utf8',env:{...process.env,PLANTOOL_NO_REGISTER:'1',PLANTOOL_SIMILAR:'off',PLANTOOL_AGENT:'Dot'}});}
function ok(cwd:string,...args:string[]){const result=run(cwd,...args);assert.equal(result.status,0,result.stderr);return result;}
test('real Deno CLI typed ticket and agent workflow preserves JSON, checklist and lease behavior',async t=>{
  const cwd=await fs.mkdtemp(path.join(os.tmpdir(),'cli ticket workflow '));t.after(()=>fs.rm(cwd,{recursive:true,force:true}));
  ok(cwd,'init','--name','Workflow','--key','WF');
  const create=JSON.parse(ok(cwd,'ticket','create','--title','Old','--title','First','--accept','First check','--todo','First step','--format','json').stdout);
  assert.equal(create.key,'WF-1');assert.equal(create.title,'First');
  ok(cwd,'ticket','create','--title','Second','--blocked-by','WF-1','--format','json');
  ok(cwd,'ticket','update','WF-1','--add-accept','Second check','--add-todo','Second step');
  assert.match(ok(cwd,'ticket','todo','WF-1','1').stdout,/\[x\] 1\. First step/);
  assert.match(ok(cwd,'ticket','todo','WF-1','1','--text','New step').stdout,/\[x\] 1\. New step/);
  assert.match(ok(cwd,'ticket','check','WF-1','2').stdout,/\[x\] 2\. Second check/);
  assert.deepEqual(JSON.parse(ok(cwd,'next','--format','json').stdout).map((r:{key:string})=>r.key),['WF-1']);
  const claim=JSON.parse(ok(cwd,'claim','WF-1','--agent','Dot','--lease','30','--format','json').stdout);
  assert.equal(claim.assignee.agent,'Dot');
  const foreign=run(cwd,'release','WF-1','--agent','Other');assert.notEqual(foreign.status,0);
  ok(cwd,'release','WF-1','--agent','Dot');
  ok(cwd,'claim','WF-1','--agent','Dot');
  const done=JSON.parse(ok(cwd,'done','WF-1','--agent','Dot','--note','Finished','--verified','tests','--changed','a.ts,b.ts','--format','json').stdout);
  assert.equal(done.ticket.status,'done');assert.deepEqual(done.ticket.outcome.changedFiles,['a.ts','b.ts']);assert.equal(done.ticket.outcome.verifiedBy,'tests');
  assert.deepEqual(JSON.parse(ok(cwd,'next','--format','json').stdout).map((r:{key:string})=>r.key),['WF-2']);
});
test('malformed scalar flags and ticket enums fail before mutation instead of silently coercing',async t=>{
  const cwd=await fs.mkdtemp(path.join(os.tmpdir(),'cli invalid args '));t.after(()=>fs.rm(cwd,{recursive:true,force:true}));
  ok(cwd,'init','--name','Invalid','--key','INV');
  const made=JSON.parse(ok(cwd,'ticket','create','--title','Target','--todo','Step','--format','json').stdout);
  for(const args of [
    ['ticket','create','--title','Bad','--kind','unknown'],
    ['ticket','create','--title','Bad','--priority','weird'],
    ['ticket','update','INV-1','--title','Changed','--priority','weird'],
    ['ticket','todo','INV-1','1','--text','a','--text','b'],
    ['claim','INV-1','--agent','One','--agent','Two'],
    ['claim','INV-1','--lease','bad'],
  ]){
    const r=run(cwd,...args);assert.equal(r.status,1,`${args}: ${r.stderr}`);assert.equal(JSON.parse(r.stderr).code,'VALIDATION');
  }
  const shown=JSON.parse(ok(cwd,'ticket','show',made.key,'--format','json').stdout);assert.deepEqual(shown,made);
  assert.equal(JSON.parse(ok(cwd,'ticket','list','--format','json').stdout).length,1);
});
test('read-modify-write CLI rejects stale checklist revision rather than overwriting another handle',async t=>{
  const cwd=await fs.mkdtemp(path.join(os.tmpdir(),'cli stale check '));t.after(()=>fs.rm(cwd,{recursive:true,force:true}));
  ok(cwd,'init','--name','Stale','--key','STA');
  const p=await openProject({cwd}),other=await openProject({cwd});
  const ticket=await p.tickets.create({title:'Work',todos:[{text:'original',met:false}]});
  const real=p.tickets.getVersioned.bind(p.tickets);
  const host={...p,tickets:{...p.tickets,getVersioned:async(id:string)=>{
    const snapshot=await real(id);await other.tickets.update(id,{todos:[{text:'newer',met:false}]});return snapshot;
  }}};
  await assert.rejects(ticketCommand(host,'todo',[ticket.id,'1'],createCliOutput(p.key,()=>{})),{code:'CONFLICT'});
  assert.deepEqual((await other.tickets.get(ticket.id)).todos,[{text:'newer',met:false}]);
});
