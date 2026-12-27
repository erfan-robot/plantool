import test, {type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { initProject, openProject, uuidv7 } from '../src/index.js';
import { wouldBlockCycle, blockingCycleNodes } from '../src/comment-relation-api.ts';

async function project(t:TestContext) {
  const cwd=await fs.mkdtemp(path.join(os.tmpdir(),'plantool comment relation '));
  t.after(()=>fs.rm(cwd,{recursive:true,force:true}));
  await initProject({cwd,key:'LINK'});
  return openProject({cwd,cache:true});
}
import type {Project} from '../src/project-api-types.ts';
import {present,malformed} from './typed-fixtures.ts';
const fileOf=(p:Project,folder:string,id:string)=>path.join(p.dir,folder,id.slice(0,2),id+'.json');

test('comment boundaries reject malformed input, resolve keys and retain legacy data',async t=>{
  const p=await project(t),a=await p.tickets.create({title:'A'});
  for(const input of [null,[],{body:42},{body:' '},{body:'x',author:{name:'A'}}]){
    await assert.rejects(()=>p.comments.add(a.id,malformed<Parameters<typeof p.comments.add>[1]>(input)),{code:'VALIDATION'});
  }
  await assert.rejects(()=>p.comments.add(uuidv7(),{body:'Missing ticket'}),{code:'NOT_FOUND'});
  await assert.rejects(()=>p.comments.list(malformed<string>(42)),{code:'VALIDATION'});
  assert.equal((await p.comments.list()).length,0);
  const c=await p.comments.add('LINK-1',{body:' Note \n',author:'Agent'});
  assert.equal(c.ticketId,a.id);
  assert.equal(c.body,' Note \n');
  assert.equal((await p.comments.list('link-1'))[0].id,c.id);
  const file=fileOf(p,'comments',c.id);
  const legacy={...c,vendor:{keep:true}};delete legacy.author;
  await fs.writeFile(file,JSON.stringify(legacy));
  assert.deepEqual((await p.comments.list(a.id))[0].vendor,{keep:true});
  await fs.writeFile(file,JSON.stringify({...legacy,ticketId:uuidv7()}));
  assert.equal((await p.comments.list()).length,1,'dangling legacy record remains visible');
  assert.equal((await p.validate()).valid,false);
  await fs.writeFile(file,JSON.stringify({...legacy,body:12}));
  await assert.rejects(()=>p.comments.list(),{code:'VALIDATION'});
});

test('same-checkout concurrent duplicate and opposite blocking edges are serialized', async t=>{
  const p=await project(t),q=await openProject({cwd:p.root,cache:true});
  const a=await p.tickets.create({title:'A'}),b=await p.tickets.create({title:'B'});
  for(const args of [[a.id,a.id,'blocks'],[a.id,b.id,'depends'],[{},b.id,'blocks']]){
    await assert.rejects(()=>p.relations.add(...malformed<Parameters<typeof p.relations.add>>(args)),{code:'VALIDATION'});
  }
  await assert.rejects(()=>p.relations.add(a.id,uuidv7(),'blocks'),{code:'NOT_FOUND'});
  const both=await Promise.allSettled([p.relations.add('LINK-1','LINK-2','blocks'),q.relations.add(a.id,b.id,'blocks')]);
  assert.equal(both.filter(x=>x.status==='fulfilled').length,1);
  assert.equal(present(both.find(x=>x.status==='rejected')).reason.code,'DUPLICATE_RELATION');
  const first=(await p.relations.list('LINK-1'))[0];
  await p.relations.remove(first.id);
  const opposite=await Promise.allSettled([p.relations.add(a.id,b.id,'blocks'),q.relations.add(b.id,a.id,'blocks')]);
  assert.equal(opposite.filter(x=>x.status==='fulfilled').length,1);
  assert.equal(present(opposite.find(x=>x.status==='rejected')).reason.code,'CYCLE');
  assert.equal((await p.validate()).valid,true);
  const edge=(await p.relations.list())[0],file=fileOf(p,'relationships',edge.id);
  await fs.writeFile(file,JSON.stringify({...edge,targetId:uuidv7(),legacyExtra:true}));
  assert.equal((await p.relations.list())[0].legacyExtra,true);
  assert.equal((await p.validate()).valid,false);
  await p.relations.remove(edge.id);
  await assert.rejects(()=>p.relations.remove(edge.id),{code:'NOT_FOUND'});
});

test('iterative blocking cycle checks handle long paths and ignore non-blocking edges',()=>{
  const edges=Array.from({length:10000},(_,i)=>({sourceId:'n'+i,targetId:'n'+(i+1),type:'blocks'}));
  edges.push({sourceId:'n10000',targetId:'n0',type:'relates_to'});
  assert.equal(wouldBlockCycle(edges,'n10000','n0'),true);
  assert.equal(wouldBlockCycle(edges,'n0','n10000'),false);
  assert.equal(blockingCycleNodes(edges).size,0);
  edges.push({sourceId:'n10000',targetId:'n0',type:'blocks'});
  assert.ok(blockingCycleNodes(edges).has('n0'));
  assert.ok(blockingCycleNodes(edges).has('n10000'));
});
