import test, {type TestContext} from 'node:test';
import {present} from './typed-fixtures.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { initProject, openProject, uuidv7 } from '../src/index.js';

async function project(t:TestContext) {
  const temp=await fs.mkdtemp(path.join(os.tmpdir(),'plantool validation '));
  t.after(()=>fs.rm(temp,{recursive:true,force:true}));
  // macOS temp paths may be /var aliases to /private/var; the spawned CLI's
  // physical cwd is canonical. Supply the same path to the API fixture.
  const cwd=await fs.realpath(temp);
  await initProject({cwd,key:'VAL'});
  return openProject({cwd,cache:true});
}
import type {Project} from '../src/project-api-types.ts';
const fileOf=(p:Project,folder:string,id:string,ext='.json')=>path.join(p.dir,folder,id.slice(0,2),id+ext);
const set=async(p:Project,folder:string,record:{id:string;[key:string]:unknown})=>{const file=fileOf(p,folder,record.id);await fs.mkdir(path.dirname(file),{recursive:true});await fs.writeFile(file,JSON.stringify(record));};
test('validation collects malformed records without rewriting them or abandoning independent checks',async t=>{
  const p=await project(t),a=await p.tickets.create({title:'A'}),b=await p.tickets.create({title:'B'}),c=await p.tickets.create({title:'C'}),d=await p.tickets.create({title:'D'});
  const comment=await p.comments.add(d.id,{body:'Good'});
  const doc=await p.documents.create('goals',{title:'Broken header'});
  const doc2=await p.documents.create('goals',{title:'Another broken header'});
  await p.validate();
  await fs.writeFile(fileOf(p,'tickets',a.id),'{ broken');
  await fs.writeFile(fileOf(p,'tickets',b.id),JSON.stringify({...b,id:uuidv7()}));
  await set(p,'tickets',{...c,codePlan:{implements:{component:42}}});
  await set(p,'comments',{...comment,body:17});
  await fs.writeFile(fileOf(p,'goals',doc.id,'.md'),'broken header');
  await fs.writeFile(fileOf(p,'goals',doc2.id,'.md'),'broken too');
  const result=await p.validate();
  assert.equal(result.valid,false);
  for(const id of [a.id,b.id,c.id,comment.id,doc.id,doc2.id])assert.ok(result.errors.some(e=>e.includes(id)),id);
  assert.equal(result.counts.tickets,2);
  assert.equal(await fs.readFile(fileOf(p,'tickets',a.id),'utf8'),'{ broken');
  assert.equal(result.errors.some(e=>e.includes('Missing parent')),false);
  const cli=fileURLToPath(new URL('../bin/plantool.js',import.meta.url));
  const run=spawnSync(process.execPath,[cli,'validate','--format','json'],{cwd:p.root,encoding:'utf8'});
  assert.equal(run.status,1,run.stderr);
  assert.deepEqual(JSON.parse(run.stdout).errors,result.errors);
});
test('validation still reports parent and blocking cycles, dangling links and legacy numbering/completion warnings',async t=>{
  const p=await project(t),a=await p.tickets.create({title:'A'}),b=await p.tickets.create({title:'B'}),c=await p.tickets.create({title:'C'});
  const r=await p.relations.add(a.id,b.id,'blocks');
  const comment=await p.comments.add(c.id,{body:'Note'});
  const missing=uuidv7();
  await set(p,'tickets',{...a,parentId:b.id});
  await set(p,'tickets',{...b,parentId:a.id,number:a.number,status:'done'});
  const legacy={...c};delete legacy.number;await set(p,'tickets',legacy);
  await set(p,'relationships',{...r,id:uuidv7(),sourceId:b.id,targetId:a.id});
  await set(p,'relationships',{...r,id:uuidv7(),sourceId:c.id,targetId:missing});
  await set(p,'comments',{...comment,ticketId:missing});
  const v=await p.validate();
  assert.equal(v.valid,false);
  for(const part of ['Parent cycle','Blocking dependency cycle','Dangling relationship','refers to missing ticket'])assert.ok(v.errors.some(e=>e.includes(part)),part);
  for(const part of ['run plantool keys renumber','done without completedAt','no number yet'])assert.ok(v.warnings.some(e=>e.includes(part)),part);
});
