import test, {type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { initProject, openProject } from '../src/index.js';

import {present,malformed} from './typed-fixtures.ts';
async function project(t:TestContext) {
  const cwd=await fs.mkdtemp(path.join(os.tmpdir(),'plantool typed decision '));
  t.after(()=>fs.rm(cwd,{recursive:true,force:true}));
  await initProject({cwd,key:'DEC'});
  return openProject({cwd,cache:true});
}

test('bad decision input is rejected before creating records; numeric CLI scores and legacy weights work',async t=>{
  const p=await project(t);
  for(const input of [{options:[null]},{criteria:[] ,options:['Good',{title:'Bad',scores:null}]},{blocks:['missing']},{criteria:null},{owner:'other'}]){
    await assert.rejects(()=>p.decisions.ask('Invalid',malformed<Parameters<typeof p.decisions.ask>[1]>(input)));
    assert.equal((await p.tickets.list()).length,0);
  }
  const {decision:d,options:[a,b]}=await p.decisions.ask('Which?',{options:['A','B'],criteria:[{id:'speed',name:'Speed',weight:'2'},{id:'cost',name:'Cost',weight:1}]});
  for(const value of [null,true,'',{},Infinity,6,Symbol('bad')]) await assert.rejects(()=>p.decisions.score(a.id,{speed:malformed<string|number>(value)}),{code:'VALIDATION'});
  await assert.rejects(()=>p.decisions.score(a.id,malformed<Parameters<typeof p.decisions.score>[1]>(null)),{code:'VALIDATION'});
  await assert.rejects(()=>p.decisions.recommend(d.id,b.id,{why:malformed<string>(42)}),{code:'VALIDATION'});
  await p.decisions.score(a.id,{speed:'4',cost:5});
  const e=await p.decisions.evaluate(d.id);
  assert.equal(present(e.options.find(x=>x.id===a.id)).score,0.867);
  assert.equal(present(e.suggested).option,a.id);
  assert.equal(e.criteria[0].weight,'2');
  await p.decisions.recommend(d.id,b.id,{why:'Alternative',by:'bot'});
  assert.equal((await p.decisions.evaluate(d.id)).chosen,null);
});

test('same-checkout concurrent scores merge and concurrent choices have one winner',async t=>{
  const p=await project(t),q=await openProject({cwd:p.root,cache:true});
  const {decision:d,options:[a,b]}=await p.decisions.ask('Select',{criteria:'Speed:2, Cost:1',options:['A','B']});
  await Promise.all([p.decisions.score(a.id,{speed:4}),q.decisions.score(a.id,{cost:3})]);
  assert.deepEqual(present((await p.tickets.get(a.id)).option).scores,{speed:4,cost:3});
  const outcomes=await Promise.allSettled([p.decisions.decide(d.id,a.id,{why:'A',by:'bot'}),q.decisions.decide(d.id,b.id,{why:'B',by:'bot'})]);
  assert.equal(outcomes.filter(x=>x.status==='fulfilled').length,1);
  assert.equal(present(outcomes.find(x=>x.status==='rejected')).reason.code,'CONFLICT');
  const final=await p.decisions.evaluate(d.id);
  assert.equal(final.options.filter(x=>x.chosen).length,1);
  assert.equal(present(final.options.find(x=>x.chosen)).status,'done');
  assert.equal(present(final.options.find(x=>!x.chosen)).status,'cancelled');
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
  assert.equal(present((await p.decisions.evaluate(d.id)).recommendation).option,b.id);
  assert.equal((await p.validate()).valid,true);
});

test('interrupted choice persists recovery marker, blocks affected Next and supports selective Git recovery',async t=>{
  const p=await project(t);
  const {decision:d,options:[a,b]}=await p.decisions.ask('Choose safely',{options:['A','B']});
  const buildA=await p.tickets.create({title:'Build A',parentId:a.id});
  const buildB=await p.tickets.create({title:'Build B',parentId:b.id});
  const outside=await p.tickets.create({title:'Unrelated work'});
  const downstream=await p.tickets.create({title:'Depends on choice'});
  await p.relations.add(d.id,downstream.id,'blocks');
  const {spawnSync}=await import('node:child_process');
  const git=(...args:string[])=>{const r=spawnSync('git',['-C',p.root,...args],{encoding:'utf8'});assert.equal(r.status,0,r.stderr);return r.stdout};
  git('init','--quiet');git('add','.plan');git('-c','user.name=Test','-c','user.email=test@example.invalid','commit','-qm','Before decision');
  const original=p.tickets.update;
  p.tickets.update=async(id,patch,opts)=>{
    if(id===buildB.id&&patch.status==='cancelled')throw new Error('injected child write failure');
    return original(id,patch,opts);
  };
  await assert.rejects(()=>p.decisions.decide(d.id,a.id,{why:'Test'}),/injected child write failure/);
  p.tickets.update=original;
  const fresh=await openProject({cwd:p.root,cache:true});
  const marker=present(present((await fresh.tickets.get(d.id)).decision).pendingTransition);
  assert.equal(marker.operation,'decide');assert.equal(marker.option,a.id);
  assert.deepEqual(marker.writes.map(w=>[w.id,w.before,w.after]),[[b.id,'todo','cancelled'],[buildB.id,'todo','cancelled']]);
  assert.equal((await fresh.tickets.get(b.id)).status,'cancelled');
  assert.equal((await fresh.tickets.get(buildB.id)).status,'todo');
  const validation=await fresh.validate();assert.equal(validation.valid,false);assert.ok(validation.errors.some(x=>x.includes('decision transition')));
  const ready=(await fresh.next({limit:Infinity})).map(x=>x.id);
  assert.ok(ready.includes(outside.id));assert.ok(!ready.includes(buildA.id)&&!ready.includes(buildB.id)&&!ready.includes(downstream.id));
  await assert.rejects(()=>fresh.decisions.decide(d.id,a.id,{why:'Retry'}),{code:'CONFLICT'});
  await fresh.tickets.update(outside.id,{description:'Preserve unrelated work'});
  // Only restore the inspected affected decision and child files from the
  // known pre-operation Git commit, not the full project.
  const rel=(id:string)=>'.plan/tickets/'+id.slice(0,2)+'/'+id+'.json';
  git('restore','--source=HEAD','--',rel(d.id),rel(b.id),rel(buildB.id));
  const recovered=await openProject({cwd:p.root,cache:true});
  assert.equal((await recovered.validate()).valid,true);
  assert.equal((await recovered.tickets.get(outside.id)).description,'Preserve unrelated work');
  const outcome=await recovered.decisions.decide(d.id,a.id,{why:'Reviewed retry'});
  assert.equal(outcome.chosen,a.id);assert.equal(present((await recovered.tickets.get(d.id)).decision).pendingTransition,undefined);
});

test('generic child edit is preserved by optimistic transition revisions, and interrupted reopen blocks dependents',async t=>{
  const p=await project(t), q=await openProject({cwd:p.root,cache:true});
  const {decision:d,options:[a,b]}=await p.decisions.ask('Choose safely',{options:['A','B']});
  const buildB=await p.tickets.create({title:'Build B',parentId:b.id});
  const original=p.tickets.update;
  p.tickets.update=async(id,patch,opts)=>{
    if(id===buildB.id&&patch.status==='cancelled') await q.tickets.update(id,{status:'in_progress',description:'Concurrent work'});
    return original(id,patch,opts);
  };
  await assert.rejects(()=>p.decisions.decide(d.id,a.id,{why:'Test'}),{code:'CONFLICT'});
  p.tickets.update=original;
  assert.equal((await q.tickets.get(buildB.id)).status,'in_progress');
  assert.equal((await q.tickets.get(buildB.id)).description,'Concurrent work');
  assert.equal(present(present((await q.tickets.get(d.id)).decision).pendingTransition).operation,'decide');
  assert.equal((await q.validate()).valid,false);

  const {decision:e,options:[x,y]}=await p.decisions.ask('Reopen safely',{options:['X','Y']});
  const other=await p.tickets.create({title:'Build Y',parentId:y.id});
  const downstream=await p.tickets.create({title:'After E'});
  await p.relations.add(e.id,downstream.id,'blocks');
  await p.decisions.decide(e.id,x.id,{why:'Test'});
  assert.ok((await p.next({limit:Infinity})).some(r=>r.id===downstream.id));
  p.tickets.update=async(id,patch,opts)=>{
    if(id===other.id&&patch.status==='todo')throw new Error('injected reopen write failure');
    return original(id,patch,opts);
  };
  await assert.rejects(()=>p.decisions.reopen(e.id),/injected reopen write failure/);
  p.tickets.update=original;
  assert.equal(present(present((await q.tickets.get(e.id)).decision).pendingTransition).operation,'reopen');
  assert.equal((await q.tickets.get(e.id)).status,'done');
  assert.ok(!(await q.next({limit:Infinity})).some(r=>r.id===downstream.id||r.id===other.id));
  await assert.rejects(()=>q.decisions.reopen(e.id),{code:'CONFLICT'});
});

test('failed final decision write preserves marker and concurrent parent edit',async t=>{
  const p=await project(t),q=await openProject({cwd:p.root,cache:true});
  const {decision:d,options:[a,b]}=await p.decisions.ask('Choose safely',{options:['A','B']});
  const original=p.tickets.update;
  p.tickets.update=async(id,patch,opts)=>{
    if(id===d.id&&patch.status==='done')await q.tickets.update(d.id,{description:'Concurrent parent edit'});
    return original(id,patch,opts);
  };
  await assert.rejects(()=>p.decisions.decide(d.id,a.id,{why:'Test'}),{code:'CONFLICT'});
  p.tickets.update=original;
  const stored=await q.tickets.get(d.id);
  assert.equal(stored.description,'Concurrent parent edit');
  assert.equal(present(stored.decision).chosen,null);
  assert.equal(present(present(stored.decision).pendingTransition).option,a.id);
  assert.equal((await q.tickets.get(b.id)).status,'cancelled');
  assert.equal((await q.tickets.get(a.id)).status,'done');
  assert.equal((await q.validate()).valid,false);
});
