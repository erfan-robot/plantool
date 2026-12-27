import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { initProject, openProject } from '../src/index.js';
import { decisionReasons, parseCriteria, validatePlanningFields, type DecisionMetadata } from '../src/decision-model.ts';

test('decision criteria and option scores reject malformed fields with domain errors',()=>{
  const criterion={id:'speed',name:'Speed',weight:2};
  for(const payload of [
    {decision:{criteria:[null]}}, {decision:{criteria:[{...criterion,weight:Infinity}]}},
    {decision:{criteria:[{...criterion,weight:true}]}}, {decision:{criteria:[criterion,criterion]}},
    {decision:{owner:'robot'}}, {decision:{decideBy:1}},
    {decision:{cancelled:'no'}}, {decision:{recommendation:{option:'a'}}},
    {option:{scores:null}}, {option:{scores:{speed:'4'}}},
    {option:{scores:{speed:6}}}, {option:{pros:[null]}}
  ]) assert.throws(()=>validatePlanningFields(payload),{code:'VALIDATION'});
  const legacy={decision:{criteria:[{...criterion,weight:'2'}],vendor:{kept:true}},option:{scores:{speed:0}}};
  const source=structuredClone(legacy);
  validatePlanningFields(legacy);
  assert.deepEqual(legacy,source);
  assert.deepEqual(parseCriteria('Speed:3, Team knowledge:2.5'),[{id:'speed',name:'Speed',weight:3},{id:'team-knowledge',name:'Team knowledge',weight:2.5}]);
  for(const value of ['Speed:0','Speed:1, speed:2','A\nB']) assert.throws(()=>parseCriteria(value),{code:'VALIDATION'});
});

test('decision readiness retains human and evaluation rules and terminates on malformed parent cycles',()=>{
  const d={id:'d',parentId:null,kind:'decision' as const,title:'Framework',decision:{owner:'human'} as DecisionMetadata};
  const o={id:'o',parentId:d.id,kind:'option' as const,title:'A'};
  const task={id:'t',parentId:o.id,kind:'task' as const,title:'Build'};
  const g={byId:new Map([d,o,task].map(x=>[x.id,x]))};
  assert.match(decisionReasons(g,d)[0],/person/);
  assert.match(decisionReasons(g,o)[0],/options are answers/);
  assert.match(decisionReasons(g,task)[0],/waits for the decision/);
  assert.deepEqual(decisionReasons(g,{...task,evaluation:true}),[]);
  d.decision.chosen=o.id;
  assert.deepEqual(decisionReasons(g,task),[]);
  const a={id:'a',parentId:'b',kind:'task' as const,title:'A'},b={id:'b',parentId:'a',kind:'task' as const,title:'B'};
  assert.deepEqual(decisionReasons({byId:new Map([['a',a],['b',b]])},a),[]);
});

test('ticket validation and project diagnostics share the canonical model without changing legacy metadata',async t=>{
  const cwd=await fs.mkdtemp(path.join(os.tmpdir(),'plantool decision model '));
  t.after(()=>fs.rm(cwd,{recursive:true,force:true}));
  await initProject({cwd,key:'DM'});
  const p=await openProject({cwd});
  const {decision:d}=await p.decisions.ask('Which?',{criteria:'Speed:2'});
  await assert.rejects(()=>p.tickets.update(d.id,{decision:{criteria:[null]} as unknown as DecisionMetadata}) /* deliberately malformed runtime input */,{code:'VALIDATION'});
  const legacy={...d.decision,criteria:[{id:'speed',name:'Speed',weight:'2'}],vendor:{keep:true}};
  await p.tickets.update(d.id,{decision:legacy});
  assert.deepEqual((await p.tickets.get(d.id)).decision,legacy);
  assert.equal((await p.validate()).valid,true);
  const file=path.join(p.dir,'tickets',d.id.slice(0,2),d.id+'.json');
  const current=JSON.parse(await fs.readFile(file,'utf8'));
  await fs.writeFile(file,JSON.stringify({...current,decision:{criteria:[null]}}));
  const result=await p.validate();
  assert.equal(result.valid,false);
  assert.ok(result.errors.some(e=>e.includes(d.id)&&e.includes('decision.criteria')));
});

test('decision recovery metadata validates ids, exact status scalars, revisions and unique writes',()=>{
  const id='01a2b4e4-4024-79ae-a835-d047e5981f05';
  const write={id,before:'todo',after:'cancelled',revision:'a'.repeat(64)};
  const marker={operation:'decide',option:id,startedAt:'2026-12-27T00:00:00Z',writes:[write]};
  validatePlanningFields({decision:{pendingTransition:marker}});
  for(const cursor of [{...marker,operation:'other'},{...marker,option:'bad'},{...marker,writes:[write,write]},{...marker,writes:[{...write,after:['done']}]},{...marker,writes:[{...write,revision:'bad'}]}]){
    assert.throws(()=>validatePlanningFields({decision:{pendingTransition:cursor}}),{code:'VALIDATION'});
  }
});
