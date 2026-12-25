import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { initProject, openProject } from '../src/index.js';

async function project(t) {
  const cwd=await fs.mkdtemp(path.join(os.tmpdir(),'plantool typed decision '));
  t.after(()=>fs.rm(cwd,{recursive:true,force:true}));
  await initProject({cwd,key:'DEC'});
  return openProject({cwd,cache:true});
}

test('bad decision input is rejected before creating records; numeric CLI scores and legacy weights work',async t=>{
  const p=await project(t);
  for(const input of [{options:[null]},{criteria:[] ,options:['Good',{title:'Bad',scores:null}]},{blocks:['missing']},{criteria:null},{owner:'other'}]){
    await assert.rejects(()=>p.decisions.ask('Invalid',input));
    assert.equal((await p.tickets.list()).length,0);
  }
  const {decision:d,options:[a,b]}=await p.decisions.ask('Which?',{options:['A','B'],criteria:[{id:'speed',name:'Speed',weight:'2'},{id:'cost',name:'Cost',weight:1}]});
  for(const value of [null,true,'',{},Infinity,6,Symbol('bad')]) await assert.rejects(()=>p.decisions.score(a.id,{speed:value}),{code:'VALIDATION'});
  await assert.rejects(()=>p.decisions.score(a.id,null),{code:'VALIDATION'});
  await assert.rejects(()=>p.decisions.recommend(d.id,b.id,{why:42}),{code:'VALIDATION'});
  await p.decisions.score(a.id,{speed:'4',cost:5});
  const e=await p.decisions.evaluate(d.id);
  assert.equal(e.options.find(x=>x.id===a.id).score,0.867);
  assert.equal(e.suggested.option,a.id);
  assert.equal(e.criteria[0].weight,'2');
  await p.decisions.recommend(d.id,b.id,{why:'Alternative',by:'bot'});
  assert.equal((await p.decisions.evaluate(d.id)).chosen,null);
});

test('same-checkout concurrent scores merge and concurrent choices have one winner',async t=>{
  const p=await project(t),q=await openProject({cwd:p.root,cache:true});
  const {decision:d,options:[a,b]}=await p.decisions.ask('Select',{criteria:'Speed:2, Cost:1',options:['A','B']});
  await Promise.all([p.decisions.score(a.id,{speed:4}),q.decisions.score(a.id,{cost:3})]);
  assert.deepEqual((await p.tickets.get(a.id)).option.scores,{speed:4,cost:3});
  const outcomes=await Promise.allSettled([p.decisions.decide(d.id,a.id,{why:'A',by:'bot'}),q.decisions.decide(d.id,b.id,{why:'B',by:'bot'})]);
  assert.equal(outcomes.filter(x=>x.status==='fulfilled').length,1);
  assert.equal(outcomes.find(x=>x.status==='rejected').reason.code,'CONFLICT');
  const final=await p.decisions.evaluate(d.id);
  assert.equal(final.options.filter(x=>x.chosen).length,1);
  assert.equal(final.options.find(x=>x.chosen).status,'done');
  assert.equal(final.options.find(x=>!x.chosen).status,'cancelled');
  await p.decisions.reopen(d.id,{by:'bot'});
  assert.equal((await p.decisions.evaluate(d.id)).chosen,null);
  assert.equal((await p.tickets.get(a.id)).status,'todo');
  assert.equal((await p.tickets.get(b.id)).status,'todo');
});

test('human choice, settlement, declined plan restoration and recommendation stay separate',async t=>{
  const p=await project(t);
  const {decision:d,options:[a,b]}=await p.decisions.ask('Human choice',{owner:'human',options:['A','B']});
  const work=await p.tickets.create({title:'Build A',parentId:a.id}),other=await p.tickets.create({title:'Build B',parentId:b.id});
  await p.decisions.recommend(d.id,b.id,{why:'Suggestion',by:'bot'});
  await assert.rejects(()=>p.decisions.decide(d.id,a.id,{why:'Guess',by:'bot'}),{code:'CONFLICT'});
  assert.equal((await p.tickets.get(other.id)).status,'todo');
  const chosen=await p.decisions.decide(d.id,a.id,{why:'Person approved',by:'human'});
  assert.deepEqual(chosen.activated.map(x=>x.id),[work.id]);
  assert.equal((await p.tickets.get(other.id)).status,'cancelled');
  await p.tickets.update(work.id,{status:'done'},{force:true});
  assert.equal((await p.tickets.get(a.id)).status,'done');
  await assert.rejects(()=>p.decisions.reopen(d.id,{by:'bot'}),{code:'CONFLICT'});
  await p.decisions.reopen(d.id,{by:'human'});
  assert.equal((await p.tickets.get(other.id)).status,'todo');
  assert.equal((await p.tickets.get(work.id)).status,'done');
  assert.equal((await p.decisions.evaluate(d.id)).recommendation.option,b.id);
  assert.equal((await p.validate()).valid,true);
});
