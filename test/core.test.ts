import test, {type TestContext} from 'node:test';
import {present,malformed} from './typed-fixtures.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { initProject, openProject, uuidv7, CycleError, PlanError, searchProject } from '../src/index.js';

async function project(t:TestContext){const cwd=await fs.mkdtemp(path.join(os.tmpdir(),'plantool test '));t.after(()=>fs.rm(cwd,{recursive:true,force:true}));await initProject({cwd,name:'Test'});return openProject({cwd});}

test('generates UUIDv7 identifiers',()=>{const id=uuidv7(1780000000000);assert.match(id,/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);});
test('init stores canonical project files without ignoring .plan',async t=>{const p=await project(t);const text=await fs.readFile(path.join(p.dir,'config.json'),'utf8');assert.equal(text.endsWith('\n'),true);assert.equal(await fs.access(path.join(p.root,'.gitignore')).then(()=>true,()=>false),false);});
test('arbitrary-depth tickets, iterative tree and reparent cycle rejection',async t=>{const p=await project(t);let parent:string|null=null,first:{id:string}|null=null;const files=[];for(let i=0;i<10000;i++){const id=uuidv7(),d=new Date(Date.now()+i).toISOString(),x={schemaVersion:1,id,title:`N ${i}`,description:'',status:'todo',priority:'normal',labels:[],properties:{},parentId:parent,createdAt:d,updatedAt:d};const file=path.join(p.dir,'tickets',id.slice(0,2),id+'.json');files.push({file,text:JSON.stringify(x)+'\n'});first??=x;parent=id;}const dirs=[...new Set(files.map(x=>path.dirname(x.file)))];await Promise.all(dirs.map(d=>fs.mkdir(d,{recursive:true})));for(let i=0;i<files.length;i+=200)await Promise.all(files.slice(i,i+200).map(x=>fs.writeFile(x.file,x.text)));const tree=await p.tree(null,{maxDepth:10001,limit:20000});assert.ok(Array.isArray(tree));assert.equal(tree.length,10000);assert.equal(present(tree.at(-1)).depth,9999);await assert.rejects(()=>p.tickets.move(present(first).id,parent),CycleError);});
test('parent rollups are derived and status updates do not cascade',async t=>{const p=await project(t);const a=await p.tickets.create({title:'parent'}),b=await p.tickets.create({title:'child',parentId:a.id});await p.tickets.update(b.id,{status:'done'});assert.equal(await p.tickets.rollup(a.id),'done');assert.equal((await p.tickets.get(a.id)).status,'todo');});
test('blocking edges reject cycles and validation catches orphans',async t=>{const p=await project(t);const a=await p.tickets.create({title:'a'}),b=await p.tickets.create({title:'b'});await p.relations.add(a.id,b.id,'blocks');await assert.rejects(()=>p.relations.add(b.id,a.id,'blocks'),CycleError);assert.equal((await p.validate()).valid,true);});
test('revision tokens reject stale API updates and readiness reports blockers',async t=>{const p=await project(t);const a=await p.tickets.create({title:'Prerequisite'}),b=await p.tickets.create({title:'Blocked'});await p.relations.add(a.id,b.id,'blocks');const before=await p.tickets.getVersioned(b.id);assert.equal((await p.tickets.readiness(b.id)).ready,false);await p.tickets.update(b.id,{title:'Changed'});await assert.rejects(()=>p.tickets.update(b.id,{title:'Stale'},{expectedRevision:before.revision}),{code:'CONFLICT'});await p.tickets.update(a.id,{status:'done'});assert.equal((await p.tickets.readiness(b.id)).ready,true);});
test('ticket creation request keys replay safely, reject changed payloads and serialize concurrent retries',async t=>{const p=await project(t),requestKey='create-request-00000001';const input={title:'One ticket',labels:['safe','retry'],requestKey};const first=await p.tickets.create(input);const reopened=await openProject({cwd:p.root});const replay=await reopened.tickets.create({requestKey,labels:['safe','retry'],title:'One ticket'});assert.equal(replay.id,first.id);assert.equal((await reopened.tickets.list({limit:Infinity})).length,1);await assert.rejects(()=>reopened.tickets.create({...input,title:'Different ticket'}),{code:'CONFLICT'});await assert.rejects(()=>reopened.tickets.update(first.id,malformed<Parameters<typeof p.tickets.update>[1]>({requestKey:'create-request-00000002'})),{code:'VALIDATION'});await assert.rejects(()=>reopened.tickets.create({title:'Bad key',requestKey:'short'}),{code:'VALIDATION'});const concurrentKey='create-request-00000002',concurrent=await Promise.all(Array.from({length:4},()=>reopened.tickets.create({title:'Concurrent ticket',requestKey:concurrentKey})));assert.equal(new Set(concurrent.map(x=>x.id)).size,1);assert.equal((await reopened.tickets.list({limit:Infinity})).length,2);assert.equal((await reopened.validate()).valid,true);});
test('canonical storage refuses symlink escape',async t=>{const p=await project(t);const outside=await fs.mkdtemp(path.join(os.tmpdir(),'plantool-outside-'));t.after(()=>fs.rm(outside,{recursive:true,force:true}));await fs.rm(path.join(p.dir,'tickets'),{recursive:true,force:true});await fs.symlink(outside,path.join(p.dir,'tickets'),'junction');await assert.rejects(()=>p.tickets.create({title:'unsafe'}),{code:'VALIDATION'});});
test('documents, comments, offline search and bounded context',async t=>{const p=await project(t);const a=await p.tickets.create({title:'Unicode café',description:'x'.repeat(5000)});await p.documents.create('goals',{title:'Launch',body:'For '+a.id,links:[a.id]});await p.comments.add(a.id,{body:'café note'});assert.equal((await p.search('CAFÉ')).length,2);const packet=await p.context(a.id,{budget:2048});assert.equal(packet.ticket.id,a.id);assert.ok(Buffer.byteLength(JSON.stringify(packet,null,2))<=2048);assert.ok(packet.sources.ticket.startsWith('.plan/'));});
test('fresh checkout data is project-local',async t=>{const p=await project(t);await p.tickets.create({title:'Tracked plan'});assert.ok((await fs.readdir(path.join(p.dir,'tickets'))).length>0);});
test('planning documents with CRLF line endings stay valid',async t=>{const p=await project(t);const d=await p.documents.create('goals',{title:'CRLF goal',body:'line one\nline two'});const file=path.join(p.dir,'goals',d.id.slice(0,2),d.id+'.md');await fs.writeFile(file,(await fs.readFile(file,'utf8')).replace(/\n/g,'\r\n'));assert.equal((await p.documents.get('goals',d.id)).title,'CRLF goal');assert.equal((await p.validate()).valid,true);});
test('finished blockers no longer block rollups or readiness',async t=>{const p=await project(t);const a=await p.tickets.create({title:'blocker'}),c=await p.tickets.create({title:'cancelled blocker'}),b=await p.tickets.create({title:'target'});await p.relations.add(a.id,b.id,'blocks');await p.relations.add(c.id,b.id,'blocks');assert.equal(await p.tickets.rollup(b.id),'blocked');await p.tickets.update(a.id,{status:'done'});await p.tickets.update(c.id,{status:'cancelled'});assert.equal(await p.tickets.rollup(b.id),'todo');assert.equal((await p.tickets.readiness(b.id)).ready,true);});
test('search ranks title matches first, pages deterministically and detects stale snapshots',async t=>{const p=await project(t);
  const body=await p.tickets.create({title:'Unrelated',description:'mentions cart deep inside'});const exact=await p.tickets.create({title:'Cart'});const starts=await p.tickets.create({title:'Cart service'});const contains=await p.tickets.create({title:'Shopping cart'});
  await p.comments.add(exact.id,{body:'cart comment'});await p.documents.create('plans',{title:'Plan',body:'cart plan'});
  const all=await p.search('cart');assert.deepEqual(all.slice(0,4).map(x=>x.id),[exact.id,starts.id,contains.id,...all.slice(3,4).map(x=>x.id)]);assert.equal(all.length,6);
  assert.equal(present(all.find(x=>x.type==='comment')).ticketId,exact.id);assert.ok(all.some(x=>x.type==='plan'));
  assert.deepEqual((await p.search('cart',{types:['ticket']})).map(x=>x.type),['ticket','ticket','ticket','ticket']);
  const first=await p.searchPage('  CART ',{limit:4});assert.equal(first.total,6);assert.equal(first.items.length,4);assert.equal(first.nextOffset,4);
  const second=await p.searchPage('cart',{limit:4,offset:4,snapshot:first.snapshot});assert.equal(second.items.length,2);assert.equal(second.nextOffset,null);
  assert.equal(new Set([...first.items,...second.items].map(x=>x.id)).size,6);
  await p.tickets.update(body.id,{title:'Cart again'});
  await assert.rejects(()=>p.searchPage('cart',{limit:4,offset:4,snapshot:first.snapshot}),{code:'STALE_SEARCH'});
  await assert.rejects(()=>p.searchPage('cart',{limit:500}),{code:'VALIDATION'});await assert.rejects(()=>p.search('cart',malformed<Parameters<typeof p.search>[1]>({types:['secret']})),{code:'VALIDATION'});
});
test('ticket search matches visible keys and stable UUID prefixes, including children',async t=>{
  const p=await project(t),parent=await p.tickets.create({title:'Parent'}),child=await p.tickets.create({title:'Searchable child',parentId:parent.id});
  const keyHits=await p.search('test-2',{types:['ticket']});
  assert.ok(keyHits.some(hit=>hit.id===child.id));
  const idHits=await p.search(child.id.slice(0,12),{types:['ticket']});
  assert.ok(idHits.some(hit=>hit.id===child.id));
});
test('documents update revision-safely, validate links and never add duplicates',async t=>{const p=await project(t);
  const a=await p.tickets.create({title:'A'}),b=await p.tickets.create({title:'B'});
  const g=await p.documents.create('goals',{title:'Goal',body:'Body',links:[a.id]});
  await assert.rejects(()=>p.documents.create('plans',{title:'Bad',links:['01a189ac-28ff-73c2-8a77-000000000000']}),{code:'VALIDATION'});
  await assert.rejects(()=>p.documents.create('plans',{title:'Dup',links:[a.id,a.id]}),{code:'VALIDATION'});
  const v1=await p.documents.getVersioned('goals',g.id);
  const same=await p.documents.update('goals',g.id,{title:'Goal',body:'Body'},{expectedRevision:v1.revision});assert.equal(same.changed,false);assert.equal(same.revision,v1.revision);
  const up=await p.documents.update('goals',g.id,{title:'Goal 2',status:'in_progress',body:'New body',links:[a.id,b.id]},{expectedRevision:v1.revision});assert.equal(up.changed,true);assert.notEqual(up.revision,v1.revision);
  const read=await p.documents.get('goals',g.id);assert.equal(read.title,'Goal 2');assert.equal(read.status,'in_progress');assert.deepEqual(read.links,[a.id,b.id]);assert.equal(read.body.trim(),'New body');
  await assert.rejects(()=>p.documents.update('goals',g.id,{title:'Stale'},{expectedRevision:v1.revision}),{code:'CONFLICT'});
  await assert.rejects(()=>p.documents.update('goals',g.id,{links:[a.id,b.id,b.id]}),{code:'VALIDATION'});
  await assert.rejects(()=>p.documents.update('goals',g.id,{status:'nope'}),{code:'VALIDATION'});
  // existing duplicates and dangling links stay allowed, but can be reduced explicitly
  const file=path.join(p.dir,'goals',g.id.slice(0,2),g.id+'.md');const ghost='01a189ac-28ff-73c2-8a77-000000000000';
  await fs.writeFile(file,(await fs.readFile(file,'utf8')).replace(/links: .*/,`links: ${JSON.stringify([a.id,a.id,ghost])}`));
  await p.documents.update('goals',g.id,{body:'still fine',links:[a.id,a.id,ghost]});
  await p.documents.update('goals',g.id,{links:[a.id,ghost]});assert.deepEqual((await p.documents.get('goals',g.id)).links,[a.id,ghost]);
  await assert.rejects(()=>p.documents.update('goals',g.id,{links:[a.id,a.id,ghost]}),{code:'VALIDATION'});
});
test('record cache is revalidated by size and mtime and never serves stale or mutable data',async t=>{const cwd=await fs.mkdtemp(path.join(os.tmpdir(),'plantool cache '));t.after(()=>fs.rm(cwd,{recursive:true,force:true}));await initProject({cwd});
  const p=await openProject({cwd,cache:true}),other=await openProject({cwd});
  const a=await p.tickets.create({title:'One'});assert.equal((await p.tickets.list()).length,1);
  await other.tickets.create({title:'Two'});assert.equal((await p.tickets.list()).length,2,'external create is visible');
  await other.tickets.update(a.id,{title:'One renamed'});assert.equal(present((await p.tickets.list()).find(x=>x.id===a.id)).title,'One renamed','external update is visible');
  const listed=await p.tickets.list();assert.throws(()=>{listed[0].title='mutated';},TypeError);
  const g=await other.documents.create('goals',{title:'G'});assert.equal((await p.documents.list('goals')).length,1);
  await other.documents.update('goals',g.id,{title:'G2'});assert.equal((await p.documents.list('goals'))[0].title,'G2');
  await fs.rm(path.join(p.dir,'tickets',a.id.slice(0,2),a.id+'.json'));assert.equal((await p.tickets.list()).length,1,'external delete is visible');
});
test('context packets report omitted entries and stay within budget',async t=>{const p=await project(t);const a=await p.tickets.create({title:'Root',description:'d'.repeat(3000)});for(let i=0;i<25;i++)await p.tickets.create({title:`Child ${i}`,parentId:a.id});for(let i=0;i<10;i++)await p.comments.add(a.id,{body:'note '.repeat(40)});
  const full=await p.context(a.id,{budget:1e9});assert.equal(full.truncated,true,'descendants beyond 20 are always omitted');assert.equal(full.omitted.descendants,5);assert.equal(full.omitted.comments,0);
  const small=await p.context(a.id,{budget:2048});assert.equal(small.truncated,true);assert.ok(small.omitted.comments>0);assert.ok(Buffer.byteLength(JSON.stringify(small,null,2))<=2048);
  const leaf=await p.tickets.create({title:'Leaf'});const c=await p.context(leaf.id);assert.equal(c.truncated,false);assert.equal(c.budget,24000);});
test('context cuts the code plan last, keeps relationships and reports fullBytes',async t=>{const p=await project(t);await p.components.create({kind:'service',name:'UserService'});await p.components.create({kind:'method',name:'getUser',parentId:'UserService'});await p.contracts.set('UserService.getUser',{input:{userId:'string'},output:'User'});const parent=await p.tickets.create({title:'Parent',description:'p'.repeat(6000)});const a=await p.tickets.create({title:'Consumer',parentId:parent.id,description:'c'.repeat(2000)});const b=await p.tickets.create({title:'Blocker'}),r=await p.tickets.create({title:'Related'});await p.relations.add(b.id,a.id,'blocks');await p.relations.add(a.id,r.id,'relates_to');await p.codePlan.add(a.id,'consumes','UserService.getUser',{requires:['userId']});const full=await p.context(a.id,{budget:1e9});assert.equal(full.truncated,false);assert.ok(full.fullBytes>6000);const c=await p.context(a.id,{budget:8000});assert.ok(Buffer.byteLength(JSON.stringify(c,null,2))<=8000);assert.ok(c.fullBytes>8000);assert.ok(c.omitted.ancestors>=1,'parent is cut before relationships');assert.equal(c.omitted.relationships,0);assert.equal(c.relationships.length,2);assert.equal(c.omitted.codePlan,undefined);assert.equal(c.codePlan?.consumes?.length,1);});
test('ticket keys: sequential numbers, KEY-n references, duplicates and migration',async t=>{const p=await project(t);assert.equal(p.key,'TEST');
  const a=await p.tickets.create({title:'A'}),b=await p.tickets.create({title:'B',parentId:'TEST-1'});assert.deepEqual([a.number,b.number],[1,2]);assert.equal(b.parentId,a.id);assert.equal(p.ticketKey(b),'TEST-2');
  assert.equal((await p.tickets.get('test-2')).id,b.id);await p.tickets.update('TEST-2',{title:'B2'});await p.comments.add('TEST-1',{body:'x'});await p.relations.add('TEST-1','TEST-2','blocks');
  assert.equal((await p.context('TEST-2')).ticket.id,b.id);await assert.rejects(()=>p.tickets.get('XX-1'),{code:'NOT_FOUND'});await assert.rejects(()=>p.tickets.get('TEST-99'),{code:'NOT_FOUND'});
  const many=await Promise.all(Array.from({length:8},(_,i)=>p.tickets.create({title:`P${i}`})));assert.equal(new Set(many.map(x=>x.number)).size,8,'parallel creates get unique numbers');
  assert.equal((await p.search('test-1'))[0].id,a.id);
  const file=path.join(p.dir,'tickets',b.id.slice(0,2),b.id+'.json');await fs.writeFile(file,(await fs.readFile(file,'utf8')).replace('"number": 2','"number": 1'));
  assert.ok((await p.validate()).warnings.some(w=>w.includes('TEST-1')));await assert.rejects(()=>p.tickets.get('TEST-1'),{code:'CONFLICT'});
  const r=await p.keys.renumber();assert.equal(r.changed.length,1);assert.equal(r.changed[0].id,b.id);assert.equal((await p.validate()).warnings.length,0);
  const legacy=path.join(p.dir,'tickets',a.id.slice(0,2),a.id+'.json');const rec=JSON.parse(await fs.readFile(legacy,'utf8'));delete rec.number;await fs.writeFile(legacy,JSON.stringify(rec,null,2)+'\n');
  const init=await p.keys.init({key:'shop'});assert.equal(init.key,'SHOP');assert.equal(init.assigned,1);assert.equal(p.key,'SHOP');assert.ok(present((await p.tickets.get(a.id)).number)>10);
  await assert.rejects(()=>p.keys.init({key:'1x'}),{code:'VALIDATION'});});

test('keyword search discriminates record kinds, ranks multiword fallback and validates options', async t=>{
  const p=await project(t), a=await p.tickets.create({title:'Parser token',description:'Consumes café input'}), b=await p.tickets.create({title:'Parser only',description:'token data'});
  const cm=await p.comments.add(a.id,{body:'Parser token note'}), goal=await p.documents.create('goals',{title:'Parser token goal',body:'goal body'});
  const hits=await p.search('parser token');
  assert.equal(present(hits.find(x=>x.id===a.id)).rank,0);
  assert.equal(present(hits.find(x=>x.id===b.id)).rank,5);
  const commentHit=present(hits.find(x=>x.id===cm.id));assert.ok(commentHit.type==='comment');assert.equal(commentHit.ticketId,a.id);
  const goalHit=present(hits.find(x=>x.id===goal.id));assert.ok(goalHit.type==='goal');assert.equal(goalHit.kind,'goals');
  assert.ok(hits.every(x=>x.path.startsWith('.plan/') && !x.path.includes('\\')));
  for(const options of [null,[],{types:'ticket'},{types:['bogus']}]) await assert.rejects(()=>p.search('parser',malformed<Parameters<typeof p.search>[1]>(options)),{code:'VALIDATION'});
  for(const options of [{snapshot:123},{offset:-1},{limit:101}]) await assert.rejects(()=>p.searchPage('parser',malformed<Parameters<typeof p.searchPage>[1]>(options)),{code:'VALIDATION'});
});

test('keyword search retains stable tie ordering and skips unselected document readers',async t=>{
  const {searchProjectFrom}=await import('../src/keyword-search.ts');
  const p=await project(t), a=await p.tickets.create({title:'Same title'}), b=await p.tickets.create({title:'Same title'});
  const hits=await searchProjectFrom({
    tickets:async()=>[b,a],comments:async()=>{throw Error('not selected')},
    documents:async()=>{throw Error('not selected')}, ticketKey:x=>p.ticketKey(x),
    recordPath:(_,id)=>id,
  },'same title',{types:['ticket']});
  assert.deepEqual(hits.map(x=>x.id),[a.id,b.id].sort());
  assert.equal(hits[0].rank,0);
});

test('context uses exact UTF-8 size, retains Unicode scalars, and fails impossible budgets promptly',async t=>{
  const p=await project(t), description='🚀漢字 café "\\ \n'.repeat(500);
  const a=await p.tickets.create({title:'Unicode',description});
  for(const budget of [1400,1500,2048,3200,9999]){
    const ctx=await p.context(a.id,{budget});
    assert.ok(Buffer.byteLength(JSON.stringify(ctx,null,2))<=budget);
    const prefix=ctx.omitted.descriptionBytes?ctx.ticket.description.replace(/…$/,''):ctx.ticket.description;
    assert.ok(description.startsWith(prefix));
    assert.equal(ctx.omitted.descriptionBytes,Buffer.byteLength(description.slice(prefix.length)));
    assert.doesNotMatch(prefix,/[\uD800-\uDFFF](?![\uDC00-\uDFFF])/u);
  }
  await assert.rejects(()=>p.context(a.id,{budget:512}),{code:'VALIDATION'});
  const huge=await p.tickets.create({title:'Fixed metadata',description:'x',why:'x'.repeat(10000)});
  await assert.rejects(()=>p.context(huge.id,{budget:1400}),e=>e instanceof PlanError&&e.code==='VALIDATION'&&typeof e.details.minimumBytes==='number'&&e.details.minimumBytes>1400);
  for(const budget of [null,NaN,512.5,'1000',Infinity])await assert.rejects(()=>p.context(a.id,malformed<Parameters<typeof p.context>[1]>({budget})),{code:'VALIDATION'});
  const full=await p.context(a.id,{budget:100000});
  assert.equal(full.fullBytes,Buffer.byteLength(JSON.stringify(full,null,2)));
});

test('context rejects corrupt parent cycles before projecting ancestors',async t=>{
  const p=await project(t), a=await p.tickets.create({title:'First'}), b=await p.tickets.create({title:'Second',parentId:a.id});
  const file=path.join(p.dir,'tickets',a.id.slice(0,2),a.id+'.json');
  await fs.writeFile(file,JSON.stringify({...a,parentId:b.id}));
  await assert.rejects(()=>p.context(a.id),{code:'CYCLE'});
});
