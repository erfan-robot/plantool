import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { request, type IncomingHttpHeaders, type OutgoingHttpHeaders } from 'node:http';
import type {SemanticStatus} from '../src/semantic-api-types.ts';
import {present,malformed} from './typed-fixtures.ts';
interface HttpReply {status:number|undefined;body:string;headers:IncomingHttpHeaders;}
import { initProject, PlanError } from '../src/index.ts';
import { serve } from '../src/server.ts';

function send(url:string,method:string,headers:OutgoingHttpHeaders={},body:string|Uint8Array=''):Promise<HttpReply> { return new Promise((resolve,reject)=>{const u=new URL(url);const req=request({hostname:u.hostname,port:u.port,path:u.pathname+u.search,method,headers},res=>{let d='';res.setEncoding('utf8');res.on('data',x=>d+=x);res.on('end',()=>resolve({status:res.statusCode,body:d,headers:res.headers}));});req.on('error',reject);req.end(body);}); }

test('serve is loopback-only and protects writes with Host, Origin and CSRF checks',async t=>{
  const cwd=await fs.mkdtemp(path.join(os.tmpdir(),'plantool-ui-'));t.after(()=>fs.rm(cwd,{recursive:true,force:true}));await initProject({cwd});
  const app=await serve({cwd,port:0});t.after(()=>new Promise(r=>app.server.close(r)));
  const page=await send(app.url,'GET',{host:new URL(app.url).host});assert.equal(page.status,200);
  const token=/"csrf":"([a-f0-9]+)"/.exec(page.body)?.[1];assert.ok(token);
  const blocked=await send(app.url,'POST',{host:new URL(app.url).host,'content-type':'application/json'},'{}');assert.equal(blocked.status,403);
  const badHost=await send(app.url,'GET',{host:'evil.example'});assert.equal(badHost.status,403);
  const good=await send(app.url+'/api/tickets','POST',{host:new URL(app.url).host,origin:app.url,'content-type':'application/json','x-plantool-csrf':token},JSON.stringify({title:'From browser'}));assert.equal(good.status,201,good.body);
});

test('ticket create API replays an uncertain request after server restart',async t=>{
  const cwd=await fs.mkdtemp(path.join(os.tmpdir(),'plantool-idempotent-'));t.after(()=>fs.rm(cwd,{recursive:true,force:true}));await initProject({cwd});
  let app=await serve({cwd,port:0});const host={host:new URL(app.url).host};
  const page=await send(app.url,'GET',host),token=/"csrf":"([a-f0-9]+)"/.exec(page.body)?.[1];assert.ok(token);
  const headers={...host,origin:app.url,'content-type':'application/json','x-plantool-csrf':token};
  const payload={title:'Retry-safe ticket',requestKey:'http-create-request-0001'};
  const first=await send(app.url+'/api/tickets','POST',headers,JSON.stringify(payload));assert.equal(first.status,201,first.body);const ticket=JSON.parse(first.body);
  await new Promise<void>((resolve,reject)=>app.server.close(error=>error?reject(error):resolve()));app=await serve({cwd,port:0});
  const restartedHost={host:new URL(app.url).host},restartedPage=await send(app.url,'GET',restartedHost),restartedToken=/"csrf":"([a-f0-9]+)"/.exec(restartedPage.body)?.[1];assert.ok(restartedToken);
  const restartedHeaders={...restartedHost,origin:app.url,'content-type':'application/json','x-plantool-csrf':restartedToken};
  const replay=await send(app.url+'/api/tickets','POST',restartedHeaders,JSON.stringify(payload));assert.equal(replay.status,201,replay.body);assert.equal(JSON.parse(replay.body).id,ticket.id);
  const mismatch=await send(app.url+'/api/tickets','POST',restartedHeaders,JSON.stringify({...payload,title:'Changed payload'}));assert.equal(mismatch.status,409,mismatch.body);
  const p=await (await import('../src/index.ts')).openProject({cwd});assert.equal((await p.tickets.list({limit:Infinity})).length,1);
  t.after(()=>new Promise(resolve=>app.server.close(resolve)));
});

test('document API lists metadata only and fetches one document by kind and id',async t=>{
  const cwd=await fs.mkdtemp(path.join(os.tmpdir(),'plantool-ui-docs-'));t.after(()=>fs.rm(cwd,{recursive:true,force:true}));await initProject({cwd});
  const {openProject}=await import('../src/index.ts');const p=await openProject({cwd});
  const docs=[];for(let i=0;i<3;i++)docs.push(await p.documents.create('goals',{title:`Goal ${i}`,body:'x'.repeat(10000)}));
  const app=await serve({cwd,port:0});t.after(()=>new Promise(r=>app.server.close(r)));const host={host:new URL(app.url).host};
  const page=JSON.parse((await send(`${app.url}/api/documents?kind=goals&limit=2`,'GET',host)).body);
  assert.equal(page.total,3);assert.equal(page.items.length,2);assert.equal('body' in page.items[0],false);
  const rest=JSON.parse((await send(`${app.url}/api/documents?kind=goals&limit=2&offset=2`,'GET',host)).body);assert.equal(rest.items.length,1);
  const one=JSON.parse((await send(`${app.url}/api/documents/goals/${docs[1].id}`,'GET',host)).body);assert.equal(one.title,'Goal 1');assert.equal(one.body.trim().length,10000);
  assert.equal((await send(`${app.url}/api/documents/plans/${docs[1].id}`,'GET',host)).status,404);
  assert.equal((await send(`${app.url}/api/documents/secrets/${docs[1].id}`,'GET',host)).status,400);
  assert.equal((await send(`${app.url}/api/documents?kind=goals&limit=0`,'GET',host)).status,400);
});

test('finishing a parent with open children over HTTP is a 409 conflict',async t=>{
  const cwd=await fs.mkdtemp(path.join(os.tmpdir(),'plantool-ui-open-'));t.after(()=>fs.rm(cwd,{recursive:true,force:true}));await initProject({cwd});
  const {openProject}=await import('../src/index.ts');const p=await openProject({cwd});const parent=await p.tickets.create({title:'Header'});await p.tickets.create({title:'Subnav',parentId:parent.id});
  const app=await serve({cwd,port:0});t.after(()=>new Promise(r=>app.server.close(r)));const host=new URL(app.url).host;
  const page=await send(app.url,'GET',{host});const token=present(/"csrf":"([a-f0-9]+)"/.exec(page.body))[1];
  const r=await send(`${app.url}/api/tickets/${parent.id}`,'PATCH',{host,origin:app.url,'x-plantool-csrf':token,'content-type':'application/json'},JSON.stringify({status:'done'}));
  assert.equal(r.status,409);assert.equal(JSON.parse(r.body).code,'OPEN_WORK');
});

test('tree API returns lightweight paginated rows with child counts',async t=>{
  const cwd=await fs.mkdtemp(path.join(os.tmpdir(),'plantool-ui-tree-'));t.after(()=>fs.rm(cwd,{recursive:true,force:true}));await initProject({cwd});
  const {openProject}=await import('../src/index.ts');const p=await openProject({cwd});
  const root=await p.tickets.create({title:'Root',description:'y'.repeat(5000),properties:{big:'z'.repeat(5000)}});for(let i=0;i<3;i++)await p.tickets.create({title:`Child ${i}`,parentId:root.id});
  const app=await serve({cwd,port:0});t.after(()=>new Promise(r=>app.server.close(r)));const host={host:new URL(app.url).host};
  const page=JSON.parse((await send(`${app.url}/api/tree?limit=2`,'GET',host)).body);
  assert.equal(page.total,4);assert.equal(page.items.length,2);assert.equal(page.items[0].childCount,3);assert.equal(page.items[1].depth,1);
  assert.equal('description' in page.items[0],false);assert.equal('properties' in page.items[0],false);
  assert.equal((await send(`${app.url}/api/tree?limit=9999`,'GET',host)).status,400);
});

test('search API pages results and rejects stale snapshots with 409',async t=>{
  const cwd=await fs.mkdtemp(path.join(os.tmpdir(),'plantool-ui-search-'));t.after(()=>fs.rm(cwd,{recursive:true,force:true}));await initProject({cwd});
  const {openProject}=await import('../src/index.ts');const p=await openProject({cwd});for(let i=0;i<25;i++)await p.tickets.create({title:`Task ${String(i).padStart(2,'0')}`});
  const app=await serve({cwd,port:0});t.after(()=>new Promise(r=>app.server.close(r)));const host={host:new URL(app.url).host};
  const a=JSON.parse((await send(`${app.url}/api/search?q=task`,'GET',host)).body);assert.equal(a.items.length,20);assert.equal(a.total,25);assert.equal(a.nextOffset,20);
  const b=JSON.parse((await send(`${app.url}/api/search?q=task&offset=20&snapshot=${a.snapshot}`,'GET',host)).body);assert.equal(b.items.length,5);assert.equal(b.nextOffset,null);
  await p.tickets.create({title:'Task new'});
  assert.equal((await send(`${app.url}/api/search?q=task&offset=20&snapshot=${a.snapshot}`,'GET',host)).status,409);
  assert.equal((await send(`${app.url}/api/search?q=task&limit=101`,'GET',host)).status,400);
});

test('documents can be created and updated over HTTP with revision checks',async t=>{
  const cwd=await fs.mkdtemp(path.join(os.tmpdir(),'plantool-ui-docedit-'));t.after(()=>fs.rm(cwd,{recursive:true,force:true}));await initProject({cwd});
  const {openProject}=await import('../src/index.ts');const p=await openProject({cwd});const tk=await p.tickets.create({title:'T'});
  const app=await serve({cwd,port:0});t.after(()=>new Promise(r=>app.server.close(r)));const host=new URL(app.url).host;
  const token=present(/"csrf":"([a-f0-9]+)"/.exec((await send(app.url,'GET',{host})).body))[1];const w={host,origin:app.url,'x-plantool-csrf':token,'content-type':'application/json'};
  const created=await send(`${app.url}/api/documents/decisions`,'POST',w,JSON.stringify({title:'Use JSON',body:'Because',links:[tk.id]}));assert.equal(created.status,201);const d=JSON.parse(created.body);assert.ok(d.revision);
  assert.equal((await send(`${app.url}/api/documents/decisions`,'POST',w,JSON.stringify({title:''}))).status,400);
  assert.equal((await send(`${app.url}/api/documents/decisions`,'POST',{host,'content-type':'application/json'},JSON.stringify({title:'x'}))).status,403);
  const patched=await send(`${app.url}/api/documents/decisions/${d.id}`,'PATCH',w,JSON.stringify({title:'Use JSON files',expectedRevision:d.revision}));assert.equal(patched.status,200);const u=JSON.parse(patched.body);assert.equal(u.changed,true);
  const stale=await send(`${app.url}/api/documents/decisions/${d.id}`,'PATCH',w,JSON.stringify({title:'Stale',expectedRevision:d.revision}));assert.equal(stale.status,409);assert.equal(JSON.parse(stale.body).code,'CONFLICT');
  assert.equal((await send(`${app.url}/api/documents/decisions/${d.id}`,'PATCH',w,JSON.stringify({title:'No revision'}))).status,400);
  const got=JSON.parse((await send(`${app.url}/api/documents/decisions/${d.id}`,'GET',{host})).body);assert.equal(got.title,'Use JSON files');assert.equal(got.revision,u.revision);
});

test('version endpoint changes per area when files change on disk',async t=>{
  const cwd=await fs.mkdtemp(path.join(os.tmpdir(),'plantool-ui-version-'));t.after(()=>fs.rm(cwd,{recursive:true,force:true}));await initProject({cwd});
  const {openProject}=await import('../src/index.ts');const p=await openProject({cwd});const tk=await p.tickets.create({title:'A'});
  const app=await serve({cwd,port:0});t.after(()=>new Promise(r=>app.server.close(r)));const host={host:new URL(app.url).host};
  const get=async()=>JSON.parse((await send(`${app.url}/api/version`,'GET',host)).body);
  const a=await get();await new Promise(r=>setTimeout(r,2100));await p.documents.create('goals',{title:'G'});const b=await get();
  assert.notEqual(a.version,b.version);assert.equal(a.parts.tree,b.parts.tree);assert.notEqual(a.parts.documents,b.parts.documents);
  await new Promise(r=>setTimeout(r,2100));await p.tickets.update(tk.id,{title:'B'});const c=await get();assert.notEqual(b.parts.tree,c.parts.tree);assert.equal(b.parts.documents,c.parts.documents);
});

test('plan and design endpoints expose readiness, code plans and check results',async t=>{
  const cwd=await fs.mkdtemp(path.join(os.tmpdir(),'plantool-ui-design-'));t.after(()=>fs.rm(cwd,{recursive:true,force:true}));await initProject({cwd});
  const {openProject}=await import('../src/index.ts');const p=await openProject({cwd});
  await p.types.set('User',{email:'string'});await p.components.create({kind:'service',name:'UserService'});await p.components.create({kind:'method',name:'getUser',parentId:'UserService'});await p.contracts.set('getUser',{input:{userId:'string'},output:'User'});
  const prov=await p.tickets.create({title:'Build users'}),cons=await p.tickets.create({title:'Cart'});await p.codePlan.add(prov.id,'implements','UserService');await p.codePlan.add(cons.id,'consumes','getUser',{requires:['userId']});
  const app=await serve({cwd,port:0});t.after(()=>new Promise(r=>app.server.close(r)));const host={host:new URL(app.url).host};
  const plan=JSON.parse((await send(`${app.url}/api/tickets/${cons.id}/plan`,'GET',host)).body);
  assert.equal(plan.readiness.ready,false);assert.match(plan.readiness.reasons[0],/provider/);assert.equal(plan.codePlan.consumes[0].name,'UserService.getUser');assert.deepEqual(plan.errors.map((e:{code:string})=>e.code),['REQUIRED_FIELD_MISSING']);
  const design=JSON.parse((await send(`${app.url}/api/design`,'GET',host)).body);
  assert.deepEqual(design.components.map((c:{qualifiedName:string})=>c.qualifiedName),['UserService','UserService.getUser']);assert.equal(design.components[1].contract.version,1);assert.equal(design.components[0].tickets[0].relation,'implements');assert.equal(design.check.valid,false);
});

test('relations endpoint returns both directions with counterpart tickets',async t=>{
  const cwd=await fs.mkdtemp(path.join(os.tmpdir(),'plantool-ui-rel-'));t.after(()=>fs.rm(cwd,{recursive:true,force:true}));await initProject({cwd});
  const {openProject}=await import('../src/index.ts');const p=await openProject({cwd});const a=await p.tickets.create({title:'A'}),b=await p.tickets.create({title:'B'}),c=await p.tickets.create({title:'C'});
  await p.relations.add(a.id,b.id,'blocks');await p.relations.add(b.id,c.id,'implements');
  const app=await serve({cwd,port:0});t.after(()=>new Promise(r=>app.server.close(r)));const host={host:new URL(app.url).host};
  const rels=JSON.parse((await send(`${app.url}/api/tickets/${b.id}/relations`,'GET',host)).body);
  assert.deepEqual(rels.map((r:{type:string;direction:string;ticket:{title:string}})=>[r.type,r.direction,r.ticket.title]).sort(),[['blocks','incoming','A'],['implements','outgoing','C']]);
  assert.equal((await send(`${app.url}/api/tickets/01a189ac-28ff-73c2-8a77-000000000000/relations`,'GET',host)).status,404);
});

test('comments API pages from the newest window and can centre on one comment',async t=>{
  const cwd=await fs.mkdtemp(path.join(os.tmpdir(),'plantool-ui-comments-'));t.after(()=>fs.rm(cwd,{recursive:true,force:true}));await initProject({cwd});
  const {openProject}=await import('../src/index.ts');const p=await openProject({cwd});const tk=await p.tickets.create({title:'T'});const ids:string[]=[];for(let i=0;i<45;i++){ids.push((await p.comments.add(tk.id,{body:`c${i}`})).id);await new Promise<void>(resolve=>{const after=Date.now();const next=()=>Date.now()>after?resolve():setTimeout(next,1);next();});}
  const app=await serve({cwd,port:0});t.after(()=>new Promise(r=>app.server.close(r)));const host={host:new URL(app.url).host};const get=async (q:string)=>JSON.parse((await send(`${app.url}/api/tickets/${tk.id}/comments${q}`,'GET',host)).body);
  const newest=await get('');assert.equal(newest.total,45);assert.equal(newest.offset,25);assert.deepEqual(newest.items.map((c:{body:string})=>c.body).slice(-1),['c44']);
  const first=await get('?offset=0&limit=10');assert.equal(first.items[0].body,'c0');assert.equal(first.items.length,10);
  const around=await get(`?around=${ids[3]}`);assert.equal(around.found,true);assert.ok(around.items.some((c:{id:string})=>c.id===ids[3]));assert.equal(around.offset,0);
  assert.equal((await get('?around=01a189ac-28ff-73c2-8a77-000000000000')).found,false);
  assert.equal((await send(`${app.url}/api/tickets/01a189ac-28ff-73c2-8a77-000000000000/comments`,'GET',host)).status,404);
});

test('serve from any directory lists registered projects and scopes the API per project',async t=>{
  const home=await fs.mkdtemp(path.join(os.tmpdir(),'plantool-home-'));const prev=process.env.PLANTOOL_HOME;process.env.PLANTOOL_HOME=home;t.after(async()=>{process.env.PLANTOOL_HOME=prev;await fs.rm(home,{recursive:true,force:true});});
  const {openProject}=await import('../src/index.ts');const {registerProject}=await import('../src/registry.ts');
  const mk=async (name:string)=>{const cwd=await fs.mkdtemp(path.join(os.tmpdir(),`plantool-multi-${name}-`));t.after(()=>fs.rm(cwd,{recursive:true,force:true}));await initProject({cwd,name});return openProject({cwd});};
  const shop=await mk('Shop'),game=await mk('Game');await shop.tickets.create({title:'Cart'});await shop.tickets.create({title:'Checkout',status:'in_progress'});const level=await game.tickets.create({title:'Level 1'});
  await registerProject(shop);
  const outside=await fs.mkdtemp(path.join(os.tmpdir(),'plantool-outside-'));t.after(()=>fs.rm(outside,{recursive:true,force:true}));
  const app=await serve({cwd:outside,port:0});t.after(()=>new Promise(r=>app.server.close(r)));const host=new URL(app.url).host;
  const token=present(/"csrf":"([a-f0-9]+)"/.exec((await send(app.url,'GET',{host})).body))[1];const w={host,origin:app.url,'x-plantool-csrf':token,'content-type':'application/json'};
  let list=JSON.parse((await send(`${app.url}/api/projects`,'GET',{host})).body);assert.equal(list.defaultProjectId,null);assert.deepEqual(list.projects.map((p:{key:string;tickets:number;open:number;inProgress:number})=>[p.key,p.tickets,p.open,p.inProgress]),[['SHOP',2,2,1]]);
  const added=await send(`${app.url}/api/projects`,'POST',w,JSON.stringify({path:game.root}));assert.equal(added.status,201);
  list=JSON.parse((await send(`${app.url}/api/projects`,'GET',{host})).body);assert.deepEqual(list.projects.map((p:{key:string})=>p.key),['GAME','SHOP']);
  const gameId=list.projects[0].id;const tree=JSON.parse((await send(`${app.url}/api/projects/${gameId}/tree`,'GET',{host})).body);assert.deepEqual(tree.items.map((x:{title:string;key:string})=>[x.title,x.key]),[['Level 1','GAME-1']]);
  assert.match((await send(app.url,'GET',{host})).body,/route\.type\s*===\s*['"]projects['"]/,'root is the projects overview');
  for(const route of [gameId,`${gameId}/list`,`${gameId}/list/${level.id}`,`${gameId}/board`,`${gameId}/${level.id}`,`${gameId}/documents`,`${gameId}/documents/01a20e40-1234-7000-8000-000000000000`])assert.equal((await send(`${app.url}/${route}`,'GET',{host})).status,200,route+' serves the app shell');
  assert.equal((await send(`${app.url}/not-a-route`,'GET',{host})).status,404);
  const byKey=JSON.parse((await send(`${app.url}/api/projects/${list.projects[1].id}/tickets/SHOP-2`,'GET',{host})).body);assert.equal(byKey.title,'Checkout');
  assert.equal((await send(`${app.url}/api/tree`,'GET',{host})).status,404,'no default project outside a repository');
  assert.equal((await send(`${app.url}/api/projects/000000000000/tree`,'GET',{host})).status,404);
  assert.equal((await send(`${app.url}/api/projects`,'POST',w,JSON.stringify({path:outside}))).status,404);
  assert.equal((await send(`${app.url}/api/projects/${gameId}`,'DELETE',w)).status,200);assert.ok(await fs.access(path.join(game.root,'.plan','config.json')).then(()=>true),'files untouched');
  assert.deepEqual(JSON.parse((await send(`${app.url}/api/projects`,'GET',{host})).body).projects.map((p:{key:string})=>p.key),['SHOP']);
});

test('decision routes create, read, score and decide through the local server', async t => {
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'plantool-ui-decisions-')); t.after(() => fs.rm(cwd, { recursive: true, force: true })); await initProject({ cwd });
  const app = await serve({ cwd, port: 0 }); t.after(() => new Promise(r => app.server.close(r)));
  const host = new URL(app.url).host;
  const page = await send(app.url, 'GET', { host }); const token = /"csrf":"([a-f0-9]+)"/.exec(page.body)?.[1]; assert.ok(token);
  const write = (path:string, method:string, payload:unknown) => send(app.url + path, method, { host, origin: app.url, 'content-type': 'application/json', 'x-plantool-csrf': token }, JSON.stringify(payload));
  const created = JSON.parse((await write('/api/decisions', 'POST', { question: 'Which framework?', criteria: 'Speed:3', options: ['A', 'B'] })).body);
  const id = created.decision.id; assert.equal(created.options.length, 2);
  const listed = JSON.parse((await send(app.url + '/api/decisions', 'GET', { host })).body); assert.ok(listed.some((d:{id:string}) => d.id === id));
  const scored = await write(`/api/options/${created.options[0].id}/score`, 'POST', { scores: { [created.decision.decision.criteria[0].id]: 5 } }); assert.equal(scored.status, 200);
  const evaluated = JSON.parse((await send(app.url + `/api/decisions/${id}`, 'GET', { host })).body); assert.equal(evaluated.suggested.option, created.options[0].id);
  const decided = await write(`/api/decisions/${id}/decide`, 'POST', { option: created.options[0].id, why: 'fastest in our tests' }); assert.equal(decided.status, 200);
  assert.equal(JSON.parse(decided.body).chosen, created.options[0].id);
});

test('blueprint and comment routes let a person change what is expected and leave a note', async t => {
  const cwd=await fs.mkdtemp(path.join(os.tmpdir(),'plantool-ui-bp-'));t.after(()=>fs.rm(cwd,{recursive:true,force:true}));await initProject({cwd});
  const app=await serve({cwd,port:0});t.after(()=>new Promise(r=>app.server.close(r)));
  const host=new URL(app.url).host;const page=await send(app.url,'GET',{host});const token=/"csrf":"([a-f0-9]+)"/.exec(page.body)?.[1];
  const call=async(method:string,url:string,body?:unknown)=>{const r=await send(app.url+url,method,{host,origin:app.url,'content-type':'application/json','x-plantool-csrf':token},body===undefined?'':JSON.stringify(body));return {status:r.status,json:JSON.parse(r.body)};};
  const task=await call('GET','/api/blueprints/task');assert.equal(task.status,200);assert.equal(task.json.expects[0].field,'description');
  const added=await call('POST','/api/blueprints/task/expect',{field:'screenshots',label:'Screenshots',type:'list'});assert.equal(added.status,200,JSON.stringify(added.json));assert.equal(added.json.created,true);
  const saved=await call('PUT','/api/blueprints/task',{expects:[{field:'description',hint:'Say it plainly'},{field:'screenshots',optional:true}],template:'## Context'});
  assert.equal(saved.status,200,JSON.stringify(saved.json));assert.deepEqual(saved.json.expects.map((e:{field:string})=>e.field),['description','screenshots']);assert.equal(saved.json.source,'project');
  const made=await call('POST','/api/tickets',{title:'From the browser'});assert.equal(made.json.description,'## Context');
  const fields=await call('GET','/api/tickets/'+made.json.id+'/blueprint');assert.deepEqual(fields.json.missing,['description']);assert.ok(fields.json.editable.some((f:{field:string;custom:boolean})=>f.field==='screenshots'&&f.custom));
  const note=await call('POST','/api/tickets/'+made.json.id+'/comments',{body:'Looks right',author:'person'});assert.equal(note.status,201);assert.equal(note.json.author,'person');
  assert.equal((await call('POST','/api/tickets/'+made.json.id+'/comments',{body:'  '})).status,400);
  assert.equal((await call('PUT','/api/blueprints/task',{expects:[{field:'nope'}]})).status,400);
  const reset=await call('DELETE','/api/blueprints/task');assert.equal(reset.json.reset,true);assert.equal(reset.json.blueprint.source,'built-in');
});


test('HTTP context exposes the same bounded packet as project API',async t=>{
  const cwd=await fs.mkdtemp(path.join(os.tmpdir(),'plantool-context-http-'));t.after(()=>fs.rm(cwd,{recursive:true,force:true}));await initProject({cwd});
  const {openProject}=await import('../src/index.ts'), p=await openProject({cwd}), ticket=await p.tickets.create({title:'Context',description:'🚀'.repeat(10000)});
  const app=await serve({cwd,port:0});t.after(()=>new Promise(r=>app.server.close(r)));
  const response=await send(`${app.url}/api/context/${ticket.id}`,'GET',{host:new URL(app.url).host});
  assert.equal(response.status,200);const packet=JSON.parse(response.body);
  assert.deepEqual(packet,JSON.parse(JSON.stringify(await p.context(ticket.id))));
  assert.ok(Buffer.byteLength(JSON.stringify(packet,null,2))<=24000);
});

test('HTTP transport rejects malformed or oversized bodies and unsafe request targets without mutations', async t => {
  const cwd=await fs.mkdtemp(path.join(os.tmpdir(),'plantool-http-transport-'));t.after(()=>fs.rm(cwd,{recursive:true,force:true}));await initProject({cwd});
  const app=await serve({cwd,port:0});t.after(()=>new Promise(r=>app.server.close(r)));
  const address=present(app.server.address());assert.ok(typeof address!=='string');assert.equal(address.address,'127.0.0.1');
  const host=new URL(app.url).host;
  const page=await send(app.url,'GET',{host});const token=present(/"csrf":"([a-f0-9]+)"/.exec(page.body))[1];
  assert.match(String(present(page.headers['content-security-policy'])),/default-src 'self'/);
  const w={host,origin:app.url,'x-plantool-csrf':token,'content-type':'application/json'};
  const endpoint=app.url+'/api/tickets';
  for(const payload of ['{','null','[]','"text"',Buffer.from([0xff])]){
    const r=await send(endpoint,'POST',w,payload);assert.equal(r.status,400,r.body);assert.equal(JSON.parse(r.body).code,'VALIDATION');
    assert.equal(r.headers['cache-control'],'no-store');assert.equal(r.headers['x-content-type-options'],'nosniff');
  }
  const tooBig=JSON.stringify({title:'é'.repeat(510000)});assert.ok(tooBig.length<1000000);assert.ok(Buffer.byteLength(tooBig)>1000000);
  const large=await send(endpoint,'POST',w,tooBig);assert.equal(large.status,400,large.body);assert.match(large.body,/too large/);
  const nonAscii=await send(endpoint,'POST',{...w,'x-plantool-csrf':'é'.repeat(token.length)},'{"title":"Rejected"}');assert.equal(nonAscii.status,403,nonAscii.body);
  const wrongOrigin=await send(endpoint,'POST',{...w,origin:'http://evil.example'},'{"title":"Rejected"}');assert.equal(wrongOrigin.status,403);
  assert.equal((await send(app.url+'/api/next','OPTIONS',{host})).status,405);
  assert.equal((await send(app.url+'/api/next?limit=no','GET',{host})).status,400);
  assert.equal((await send(app.url+'/api/roadmap/deps?includeFinished=no','GET',{host})).status,400);
  assert.equal((await send(app.url+'/api/decisions/%ZZ','GET',{host})).status,400);
  const absolute=await new Promise((resolve,reject)=>{const req=request({hostname:'127.0.0.1',port:address.port,path:'http://evil.example/api/next',headers:{host}},res=>{res.resume();res.on('end',()=>resolve(res.statusCode));});req.on('error',reject);req.end();});assert.equal(absolute,400);
  const payload=Buffer.from(JSON.stringify({title:'Grüße 🤖'}));
  const split=payload.indexOf(Buffer.from('🤖'))+1;
  const valid=await new Promise<{status:number|undefined;data:string}>((resolve,reject)=>{const req=request(endpoint,{method:'POST',headers:w},res=>{let data='';res.setEncoding('utf8');res.on('data',c=>data+=c);res.on('end',()=>resolve({status:res.statusCode,data}));});req.on('error',reject);req.write(payload.subarray(0,split));setTimeout(()=>req.end(payload.subarray(split)),20);});
  assert.equal(valid.status,201,valid.data);assert.equal(JSON.parse(valid.data).title,'Grüße 🤖');
  const p=await (await import('../src/index.ts')).openProject({cwd});assert.equal((await p.tickets.list({limit:Infinity})).length,1);
});

test('loopback transport rejects invalid and occupied ports, supports a free port',async t=>{
  const cwd=await fs.mkdtemp(path.join(os.tmpdir(),'plantool-http-port-'));t.after(()=>fs.rm(cwd,{recursive:true,force:true}));await initProject({cwd});
  for(const port of [-1,65536,1.5,NaN])await assert.rejects(serve({cwd,port}),e=>e instanceof PlanError&&e.code==='VALIDATION');
  const app=await serve({cwd,port:0});t.after(()=>new Promise(r=>app.server.close(r)));
  const occupied=present(app.server.address());assert.ok(typeof occupied!=='string');
  await assert.rejects(serve({cwd,port:occupied.port}),e=>e instanceof Error&&'code' in e&&e.code==='PORT_IN_USE'&&/already in use/.test(e.message));
  assert.equal((await send(app.url,'GET')).status,200);
});

test('unregistering the launch checkout preserves default API and nondefault removal evicts scoped requests',async t=>{
  const home=await fs.mkdtemp(path.join(os.tmpdir(),'plantool-context-home-'));
  const prev=process.env.PLANTOOL_HOME;process.env.PLANTOOL_HOME=home;t.after(async()=>{if(prev===undefined)delete process.env.PLANTOOL_HOME;else process.env.PLANTOOL_HOME=prev;await fs.rm(home,{recursive:true,force:true});});
  const mk=async (name:string)=>{const cwd=await fs.mkdtemp(path.join(os.tmpdir(),'plantool-http-context-'));t.after(()=>fs.rm(cwd,{recursive:true,force:true}));await initProject({cwd,name});return (await import('../src/index.ts')).openProject({cwd});};
  const a=await mk('Default'),b=await mk('Other');await a.tickets.create({title:'First'});await b.tickets.create({title:'Second'});
  const {registerProject,entryId}=await import('../src/registry.ts');await registerProject(a);await registerProject(b);
  const app=await serve({cwd:a.root,port:0});t.after(()=>new Promise(r=>app.server.close(r)));
  const host=new URL(app.url).host;const token=present(/"csrf":"([a-f0-9]+)"/.exec((await send(app.url,'GET',{host})).body))[1];const w={host,origin:app.url,'x-plantool-csrf':token,'content-type':'application/json'};
  const aid=entryId(a.root),bid=entryId(b.root);
  const tree=async (scope:string)=>JSON.parse((await send(app.url+scope,'GET',{host})).body).items.map((x:{title:string})=>x.title);
  assert.deepEqual(await Promise.all(Array.from({length:8},()=>tree('/api/projects/'+bid+'/tree'))),Array.from({length:8},()=>['Second']));
  assert.equal((await send(app.url+'/api/projects/'+bid,'DELETE',w)).status,200);
  assert.equal((await send(app.url+'/api/projects/'+bid+'/tree','GET',{host})).status,404);
  assert.equal((await send(app.url+'/api/projects/'+aid,'DELETE',w)).status,200);
  assert.deepEqual(await tree('/api/tree'),['First']);
  assert.deepEqual(await tree('/api/projects/'+aid+'/tree'),['First']);
  const list=JSON.parse((await send(app.url+'/api/projects','GET',{host})).body);
  assert.equal(list.defaultProjectId,aid);assert.equal(list.projects.length,1);assert.equal(list.projects[0].unregistered,true);
  assert.equal((await send(app.url+'/api/projects/'+aid,'DELETE',w)).status,404);
  assert.deepEqual(await tree('/api/tree'),['First']);
  assert.equal((await send(app.url+'/api/projects','POST',w,JSON.stringify({path:b.root}))).status,201);
  assert.deepEqual(await tree('/api/projects/'+bid+'/tree'),['Second']);
});

test('typed server contexts coalesce opens and stop pending semantic polls after removal or shutdown',async t=>{
  const home=await fs.mkdtemp(path.join(os.tmpdir(),'plantool-context-registry-'));
  const prev=process.env.PLANTOOL_HOME;process.env.PLANTOOL_HOME=home;t.after(async()=>{if(prev===undefined)delete process.env.PLANTOOL_HOME;else process.env.PLANTOOL_HOME=prev;await fs.rm(home,{recursive:true,force:true});});
  const cwd=await fs.mkdtemp(path.join(os.tmpdir(),'plantool-context-project-'));t.after(()=>fs.rm(cwd,{recursive:true,force:true}));await initProject({cwd});
  const {openProject}=await import('../src/index.ts');const {registerProject}=await import('../src/registry.ts');const {ServerProjects}=await import('../src/server-context.ts');
  const p=await openProject({cwd});const entry=await registerProject(p);
  const registry=await ServerProjects.open(home,false);t.after(()=>registry.dispose());
  const contexts=await Promise.all(Array.from({length:8},()=>registry.contextFor(entry.id)));assert.ok(contexts.every(c=>c===contexts[0]));
  const ctx=contexts[0];const versions=await Promise.all([ctx.version(),ctx.version()]);assert.deepEqual(versions[0],versions[1]);
  const {promise:statusPromise,resolve:release}=Promise.withResolvers<SemanticStatus>();let updates=0;ctx.project.semantic.status=()=>statusPromise;ctx.project.semantic.update=async()=>{updates++;return {changed:0,embedded:0,sources:0,chunks:0,model:'fake'};};
  const poll=ctx.refreshSemantic();assert.equal(typeof release,'function');
  await registry.remove(entry.id);assert.equal(ctx.closed,true);release({generation:1,available:true,mode:'hybrid'});await poll;
  ctx.enableIndex();await ctx.refreshSemantic();assert.equal(updates,0);
  await assert.rejects(registry.contextFor(entry.id),e=>e instanceof PlanError&&e.code==='NOT_FOUND');
  await registerProject(p);const reopened=await registry.contextFor(entry.id);assert.notEqual(reopened,ctx);assert.equal(reopened.closed,false);
  registry.dispose();assert.equal(reopened.closed,true);await assert.rejects(registry.contextFor(entry.id),e=>e instanceof PlanError&&e.code==='NOT_FOUND');
});

test('typed HTTP read dispatcher preserves canonical projection results and rejects invalid enums',async t=>{
  const cwd=await fs.mkdtemp(path.join(os.tmpdir(),'plantool-http-read-'));t.after(()=>fs.rm(cwd,{recursive:true,force:true}));await initProject({cwd});
  const p=await (await import('../src/index.ts')).openProject({cwd});const a=await p.tickets.create({title:'Foundation'}),b=await p.tickets.create({title:'Follow-up'});await p.relations.add(a.id,b.id,'blocks');
  const app=await serve({cwd,port:0});t.after(()=>new Promise(r=>app.server.close(r)));const host=new URL(app.url).host;
  const get=async (route:string)=>{const r=await send(app.url+route,'GET',{host});assert.equal(r.status,200,r.body);return JSON.parse(r.body);};
  const json=(x:unknown)=>JSON.parse(JSON.stringify(x));
  assert.deepEqual(await get('/api/roadmap/deps?limit=2'),json(await p.deps({limit:2,includeFinished:false})));
  assert.deepEqual(await get('/api/roadmap/graph?limit=2'),json(await p.relationGraph({limit:2})));
  assert.deepEqual(await get('/api/roadmap/timeline?order=desc&limit=2'),json(await p.timeline({order:'desc',limit:2,offset:0})));
  assert.deepEqual(await get('/api/roadmap/structure?fields=row&limit=2'),json(await p.roadmap.structure(null,{fields:'row',limit:2,offset:0,maxDepth:Infinity,ready:false,blocked:false})));
  assert.deepEqual(await get('/api/next?limit=2'),json(await p.next({limit:2})));
  assert.deepEqual(await get('/api/validate'),json(await p.validate()));
  assert.deepEqual(await get('/api/context/'+a.id),json(await p.context(a.id)));
  for(const [route,message] of [['/api/roadmap/structure?fields=broken',"fields must be 'plan', 'row', or 'full'"],['/api/roadmap/timeline?order=broken',"order must be 'asc' or 'desc'"]]){
    const r=await send(app.url+route,'GET',{host});assert.equal(r.status,400);assert.deepEqual(JSON.parse(r.body),{code:'VALIDATION',error:message});
  }
});

test('typed HTTP search enrichment returns ticket ancestry and comment owner without record paths',async t=>{
  const cwd=await fs.mkdtemp(path.join(os.tmpdir(),'plantool-http-enrichment-'));t.after(()=>fs.rm(cwd,{recursive:true,force:true}));await initProject({cwd});
  const p=await (await import('../src/index.ts')).openProject({cwd});const a=await p.tickets.create({title:'Foundation'}),b=await p.tickets.create({title:'Needle ticket',parentId:a.id});await p.comments.add(b.id,{body:'Needle comment',author:'test'});
  const app=await serve({cwd,port:0});t.after(()=>new Promise(r=>app.server.close(r)));const host=new URL(app.url).host;
  const r=await send(app.url+'/api/search?q=needle','GET',{host});assert.equal(r.status,200,r.body);const items=JSON.parse(r.body).items;
  const ticket=items.find((x:{type:string})=>x.type==='ticket'),comment=items.find((x:{type:string})=>x.type==='comment');assert.equal(ticket.id,b.id);assert.equal(ticket.parent.id,a.id);assert.equal(comment.ticket.id,b.id);
  for(const item of items)assert.ok(!('path' in item)&&!('rank' in item));assert.ok(!r.body.includes(cwd));
});

test('typed HTTP record routes validate raw mutations and preserve optimistic ticket revisions',async t=>{
  const cwd=await fs.mkdtemp(path.join(os.tmpdir(),'plantool-http-records-'));t.after(()=>fs.rm(cwd,{recursive:true,force:true}));await initProject({cwd});
  const p=await (await import('../src/index.ts')).openProject({cwd});const seed=await p.tickets.create({title:'Foundation'}),other=await p.tickets.create({title:'Other'});
  const app=await serve({cwd,port:0});t.after(()=>new Promise(r=>app.server.close(r)));const host=new URL(app.url).host;
  const token=present(/"csrf":"([a-f0-9]+)"/.exec((await send(app.url,'GET',{host})).body))[1];const w={host,origin:app.url,'x-plantool-csrf':token,'content-type':'application/json'};
  const write=(route:string,method:string,input:unknown)=>send(app.url+route,method,w,JSON.stringify(input));
  for(const [route,method,value] of [
    ['/api/tickets','POST',{title:5}],['/api/tickets','POST',{title:'Bad',id:seed.id}],['/api/tickets','POST',{title:'Bad',labels:[7]}],
    ['/api/tickets/'+seed.id,'PATCH',{parentId:7}],['/api/tickets/'+seed.id,'PATCH',{title:'Bad',expectedRevision:7}],
    ['/api/tickets/'+seed.id+'/comments','POST',{body:7}],['/api/tickets/'+seed.id+'/comments','POST',{body:'Bad',author:7}],
    ['/api/documents/goals','POST',{title:'Bad',body:7}],['/api/documents/goals','POST',{title:'Bad',status:7}],
    ['/api/relations','POST',{sourceId:7,targetId:other.id,type:'blocks'}],['/api/relations','POST',{sourceId:seed.id,targetId:other.id,type:'invalid'}],
  ]){assert.ok(typeof route==="string"&&typeof method==="string");const r=await write(route,method,value);assert.equal(r.status,400,r.body);assert.equal(JSON.parse(r.body).code,'VALIDATION');}
  assert.equal((await p.tickets.list({limit:Infinity})).length,2);assert.equal((await p.tickets.get(seed.id)).title,'Foundation');assert.equal((await p.comments.list(seed.id)).length,0);assert.equal((await p.documents.list('goals')).length,0);assert.equal((await p.relations.list()).length,0);
  const old=JSON.parse((await send(app.url+'/api/tickets/'+seed.id+'/versioned','GET',{host})).body);
  const ok=await write('/api/tickets/'+seed.id,'PATCH',{title:'Revised',expectedRevision:old.revision});assert.equal(ok.status,200,ok.body);
  const stale=await write('/api/tickets/'+seed.id,'PATCH',{title:'Stale',expectedRevision:old.revision});assert.equal(stale.status,409,stale.body);assert.equal(JSON.parse(stale.body).code,'CONFLICT');
  assert.equal((await p.tickets.get(seed.id)).title,'Revised');
});

test('typed HTTP decision inputs reject malformed values and preserve human-owner guards',async t=>{
  const cwd=await fs.mkdtemp(path.join(os.tmpdir(),'plantool-http-decision-'));t.after(()=>fs.rm(cwd,{recursive:true,force:true}));await initProject({cwd});
  const p=await (await import('../src/index.ts')).openProject({cwd});
  const app=await serve({cwd,port:0});t.after(()=>new Promise(r=>app.server.close(r)));const host=new URL(app.url).host;
  const token=present(/"csrf":"([a-f0-9]+)"/.exec((await send(app.url,'GET',{host})).body))[1];const w={host,origin:app.url,'x-plantool-csrf':token,'content-type':'application/json'};
  const write=(route:string,input:unknown)=>send(app.url+route,'POST',w,JSON.stringify(input));
  for(const payload of [{question:42},{question:'Bad',owner:'robot'},{question:'Bad',reversible:1},{question:'Bad',options:[{title:'Valid'},{title:4}]},{question:'Bad',blocks:[2]},{question:'Bad',criteria:{x:1}}]){
    const r=await write('/api/decisions',payload);assert.equal(r.status,400,r.body);
  }
  assert.equal((await p.tickets.list({limit:Infinity})).length,0);
  const created=await write('/api/decisions',{question:'Human choice?',owner:'human',criteria:'Speed:3',options:['A','B']});assert.equal(created.status,201,created.body);
  const {decision,options}=JSON.parse(created.body),base='/api/decisions/'+decision.id;
  for(const [route,payload] of [[base+'/options',{title:'Bad',size:[]}],[base+'/criteria',{criteria:[{id:'bad',name:'Bad',weight:0}]}],['/api/options/'+options[0].id+'/score',{scores:{speed:false}}],[base+'/decide',{option:options[0].id,why:'Test',by:{name:'human'}}]]){
    assert.ok(typeof route==="string");const r=await write(route,payload);assert.equal(r.status,400,r.body);
  }
  assert.equal((await write(base+'/decide',{option:options[0].id,why:'No',by:'agent'})).status,409);
  assert.equal((await p.decisions.evaluate(decision.id)).chosen,null);
  const done=await write(base+'/decide',{option:options[0].id,why:'Approved'});assert.equal(done.status,200,done.body);assert.equal(JSON.parse(done.body).decidedBy,'human');
  assert.equal((await write(base+'/reopen',{by:'agent'})).status,409);
  assert.equal((await p.decisions.evaluate(decision.id)).chosen,options[0].id);
  assert.equal((await write(base+'/reopen',{})).status,200);
  assert.equal((await p.decisions.evaluate(decision.id)).chosen,null);
});

test('typed HTTP method routes reject unsafe option shapes and keep checklist dry-run read-only',async t=>{
  const cwd=await fs.mkdtemp(path.join(os.tmpdir(),'plantool-http-method-'));t.after(()=>fs.rm(cwd,{recursive:true,force:true}));await initProject({cwd});
  const p=await (await import('../src/index.ts')).openProject({cwd});const ticket=await p.tickets.create({title:'Product app',kind:'feature'});
  const app=await serve({cwd,port:0});t.after(()=>new Promise(r=>app.server.close(r)));const host=new URL(app.url).host;
  const token=present(/"csrf":"([a-f0-9]+)"/.exec((await send(app.url,'GET',{host})).body))[1];const w={host,origin:app.url,'x-plantool-csrf':token,'content-type':'application/json'};
  const write=(route:string,method:string,input:unknown)=>send(app.url+route,method,w,JSON.stringify(input));
  const baseline=await fs.readFile(path.join(cwd,'.plan','config.json'),'utf8'),ref='/api/tickets/'+ticket.id+'/checklist';
  for(const [route,method,input] of [
    ['/api/blueprints/task','PUT',{template:42}],['/api/blueprints/task','PUT',{expects:[{field:'description',optional:'false'}]}],
    ['/api/blueprints/task/expect','POST',{field:'new-invalid',type:'text',optional:'false'}],
    ['/api/blueprints/task/expect','POST',{field:'new-invalid',type:'text',before:'nonexistent'}],
    [ref,'POST',{name:'product',only:'goal'}],[ref,'POST',{name:'product',only:[1]}],[ref,'POST',{name:'product',dryRun:'false'}],[ref,'POST',{name:'product',includeOptional:'false'}]
  ]){assert.ok(typeof route==="string"&&typeof method==="string");const r=await write(route,method,input);assert.equal(r.status,400,r.body);assert.equal(JSON.parse(r.body).code,'VALIDATION');}
  assert.equal(await fs.readFile(path.join(cwd,'.plan','config.json'),'utf8'),baseline);
  assert.equal((await p.tickets.list({limit:Infinity})).length,1);assert.equal((await p.tickets.get(ticket.id)).checklist,undefined);
  const preview=await write(ref,'POST',{name:'product',only:['goal'],dryRun:true});assert.equal(preview.status,200,preview.body);assert.equal(JSON.parse(preview.body).create.length,1);assert.equal((await p.tickets.list({limit:Infinity})).length,1);
  const applied=await write(ref,'POST',{name:'product',only:['goal'],dryRun:false});assert.equal(applied.status,201,applied.body);assert.equal((await p.tickets.list({limit:Infinity})).length,2);
  assert.equal((await write(ref+'/answer','POST',{item:'platform',note:'Answered'})).status,200);
  assert.equal((await write(ref+'/answer','POST',{item:'platform',note:null})).status,200);
  assert.equal((await write(ref+'/skip','POST',{item:'platform',reason:'Not needed'})).status,200);
  assert.equal((await write(ref+'/skip','POST',{item:'platform',reason:null})).status,200);
});

test('canonical TS server and legacy JS entry are identical; design diagnostics resolve ticket keys and project scope',async t=>{
  const {serve:typedServe}=await import('../src/server.ts');assert.equal(typedServe,serve);
  const cwd=await fs.mkdtemp(path.join(os.tmpdir(),'plantool-typed-server-'));t.after(()=>fs.rm(cwd,{recursive:true,force:true}));await initProject({cwd,name:'Design'});
  const p=await (await import('../src/index.ts')).openProject({cwd});await p.types.set('User',{email:'string'});await p.components.create({kind:'service',name:'Service'});await p.components.create({kind:'method',name:'getUser',parentId:'Service'});await p.contracts.set('getUser',{input:{},output:'User'});
  const a=await p.tickets.create({title:'Provider'}),b=await p.tickets.create({title:'Consumer'});await p.codePlan.add(a.id,'implements','Service');await p.codePlan.add(b.id,'consumes','getUser',{requires:['missing']});
  const app=await typedServe({cwd,port:0});t.after(()=>new Promise(r=>app.server.close(r)));const host=new URL(app.url).host;
  const get=async (route:string)=>{const r=await send(app.url+route,'GET',{host});assert.equal(r.status,200,r.body);return JSON.parse(r.body);};
  const byId=await get('/api/tickets/'+b.id+'/plan'),byKey=await get('/api/tickets/'+p.ticketKey(b)+'/plan');
  assert.deepEqual(byKey,byId);assert.ok(byId.errors.some((e:{code:string})=>e.code==='REQUIRED_FIELD_MISSING'));
  assert.deepEqual(await get('/api/projects/'+app.defaultProjectId+'/tickets/'+p.ticketKey(b)+'/plan'),byId);
  const design=await get('/api/design');assert.deepEqual(await get('/api/projects/'+app.defaultProjectId+'/design'),design);
  assert.deepEqual(design.components.map((c:{qualifiedName:string})=>c.qualifiedName),['Service','Service.getUser']);
  assert.equal((await send(app.url+'/api/projects/000000000000/design','GET',{host})).status,404);
  assert.equal((await send(app.url+'/api/tickets/UNKNOWN-999/plan','GET',{host})).status,404);
  assert.equal((await send(app.url+'/api/design','GET',{host:'evil.example'})).status,403);
});
