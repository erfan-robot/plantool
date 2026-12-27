import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { buildWorkGraph, readinessOf, type ProviderEdge } from '../src/work-graph.ts';
import { initProject, openProject } from '../src/index.ts';

import type {Ticket} from '../src/planning-types.ts';
import {graphTicket,graphEdge as relation,present} from './typed-fixtures.ts';
const row=(id:string,parentId:string|null=null,status='todo',extension:Partial<Ticket>={})=>graphTicket(id,{parentId,status,...extension});
const design=(providerEdges:ProviderEdge[]=[])=>({providerEdges,names:new Map<string,string>()});
test('typed work graph preserves edge order, provider deduplication and cached root-first inherited reasons',()=>{
  const root=row('root',null,'in_planning'),parent=row('parent','root','cancelled'),child=row('child','parent');
  const a=row('a'),b=row('b'),c=row('c'),d=row('d',null,'done');
  const g=buildWorkGraph([root,parent,child,a,b,c,d],[relation('a','root'),relation('b','child'),relation('a','child'),relation('d','child'),relation('c','child','relates_to')],design([{sourceId:'b',targetId:'child',component:'comp',stage:'full'}]));
  assert.deepEqual(g.ancestors('child').map(t=>t.id),['parent','root']);
  assert.deepEqual(g.descendants('root').map(t=>t.id),['parent','child']);
  const expected=['blocked by a','waits for provider ticket(s) b','ancestor root is in planning','ancestor root is blocked by a','ancestor parent is cancelled'];
  const first=readinessOf(g,child,1);
  assert.deepEqual(first,{ready:false,reasons:expected,openChildren:[],blockers:['b','a']});
  readinessOf(g,parent,1);
  assert.deepEqual(readinessOf(g,child,1).reasons,expected);
  // A fresh returned reasons array cannot corrupt the cache.
  first.reasons.push('external mutation');
  assert.deepEqual(readinessOf(g,child,1).reasons,expected);
  assert.equal(g.explicitEdges.length,4);
});
test('long hierarchies remain iterative and corrupt cycles make affected tickets ineligible',()=>{
  const tickets=Array.from({length:12000},(_,i)=>row('n'+i,i?'n'+(i-1):null));
  const graph=buildWorkGraph(tickets,[],design());
  assert.equal(graph.descendants('n0').length,11999);
  assert.equal(graph.ancestors('n11999').length,11999);
  assert.equal(readinessOf(graph,present(tickets.at(-1)),1).ready,true);
  tickets[0]={...tickets[0],parentId:'n1'};
  const corrupt=buildWorkGraph(tickets,[],design());
  assert.equal(corrupt.invalidAncestry.size,12000);
  assert.match(readinessOf(corrupt,present(tickets.at(-1)),1).reasons.join('; '),/parent cycle detected/);
  assert.throws(()=>corrupt.descendants('n0'),{code:'CYCLE'});
});
test('persisted parent cycle is diagnosed and a cyclic descendant is not selected by Next',async t=>{
  const cwd=await fs.mkdtemp(path.join(os.tmpdir(),'plantool graph cycle '));t.after(()=>fs.rm(cwd,{recursive:true,force:true}));
  await initProject({cwd,key:'GRA'});
  const p=await openProject({cwd,cache:true});
  const a=await p.tickets.create({title:'A'}),b=await p.tickets.create({title:'B',parentId:a.id}),c=await p.tickets.create({title:'C',parentId:b.id}),ok=await p.tickets.create({title:'Independent'});
  const file=path.join(p.dir,'tickets',a.id.slice(0,2),a.id+'.json');
  await fs.writeFile(file,JSON.stringify({...a,parentId:b.id}));
  const status=await p.tickets.readiness(c.id);
  assert.equal(status.ready,false);assert.ok(status.reasons.includes('parent cycle detected'));
  assert.deepEqual((await p.next()).map(r=>r.id),[ok.id]);
  assert.equal((await p.validate()).valid,false);
});
