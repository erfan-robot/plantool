import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { openProject } from '../src/project.ts';
const bin=fileURLToPath(new URL('../bin/plantool.js',import.meta.url));
function run(cwd:string,...args:string[]){return spawnSync(process.execPath,['run','--no-config','--no-lock','--no-npm','--no-remote','--allow-read','--allow-write','--allow-env','--allow-sys','--allow-run=git',bin,...args],{cwd,encoding:'utf8',env:{...process.env,PLANTOOL_NO_REGISTER:'1',PLANTOOL_SIMILAR:'off'}});}
function ok(cwd:string,...args:string[]){const result=run(cwd,...args);assert.equal(result.status,0,result.stderr);return result;}
test('typed roadmap CLI matches canonical projections for pagination, cross-root edges and completion dry-run',async t=>{
  const cwd=await fs.mkdtemp(path.join(os.tmpdir(),'cli roadmap typed '));t.after(()=>fs.rm(cwd,{recursive:true,force:true}));
  ok(cwd,'init','--name','Roadmap','--key','RM');
  const p=await openProject({cwd});
  const parent=await p.tickets.create({title:'Parent'}),child=await p.tickets.create({title:'Child',parentId:parent.id}),external=await p.tickets.create({title:'External'});
  await p.relations.add(external.id,child.id,'blocks');
  const page=JSON.parse(ok(cwd,'tree','RM-1','--fields','plan','--limit','1','--format','json').stdout);
  assert.deepEqual(page,await p.roadmap.structure(parent.id,{fields:'plan',maxDepth:Infinity,limit:1,offset:0,ready:false,blocked:false}));
  const next=JSON.parse(ok(cwd,'tree','RM-1','--fields','plan','--limit','1','--offset','1','--snapshot',page.snapshot,'--format','json').stdout);
  assert.equal(next.items[0].id,child.id);
  const deps=JSON.parse(ok(cwd,'deps','--root','RM-1','--format','json').stdout);
  assert.deepEqual(deps,await p.deps({root:parent.id,includeFinished:false,limit:200}));
  assert.match(ok(cwd,'deps','--root','RM-1').stdout,/Child ← RM-3 External \[context\] \[blocks\]/);
  assert.deepEqual(JSON.parse(ok(cwd,'graph','--format','json').stdout),await p.relationGraph({limit:200}));
  await p.finish(external.id,{note:'Done'});
  assert.deepEqual(JSON.parse(ok(cwd,'timeline','--order','desc','--format','json').stdout),await p.timeline({order:'desc',limit:50,offset:0}));
  const before=await p.tickets.get(external.id);
  assert.deepEqual(JSON.parse(ok(cwd,'roadmap','backfill-completion','--dry-run','--format','json').stdout),await p.roadmap.backfillCompletion({dryRun:true}));
  assert.deepEqual(await p.tickets.get(external.id),before);
  for(const args of [['tree','--fields','bad'],['timeline','--order','bad'],['graph','--unknown','foo'],['deps','--limit','bad']]){
    const r=run(cwd,...args);assert.notEqual(r.status,0);assert.ok(JSON.parse(r.stderr).error);
  }
  await p.tickets.update(child.id,{title:'Changed child'});
  const stale=run(cwd,'tree','RM-1','--fields','plan','--limit','1','--offset','1','--snapshot',page.snapshot,'--format','json');
  assert.equal(stale.status,1);assert.equal(JSON.parse(stale.stderr).code,'STALE_ROADMAP');
});
