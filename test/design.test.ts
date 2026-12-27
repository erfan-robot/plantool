import test, {type TestContext} from 'node:test';
import {present,malformed} from './typed-fixtures.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type {Project} from '../src/project-api-types.ts';
import type {CheckResult,Schema} from '../src/planning-types.ts';
import { initProject, openProject, normalizeSchema } from '../src/index.js';

async function project(t:TestContext) { const cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'plantool design ')); t.after(() => fs.rm(cwd, { recursive: true, force: true })); await initProject({ cwd, name: 'Shop' }); return openProject({ cwd }); }
const codes = (r:CheckResult) => r.errors.map(e => e.code);

async function shop(p:Project) {
  await p.types.set('User', { email: 'string', firstName: 'string', lastName: 'string' });
  await p.components.create({ kind: 'service', name: 'UserService' });
  await p.components.create({ kind: 'method', name: 'getUser', parentId: 'UserService' });
  await p.contracts.set('UserService.getUser', { input: { userId: 'string' }, output: 'User' });
  await p.components.create({ kind: 'service', name: 'CartService' });
  await p.components.create({ kind: 'method', name: 'addItem', parentId: 'CartService' });
  await p.contracts.set('addItem', { input: { userId: 'string', sku: 'string' }, output: { items: [{ sku: 'string', qty: 'integer' }] } });
  const provider = await p.tickets.create({ title: 'Build UserService' });
  const consumer = await p.tickets.create({ title: 'Cart: add item' });
  await p.codePlan.add(provider.id, 'implements', 'UserService');
  await p.codePlan.add(consumer.id, 'implements', 'CartService.addItem');
  await p.codePlan.add(consumer.id, 'consumes', 'UserService.getUser', { requires: ['userId', 'email:string'], provides: ['userId'] });
  return { provider, consumer };
}

test('schema shorthand normalises to the JSON Schema subset', () => {
  assert.deepEqual(normalizeSchema({ id: 'string', nick: 'string?', 'age?': 'integer', tags: 'string[]', owner: 'User', items: [{ sku: 'string' }] }), {
    type: 'object', required: ['id', 'tags', 'owner', 'items'], properties: { id: { type: 'string' }, nick: { type: 'string' }, age: { type: 'integer' }, tags: { type: 'array', items: { type: 'string' } }, owner: { $ref: 'User' }, items: { type: 'array', items: { type: 'object', properties: { sku: { type: 'string' } }, required: ['sku'] } } } });
  assert.deepEqual(normalizeSchema({ type: 'object', properties: { a: 'number' }, required: ['a'] }), { type: 'object', properties: { a: { type: 'number' } }, required: ['a'] });
  assert.throws(() => normalizeSchema('str ing'), { code: 'VALIDATION' });
});

test('check finds a consumer requirement the provider contract does not return', async t => {
  const p = await project(t); const { consumer } = await shop(p);
  const r = await p.check();
  assert.equal(r.valid, false); assert.deepEqual(codes(r), ['REQUIRED_FIELD_MISSING']);
  assert.equal(r.errors[0].ticketId, consumer.id); assert.equal(r.errors[0].field, 'userId');
  assert.match(r.errors[0].message, /returns: email, firstName, lastName/);
  await p.types.set('User', { userId: 'string', email: 'string', firstName: 'string', lastName: 'string' });
  assert.equal((await p.check()).valid, true);
});

test('check reports types, missing input, nested paths, unknown refs and kind rules', async t => {
  const p = await project(t); const { consumer } = await shop(p);
  await p.types.set('User', { userId: 'integer', email: 'string', address: { city: 'string' }, firstName: 'string', lastName: 'string' });
  await p.codePlan.add(consumer.id, 'consumes', 'UserService.getUser', { requires: ['userId:string', 'address.city', 'address.zip'], provides: [] });
  const r = await p.check();
  assert.deepEqual(codes(r).sort(), ['INPUT_NOT_PROVIDED', 'REQUIRED_FIELD_MISSING', 'REQUIRED_FIELD_TYPE']);
  await p.components.create({ kind: 'method', name: 'orphan' });
  await p.components.create({ kind: 'class', name: 'Empty' });
  await p.contracts.set('orphan', { output: 'Missing' });
  const r2 = await p.check();
  assert.ok(codes(r2).includes('METHOD_WITHOUT_OWNER') && codes(r2).includes('UNKNOWN_TYPE'));
  assert.ok(r2.warnings.some(w => w.code === 'NO_METHODS'));
});

test('contracts are central and versioned; changes list affected consumers', async t => {
  const p = await project(t); const { consumer } = await shop(p);
  assert.equal((await p.contracts.get('UserService.getUser')).version, 1);
  assert.equal((await p.contracts.set('UserService.getUser', { output: 'User' })).version, 1, 'no change, no bump');
  assert.equal((await p.contracts.set('UserService.getUser', { input: { userId: 'string', withAddress: 'boolean?' } })).version, 2);
  assert.equal((await p.contracts.list()).length, 2);
  const change = await p.tickets.create({ title: 'Extend getUser' });
  await p.codePlan.add(change.id, 'changes', 'UserService.getUser');
  const w = (await p.check()).warnings.find(x => x.code === 'CHANGE_AFFECTS_CONSUMERS');
  assert.deepEqual(present(w).consumers, [consumer.id]);
});

test('consumers wait for provider tickets in next and readiness', async t => {
  const p = await project(t); const { provider, consumer } = await shop(p);
  const first = await p.next({ limit: 10 });
  assert.deepEqual(first.map(x => x.id), [provider.id]); assert.equal(first[0].unblocks, 1);
  await assert.rejects(() => p.claim(consumer.id, { agent: 'a' }), /waits for provider/);
  const done = await p.finish(provider.id, {});
  assert.deepEqual(done.unblocked.map(x => x.id), [consumer.id]);
});

test('provider/consumer cycles are reported', async t => {
  const p = await project(t); const { provider, consumer } = await shop(p);
  await p.codePlan.add(provider.id, 'consumes', 'CartService.addItem', { requires: ['items'] });
  assert.ok(codes(await p.check()).includes('DEPENDENCY_CYCLE'));
});

test('context packets include the resolved code plan and referenced types', async t => {
  const p = await project(t); const { consumer } = await shop(p);
  const ctx = await p.context(consumer.id, { budget: 20000 });
  assert.equal(present(present(ctx.codePlan).consumes)[0].name, 'UserService.getUser');
  assert.deepEqual(present(present(ctx.codePlan).consumes)[0].requires, ['userId', 'email:string']);
  assert.ok(present(ctx.codePlan).types.User); assert.equal(ctx.readiness.ready, false);
  await assert.rejects(()=>p.context(consumer.id,{budget:600}),{code:"VALIDATION"});
  const small = await p.context(consumer.id, { budget: 1800 });
  assert.ok(Buffer.byteLength(JSON.stringify(small, null, 2)) <= 1800);
});

test('validate catches dangling code-plan and contract references; names resolve safely', async t => {
  const p = await project(t); const { consumer } = await shop(p);
  assert.equal((await p.validate()).valid, true);
  await p.components.create({ kind: 'module', name: 'billing' }); await p.components.create({ kind: 'service', name: 'UserService', parentId: 'billing' });
  assert.equal((await p.components.resolve('UserService')).parentId, null, 'exact qualified name wins');
  const nested = await p.components.resolve('billing.UserService'); assert.ok(nested.parentId);
  await p.components.create({ kind: 'method', name: 'getUser', parentId: nested.id });
  await assert.rejects(() => p.components.resolve('getUser'), /ambiguous/);
  await assert.rejects(() => p.components.create({ kind: 'method', name: 'getUser', parentId: nested.id }), { code: 'CONFLICT' });
  const comp = await p.components.resolve('CartService.addItem');
  await fs.rm(path.join(p.dir, 'components', comp.id.slice(0, 2), `${comp.id}.json`));
  const v = await p.validate();
  assert.equal(v.valid, false);
  assert.ok(v.errors.some(e => e.includes(`Ticket ${consumer.id} codePlan.implements`)) && v.errors.some(e => e.includes('Contract')));
});

test('contract changes are classified and affected consumers reported', async t => {
  const p = await project(t); const { consumer } = await shop(p);
  await p.types.set('User', { userId: 'string', email: 'string', firstName: 'string', lastName: 'string' });
  const preview = await p.contracts.set('UserService.getUser', { output: { userId: 'string', firstName: 'string', lastName: 'string', nickname: 'string?' } , dryRun: true });
  assert.equal(preview.impact.breaking, true);
  assert.deepEqual(preview.impact.changes.filter(c => c.breaking).map(c => `${c.side}.${c.path} ${c.change}`), ['output.email removed']);
  assert.ok(preview.impact.changes.some(c => c.path === 'nickname' && c.change === 'added' && !c.breaking));
  assert.deepEqual(preview.impact.affectedConsumers.map(a => a.ticketId), [consumer.id]);
  assert.equal((await p.contracts.get('UserService.getUser')).version, 1, 'dry run writes nothing');
  const input = await p.contracts.set('UserService.getUser', { input: { userId: 'string', tenant: 'string' } });
  assert.deepEqual(input.impact.changes.map(c => [c.path, c.change, c.breaking]), [['tenant', 'added-required', true]]);
  assert.deepEqual(input.impact.affectedConsumers.map(a => a.ticketId), [consumer.id], 'consumer provides only userId');
  assert.equal(input.version, 2); assert.equal(present((await p.contracts.get('UserService.getUser')).history)[0].version, 1);
  const widen = await p.contracts.set('UserService.getUser', { input: { userId: 'string', tenant: 'string?' } });
  assert.equal(widen.impact.breaking, false);
});

test('type changes report impact through every contract that uses the type', async t => {
  const p = await project(t); const { consumer } = await shop(p);
  await p.types.set('User', { userId: 'string', email: 'string', firstName: 'string', lastName: 'string' });
  const r = await p.types.set('User', { userId: 'integer', email: 'string?', firstName: 'string', lastName: 'string' });
  assert.equal(r.version, 3);
  assert.deepEqual(r.impact.changes.filter(c => c.breaking).map(c => `${c.path} ${c.change}`).sort(), ['email now-optional', 'userId type']);
  assert.deepEqual(r.impact.affectedConsumers.map(a => a.ticketId), [consumer.id]);
  const unrelated = await p.types.set('User', { userId: 'integer', email: 'string?', firstName: 'string', lastName: 'string', avatar: 'string?' });
  assert.equal(unrelated.impact.breaking, false); assert.equal(unrelated.impact.affectedConsumers.length, 0);
});

test('a mock unblocks the consumer that needs only a mock; a full consumer still waits for the full provider', async t => {
  const p = await project(t);
  await p.types.set('User', { userId: 'string' });
  await p.components.create({ kind: 'service', name: 'UserService' });
  await p.components.create({ kind: 'method', name: 'getUser', parentId: 'UserService' });
  await p.contracts.set('UserService.getUser', { input: { userId: 'string' }, output: 'User' });
  const mock = await p.tickets.create({ title: 'Mock UserService' });
  const full = await p.tickets.create({ title: 'Implement UserService' });
  const cart = await p.tickets.create({ title: 'Cart works against the mock' });
  const checkout = await p.tickets.create({ title: 'Checkout needs the real service' });
  await p.codePlan.add(mock.id, 'implements', 'UserService', { stage: 'mock' });
  await p.codePlan.add(full.id, 'implements', 'UserService');
  await p.codePlan.add(cart.id, 'consumes', 'UserService.getUser', { needs: 'mock' });
  await p.codePlan.add(checkout.id, 'consumes', 'UserService.getUser');
  assert.equal((await p.context(cart.id)).readiness.ready, false);
  await p.tickets.update(mock.id, { status: 'done' }, { force: true });
  assert.equal((await p.context(cart.id)).readiness.ready, true);
  assert.equal((await p.context(checkout.id)).readiness.ready, false);
  await p.tickets.update(full.id, { status: 'done' }, { force: true });
  assert.equal((await p.context(checkout.id)).readiness.ready, true);
  await assert.rejects(p.codePlan.add(cart.id, 'implements', 'UserService', malformed<{stage?:'mock'|'full'}>({needs:'mock'})), { code: 'VALIDATION' });
});

test('check warns when a full consumer has only a mock planned', async t => {
  const p = await project(t);
  await p.types.set('User', { userId: 'string' });
  await p.components.create({ kind: 'service', name: 'UserService' });
  await p.components.create({ kind: 'method', name: 'getUser', parentId: 'UserService' });
  await p.contracts.set('UserService.getUser', { input: { userId: 'string' }, output: 'User' });
  const mock = await p.tickets.create({ title: 'Mock UserService' });
  const cart = await p.tickets.create({ title: 'Checkout' });
  await p.codePlan.add(mock.id, 'implements', 'UserService', { stage: 'mock' });
  await p.codePlan.add(cart.id, 'consumes', 'UserService.getUser');
  assert.ok((await p.check()).warnings.some(w => w.code === 'ONLY_MOCK_PROVIDER'));
  await p.codePlan.add(mock.id, 'implements', 'UserService');
  assert.ok(!(await p.check()).warnings.some(w => w.code === 'ONLY_MOCK_PROVIDER'));
});

test('check suggests linking a ticket that names another ticket without a relation', async t => {
  const p = await project(t);
  const pay = await p.tickets.create({ title: 'Set up payment provider' });
  const checkout = await p.tickets.create({ title: 'Checkout page', description: 'Needs the Set up payment provider work first.' });
  const hit = (r:CheckResult) => r.warnings.some(w => w.code === 'UNLINKED_MENTION' && w.ticketId === checkout.id && w.otherId === pay.id);
  assert.ok(hit(await p.check()));
  await p.relations.add(pay.id, checkout.id, 'blocks');
  assert.ok(!hit(await p.check()));
});

test('typed schema boundary preserves own JSON property names and rejects inherited required fields',async()=>{
  const canonical=await import('../src/schema.ts');
  assert.equal(canonical.normalizeSchema,normalizeSchema);
  const own=canonical.normalizeSchema(JSON.parse('{"__proto__":"string","constructor":"number"}'));
  assert.equal(Object.getPrototypeOf(own.properties),Object.prototype);
  assert.equal(Object.hasOwn(present(own.properties),"__proto__"),true);
  assert.deepEqual(JSON.parse(JSON.stringify(own)).properties,JSON.parse('{"__proto__":{"type":"string"},"constructor":{"type":"number"}}'));
  assert.deepEqual(canonical.schemaAt(own,["__proto__"],new Map()),{type:"string"});
  assert.equal(canonical.schemaAt(own,["toString"],new Map()),null);
  assert.throws(()=>canonical.normalizeSchema({type:"object",properties:{},required:["toString"]}),{code:"VALIDATION"});
  assert.throws(()=>canonical.normalizeSchema({type:"object",properties:42}),{code:"VALIDATION"});
  const recursive:Schema={type:"array",items:{$ref:"Loop"}};
  assert.equal(canonical.schemaAt(recursive,["value"],new Map([["Loop",{schema:recursive}]])),null);
});

test('canonical design graph selects relevant stages in stable order, including inherited providers', async t=>{
  const {buildDesignModel}=await import('../src/design-model.ts');
  const p=await project(t);
  const parent=await p.components.create({kind:'service',name:'Service'});
  const child=await p.components.create({kind:'method',name:'child',parentId:parent.id});
  const other=await p.components.create({kind:'function',name:'Other'});
  const mock=await p.tickets.create({title:'Mock parent'});
  await p.codePlan.add(mock.id,'implements',parent.id,{stage:'mock'});
  await p.codePlan.add(mock.id,'implements',other.id,{stage:'full'});
  const full=await p.tickets.create({title:'Full child'});
  await p.codePlan.add(full.id,'implements',child.id);
  const consumer=await p.tickets.create({title:'Mock consumer'});
  await p.codePlan.add(consumer.id,'consumes',child.id,{needs:'mock',requires:[' x ','x','y']});
  const requested=await p.tickets.create({title:'Full consumer'});
  await p.codePlan.add(requested.id,'consumes',child.id);
  const tickets=await p.tickets.list({limit:Infinity}), comps=await p.components.list();
  const model=buildDesignModel(comps,[],[],tickets);
  assert.deepEqual(model.providersOf(child.id).map(t=>t.id),[full.id,mock.id]);
  assert.equal(model.stageOf(await p.tickets.get(mock.id),child.id),'mock','unrelated full stage must not change mock stage');
  assert.deepEqual(model.providerEdges.filter(e=>e.targetId===consumer.id).map(e=>[e.sourceId,e.stage]),[[mock.id,'mock']]);
  assert.deepEqual(model.providerEdges.filter(e=>e.targetId===requested.id).map(e=>[e.sourceId,e.stage]),[[full.id,'full']]);
  assert.deepEqual(present((await p.codePlan.get(consumer.id)).consumes)[0].requires,['x','y']);
  assert.deepEqual(buildDesignModel(comps,[],[],tickets.filter(t=>t.id!==mock.id)).providerEdges.filter(e=>e.targetId===consumer.id).map(e=>[e.sourceId,e.stage]),[[full.id,'full']]);
  assert.deepEqual(model.providersOf('missing'),[]);
});
test('design shape rejects malformed direct code-plan fields and ambiguous component identities',async t=>{
  const {qualifiedNames,resolveComponentFrom,validateCodePlanShape}=await import('../src/design-model.ts');
  const p=await project(t), a=await p.components.create({kind:'function',name:'a'}), b=await p.components.create({kind:'function',name:'b'}), ticket=await p.tickets.create({title:'Shape'});
  const before=await p.tickets.getVersioned(ticket.id);
  for(const entry of [{component:a.id,requires:'bad'},{component:a.id,provides:[null]},{component:a.id,stage:'mock'},{component:a.id,requires:[' ']}]){
    await assert.rejects(()=>p.tickets.update(ticket.id,{codePlan:malformed<Parameters<typeof p.tickets.update>[1]["codePlan"]>({consumes:[entry]})}),{code:'VALIDATION'});
  }
  assert.equal((await p.tickets.getVersioned(ticket.id)).revision,before.revision);
  assert.throws(()=>validateCodePlanShape({implements:[null]}),{code:'VALIDATION'});
  assert.throws(()=>resolveComponentFrom([a,{...b,name:a.name}],a.name),/ambiguous/);
  const cycle=[{...a,parentId:b.id},{...b,parentId:a.id}];
  const names=qualifiedNames(cycle);
  assert.equal(names.get(a.id),'b.a');assert.equal(names.get(b.id),'a.b');
  assert.equal(qualifiedNames([{...a,parentId:b.id}]).get(a.id),'a');
});

test('schema impact traverses nested arrays, recursive references and own property names',async t=>{
  const {diffSchemas}=await import('../src/schema-impact.ts');
  const empty=new Map<string,{schema:Schema}>(),output={side:'output' as const,typesBefore:empty,typesAfter:empty};
  assert.deepEqual(diffSchemas(normalizeSchema('integer[][]'),normalizeSchema('string[][]'),output),[
    {side:'output',path:'',change:'type',breaking:true,from:'integer',to:'string'}
  ]);
  assert.equal(diffSchemas(normalizeSchema('number'),normalizeSchema('integer'),output)[0].breaking,false);
  assert.equal(diffSchemas(normalizeSchema('number'),normalizeSchema('integer'),{...output,side:'input'})[0].breaking,true);
  const old=normalizeSchema({toString:'string'}), next=normalizeSchema({constructor:'string'});
  assert.deepEqual(diffSchemas(old,next,output).map(x=>[x.path,x.change,x.breaking]),[['toString','removed',true],['constructor','added-required',false]]);
  const loop:Schema={type:'array',items:{$ref:'Loop'}};
  const loopTypes=new Map([['Loop',{schema:loop}]]);
  assert.deepEqual(diffSchemas({$ref:'Loop'},{$ref:'Loop'},{...output,typesBefore:loopTypes,typesAfter:loopTypes}),[]);
  const before=new Map([['Node',{schema:normalizeSchema({value:'integer',child:'Node?'})}]]);
  const after=new Map([['Node',{schema:normalizeSchema({value:'string',child:'Node?'})}]]);
  const recursive=diffSchemas({$ref:'Node'},{$ref:'Node'},{...output,typesBefore:before,typesAfter:after});
  assert.equal(recursive[0].path,'value');assert.ok(recursive.some(c=>c.path==='child.value'));
  assert.ok(recursive.length<=32);
});
test('schema enums compare JSON values and nested array contract impact reaches consumers',async t=>{
  const {diffSchemas}=await import('../src/schema-impact.ts');
  const empty=new Map<string,{schema:Schema}>(),opts={side:'output' as const,typesBefore:empty,typesAfter:empty};
  const a:Schema={type:'object',enum:[{a:1,b:2}],properties:{}}, b:Schema={type:'object',enum:[{b:2,a:1}],properties:{}};
  assert.deepEqual(diffSchemas(a,b,opts),[]);
  assert.deepEqual(diffSchemas({type:'string',enum:['a','b']},{type:'string',enum:['b','c']},opts).map(c=>[c.change,c.breaking,c.values]),[['enum-values-added',true,['c']],['enum-values-removed',false,['a']]]);
  const p=await project(t), c=await p.components.create({kind:'function',name:'matrix'});
  await p.contracts.set(c.id,{output:{matrix:'integer[][]'}});
  const consumer=await p.tickets.create({title:'Consumes matrix'});
  await p.codePlan.add(consumer.id,'consumes',c.id,{requires:['matrix']});
  const preview=await p.contracts.set(c.id,{output:{matrix:'string[][]'},dryRun:true});
  assert.deepEqual(preview.impact.changes,[{side:'output',path:'matrix',change:'type',breaking:true,from:'integer',to:'string'}]);
  assert.deepEqual(preview.impact.affectedConsumers.map(x=>x.ticketId),[consumer.id]);
  assert.equal((await p.contracts.get(c.id)).version,1,'dry run must not change the stored contract');
});

test('design diagnostics use relevant component stages even when a mock builds unrelated full work',async t=>{
  const p=await project(t);
  const service=await p.components.create({kind:'service',name:'Service'});
  const method=await p.components.create({kind:'method',name:'get',parentId:service.id});
  const unrelated=await p.components.create({kind:'function',name:'Unrelated'});
  await p.contracts.set(method.id,{output:{value:'string'}});
  const mock=await p.tickets.create({title:'Mock with other work'});
  const consumer=await p.tickets.create({title:'Needs full service'});
  await p.codePlan.add(mock.id,'implements',service.id,{stage:'mock'});
  await p.codePlan.add(mock.id,'implements',unrelated.id);
  await p.codePlan.add(consumer.id,'consumes',method.id);
  const warn=async()=> (await p.check()).warnings.some(w=>w.code==='ONLY_MOCK_PROVIDER'&&w.ticketId===consumer.id);
  assert.equal(await warn(),true);
  await p.codePlan.add(mock.id,'implements',method.id);
  assert.equal(await warn(),false,'a relevant full implementation satisfies the requested stage');
});
test('design check detects component parent cycles and resolved context preserves own type names',async t=>{
  const p=await project(t);
  const a=await p.components.create({kind:'module',name:'A'});
  const b=await p.components.create({kind:'module',name:'B',parentId:a.id});
  const independent=await p.components.create({kind:'function',name:'Independent'});
  await p.types.set('__proto__',{next:'__proto__?'});
  await p.contracts.set(independent.id,{output:'__proto__'});
  const consumer=await p.tickets.create({title:'Recursive type consumer'});
  await p.codePlan.add(consumer.id,'consumes',independent.id);
  const file=path.join(p.dir,'components',a.id.slice(0,2),a.id+'.json');
  await fs.writeFile(file,JSON.stringify({...a,parentId:b.id},null,2)+'\n');
  const fresh=await openProject({cwd:p.root});
  const result=await fresh.check();
  const cycle=result.errors.find(e=>e.code==='COMPONENT_PARENT_CYCLE');
  assert.deepEqual(present(cycle).components,[a.id,b.id].sort());
  assert.equal(result.valid,false);
  const context=await fresh.context(consumer.id,{budget:20000});
  assert.equal(Object.hasOwn(present(context.codePlan).types,'__proto__'),true);
  assert.equal(Object.getPrototypeOf(present(context.codePlan).types),Object.prototype);
  assert.equal(present(present(context.codePlan).types.__proto__.properties).next.$ref,'__proto__');
  assert.deepEqual(JSON.parse(JSON.stringify(present(context.codePlan).types)),present(context.codePlan).types);
});

test('typed component mutations serialize duplicate siblings and opposite parent moves between handles',async t=>{
  const p=await project(t), p2=await openProject({cwd:p.root});
  const race=await Promise.allSettled([p.components.create({kind:'module',name:'Root'}),p2.components.create({kind:'module',name:'Root'})]);
  assert.equal(race.filter(r=>r.status==='fulfilled').length,1);
  assert.equal(present(race.find(r=>r.status==='rejected')).reason.code,'CONFLICT');
  const a=await p.components.create({kind:'module',name:'A'}),b=await p.components.create({kind:'module',name:'B'});
  const moves=await Promise.allSettled([p.components.update('A',{parentId:'B'}),p2.components.update(b.id,{parentId:a.id})]);
  assert.equal(moves.filter(x=>x.status==='fulfilled').length,1);
  assert.equal(present(moves.find(x=>x.status==='rejected')).reason.code,'VALIDATION');
  const aa=await p.components.get(a.id),bb=await p.components.get(b.id);
  assert.ok(!(aa.parentId===b.id&&bb.parentId===a.id));
  const edits=await Promise.all([p.components.update(a.id,{description:'First'}),p2.components.update(a.id,{name:'Renamed'})]);
  assert.equal(edits.length,2);
  assert.equal((await p.components.get(a.id)).description,'First');
  assert.equal((await p.components.get(a.id)).name,'Renamed');
});
test('typed component API rejects managed or malformed patches, retains extensions and refuses corrupt parent chains',async t=>{
  const p=await project(t);
  const a=await p.components.create({kind:'module',name:'A'});
  const b=await p.components.create({kind:'module',name:'B',parentId:a.id});
  const c=await p.components.create({kind:'module',name:'C'});
  const file=path.join(p.dir,'components',a.id.slice(0,2),a.id+'.json');
  await fs.writeFile(file,JSON.stringify({...a,legacy:{flag:true},parentId:b.id},null,2)+'\n');
  const before=await fs.readFile(file,'utf8');
  for(const patch of [null,[],{id:b.id},{schemaVersion:2},{name:42},{description:42},{parentId:''},{extra:true}]){
    await assert.rejects(()=>p.components.update(a.id,malformed<Parameters<typeof p.components.update>[1]>(patch)),{code:'VALIDATION'});
  }
  assert.equal(await fs.readFile(file,'utf8'),before);
  await assert.rejects(()=>p.components.update(c.id,{parentId:a.id}),/cycle/);
  const repaired=await p.components.update(a.id,{parentId:null,description:'Repaired'});
  assert.deepEqual((repaired as typeof repaired & {legacy?:unknown}).legacy,{flag:true});
  assert.equal(repaired.createdAt,a.createdAt);
  await p.components.update(c.id,{parentId:'A'});
  assert.equal((await p.components.get(c.id)).parentId,a.id);
  const corrupted={...repaired,description:42};
  await fs.writeFile(file,JSON.stringify(corrupted,null,2)+'\n');
  await assert.rejects(()=>p.components.get(a.id),{code:'VALIDATION'});
  await assert.rejects(()=>p.components.list(),{code:'VALIDATION'});
  assert.ok((await p.validate()).errors.some(x=>x.includes('Invalid persisted component')));
  assert.equal(await fs.readFile(file,'utf8'),JSON.stringify(corrupted,null,2)+'\n');
});

test('versioned schema APIs serialize same-type and same-contract changes between project handles',async t=>{
  const p=await project(t),p2=await openProject({cwd:p.root});
  const c=await p.components.create({kind:'function',name:'Read'});
  const results=await Promise.all([p.types.set('User',{id:'string'}),p2.types.set('User',{id:'integer'})]);
  assert.deepEqual(results.map(x=>x.version).sort(),[1,2]);
  const all=await p.types.list();assert.equal(all.filter(x=>x.name==='User').length,1);
  const stored=await p.types.get('User');assert.equal(stored.version,2);assert.equal(present(stored.history).length,1);assert.equal(present(stored.history)[0].version,1);assert.notDeepEqual(present(stored.history)[0].schema,stored.schema);
  const contracts=await Promise.all([p.contracts.set('Read',{input:{id:'string'}}),p2.contracts.set(c.id,{output:'User'})]);
  assert.deepEqual(contracts.map(x=>x.version).sort(),[1,2]);
  assert.equal((await p.contracts.list()).length,1);
  const k=await p.contracts.get(c.id);assert.equal(k.version,2);assert.equal(present(k.history).length,1);assert.deepEqual(k.input,normalizeSchema({id:'string'}));assert.deepEqual(k.output,normalizeSchema('User'));
  const preview=await p.contracts.set(c.id,{output:'string',dryRun:true});
  assert.equal(preview.version,3);assert.equal((await p.contracts.get(c.id)).version,2);
});
test('schema record validation preserves legacy version defaults, rejects corrupt history and refuses duplicate names',async t=>{
  const p=await project(t);
  const {uuidv7}=await import('../src/index.js');
  const c=await p.components.create({kind:'function',name:'Read'});
  const original=await p.types.set('Legacy','string');
  const {version,history,impact,...raw}=original;
  const typeFile=path.join(p.dir,'types',raw.id.slice(0,2),raw.id+'.json');
  await fs.writeFile(typeFile,JSON.stringify({...raw,legacy:{flag:true}},null,2)+'\n');
  const next=await p.types.set('Legacy','integer');
  assert.equal(next.version,2);assert.deepEqual(next.history,[{version:1,schema:raw.schema,updatedAt:raw.updatedAt}]);assert.deepEqual((next as typeof next & {legacy?:unknown}).legacy,{flag:true});
  const before=await fs.readFile(typeFile,'utf8');
  for(const options of [null,[],{dryRun:'false'},{description:42},{version:9}])await assert.rejects(()=>p.types.set('Legacy','string',malformed<Parameters<typeof p.types.set>[2]>(options)),{code:'VALIDATION'});
  assert.equal(await fs.readFile(typeFile,'utf8'),before);
  await assert.rejects(()=>p.contracts.set(c.id,malformed<Parameters<typeof p.contracts.set>[1]>({dryRun:'false'})),{code:'VALIDATION'});
  const contract=await p.contracts.set(c.id,{output:'Legacy'});const {impact:ignored,...persisted}=contract;
  const contractFile=path.join(p.dir,'contracts',contract.id.slice(0,2),contract.id+'.json');
  const corrupt=JSON.stringify({...persisted,history:[{version:1,input:{type:'string'},output:'bad',updatedAt:contract.updatedAt}]},null,2)+'\n';
  await fs.writeFile(contractFile,corrupt);
  await assert.rejects(()=>p.contracts.set(c.id,{output:'string'}),{code:'VALIDATION'});
  assert.equal(await fs.readFile(contractFile,'utf8'),corrupt);
  assert.ok((await p.validate()).errors.some(x=>x.includes('Invalid design record history')));
  await fs.writeFile(contractFile,JSON.stringify(persisted,null,2)+'\n');
  const dupId=uuidv7();const duplicate=path.join(p.dir,'types',dupId.slice(0,2),dupId+'.json');
  await fs.mkdir(path.dirname(duplicate),{recursive:true});await fs.writeFile(duplicate,JSON.stringify({...JSON.parse(before),id:dupId},null,2)+'\n');
  await assert.rejects(()=>p.types.set('Legacy','string'),{code:'CONFLICT'});
  assert.equal(await fs.readFile(typeFile,'utf8'),before);
});

test('typed code-plan mutations serialize alias-key writers and reject malformed keys or options',async t=>{
  const p=await project(t), p2=await openProject({cwd:p.root});
  const a=await p.components.create({kind:'function',name:'A'}),b=await p.components.create({kind:'function',name:'B'}),ticket=await p.tickets.create({title:'Concurrent plan'});
  const key=present(p.ticketKey(ticket));
  const added=await Promise.all([p.codePlan.add(key,'implements',a.id,{stage:'mock'}),p2.codePlan.add(ticket.id,'consumes',b.id,{needs:'full',requires:['id','id']})]);
  assert.equal(added.length,2);
  assert.deepEqual(await p.codePlan.get(key),{implements:[{component:a.id,stage:'mock'}],consumes:[{component:b.id,requires:['id'],needs:'full'}]});
  const before=await p.tickets.getVersioned(ticket.id);
  for(const [kind,opts] of [['__proto__',{}],['bad',{}],['implements',{component:b.id}],['implements',{requires:['x']}],['consumes',{stage:'mock'}],['consumes',{needs:'wrong'}],['changes',null]]){
    await assert.rejects(()=>p.codePlan.add(key,malformed<Parameters<typeof p.codePlan.add>[1]>(kind),a.id,malformed<Parameters<typeof p.codePlan.add>[3]>(opts)),{code:'VALIDATION'});
  }
  await assert.rejects(()=>p.codePlan.remove(key,malformed<Parameters<typeof p.codePlan.remove>[1]>('__proto__'),a.id),{code:'VALIDATION'});
  assert.equal((await p.tickets.getVersioned(ticket.id)).revision,before.revision);
  await Promise.all([p.codePlan.remove(key,'implements',a.id),p2.codePlan.add(ticket.id,'changes',a.id)]);
  assert.deepEqual(await p.codePlan.get(key),{consumes:[{component:b.id,requires:['id'],needs:'full'}],changes:[{component:a.id}]});
  await p.codePlan.remove(key,'changes',a.id);await p.codePlan.remove(key,'consumes',b.id);
  assert.equal((await p.tickets.get(key)).codePlan,null);
});
test('code-plan CLI preserves stage and needs flags and rejects options on the wrong role',async t=>{
  const p=await project(t);
  const component=await p.components.create({kind:'function',name:'Service'});
  const ticket=await p.tickets.create({title:'CLI actor'});
  const {spawnSync}=await import('node:child_process');const {fileURLToPath}=await import('node:url');
  const cli=fileURLToPath(new URL('../bin/plantool.js',import.meta.url));
  const run=(...args:string[])=>spawnSync(process.execPath,[cli,...args],{cwd:p.root,env:{...process.env,PLANTOOL_NO_REGISTER:'1'},encoding:'utf8'});
  const key=present(p.ticketKey(ticket));
  const add=run('codeplan','add',key,'implements','Service','--stage','mock','--format','json');
  assert.equal(add.status,0,add.stderr);
  assert.deepEqual(JSON.parse(add.stdout).implements,[{component:component.id,stage:'mock'}]);
  const consume=run('codeplan','add',key,'consumes','Service','--needs','mock','--requires','value','--format','json');
  assert.equal(consume.status,0,consume.stderr);
  assert.deepEqual(JSON.parse(consume.stdout).consumes,[{component:component.id,requires:['value'],needs:'mock'}]);
  assert.notEqual(run('codeplan','add',key,'implements','Service','--needs','mock').status,0);
  assert.notEqual(run('codeplan','remove',key,'__proto__','Service').status,0);
  assert.equal(run('codeplan','remove',key,'implements','Service').status,0);
  assert.equal((await p.codePlan.get(key)).implements,undefined);
});
