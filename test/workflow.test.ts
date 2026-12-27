import test, {type TestContext} from 'node:test';
import {present,malformed} from './typed-fixtures.ts';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
process.env.PLANTOOL_HOME ??= mkdtempSync(join(tmpdir(), 'plantool-home-'));

import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { initProject, openProject } from '../src/index.js';
import { onboardText } from '../src/onboard.js';

const run = promisify(execFile);
const bin = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'plantool.js');
async function project(t:TestContext) { const cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'plantool wf ')); t.after(() => fs.rm(cwd, { recursive: true, force: true })); await initProject({ cwd, name: 'WF' }); return openProject({ cwd }); }

test('ticket kind defaults to task and rejects unknown kinds', async t => {
  const p = await project(t);
  assert.equal((await p.tickets.create({ title: 'a' })).kind, 'task');
  assert.equal((await p.tickets.create({ title: 'b', kind: 'bug' })).kind, 'bug');
  await assert.rejects(() => p.tickets.create(malformed<Parameters<typeof p.tickets.create>[0]>({title:'c',kind:'service'})), { code: 'VALIDATION' });
});

test('new features stay in planning until they are moved to todo', async t => {
  const p = await project(t);
  const task = await p.tickets.create({ title: 'A task' });
  const feature = await p.tickets.create({ title: 'A feature', kind: 'feature' });
  const child = await p.tickets.create({ title: 'Implementation task', parentId: feature.id });
  assert.equal(task.status, 'todo');
  assert.equal(feature.status, 'in_planning');
  assert.equal((await p.tickets.readiness(feature.id)).ready, false);
  assert.match((await p.tickets.readiness(feature.id)).reasons.join('; '), /still in planning/);
  assert.equal((await p.tickets.readiness(child.id)).ready, false);
  assert.match((await p.tickets.readiness(child.id)).reasons.join('; '), /ancestor .* is in planning/);
  assert.deepEqual((await p.next()).map((x:{id:string}) => x.id), [task.id]);
  await assert.rejects(() => p.claim(feature.id, { agent: 'agent' }), { code: 'CONFLICT' });
  await assert.rejects(() => p.claim(child.id, { agent: 'agent' }), { code: 'CONFLICT' });
  await p.tickets.update(feature.id, { status: 'todo' });
  assert.ok((await p.next()).some(x => x.id === child.id));
  assert.ok(!(await p.next()).some(x => x.id === feature.id));
  await p.tickets.update(child.id, { status: 'done' });
  assert.ok((await p.next()).some(x => x.id === feature.id));
});

test('a parent cannot be done while descendants or blockers are open unless forced', async t => {
  const p = await project(t);
  const header = await p.tickets.create({ title: 'Header' }), subnav = await p.tickets.create({ title: 'Subnav', parentId: header.id });
  const deep = await p.tickets.create({ title: 'Subnav item', parentId: subnav.id });
  await assert.rejects(() => p.tickets.update(header.id, { status: 'done' }), { code: 'OPEN_WORK' });
  await p.tickets.update(deep.id, { status: 'done' }); await p.tickets.update(subnav.id, { status: 'done' });
  const blocker = await p.tickets.create({ title: 'Design tokens' }); await p.relations.add(blocker.id, header.id, 'blocks');
  await assert.rejects(() => p.tickets.update(header.id, { status: 'done' }), { code: 'OPEN_WORK' });
  assert.equal((await p.tickets.update(header.id, { status: 'done' }, { force: true })).status, 'done');
});

test('next ranks ready leaves and respects inherited blockers and priorities', async t => {
  const p = await project(t);
  const api = await p.tickets.create({ title: 'User service', priority: 'urgent' });
  const getUser = await p.tickets.create({ title: 'getUser', parentId: api.id });
  const low = await p.tickets.create({ title: 'Docs for getUser', parentId: api.id, priority: 'low' });
  const cart = await p.tickets.create({ title: 'Cart' }), addItem = await p.tickets.create({ title: 'addItem', parentId: cart.id });
  await p.relations.add(api.id, cart.id, 'blocks');
  const other = await p.tickets.create({ title: 'Footer' });
  const ids = (await p.next({ limit: 10 })).map((x:{id:string}) => x.id);
  assert.equal(ids[0], getUser.id, 'urgent inherited and unblocks the cart subtree');
  assert.ok(ids.includes(other.id) && ids.includes(low.id));
  assert.ok(!ids.includes(addItem.id) && !ids.includes(cart.id) && !ids.includes(api.id), 'blocked ancestor and open-children parents are not ready');
  assert.ok(ids.indexOf(other.id) < ids.indexOf(low.id), 'explicit low stays low');
  const first = (await p.next({ limit: 1 }))[0];
  assert.equal(first.effectivePriority, 'urgent'); assert.ok(first.reasons.some(r => r.includes('unblocks')));
});

test('claim, lease expiry, release and done report newly ready tickets', async t => {
  const p = await project(t);
  const a = await p.tickets.create({ title: 'Contract' }), b = await p.tickets.create({ title: 'Consumer' });
  await p.relations.add(a.id, b.id, 'blocks');
  await assert.rejects(() => p.claim(b.id, { agent: 'one' }), { code: 'CONFLICT' });
  const claimed = await p.claim(a.id, { agent: 'one' });
  assert.equal(claimed.status, 'in_progress'); assert.equal(present(claimed.assignee).agent, 'one');
  await assert.rejects(() => p.claim(a.id, { agent: 'two' }), { code: 'CONFLICT' });
  assert.ok(!(await p.next()).some(x => x.id === a.id));
  const later = Date.now() + 2 * 3600_000;
  assert.ok((await p.next({ now: later })).some(x => x.id === a.id), 'expired lease is offered again');
  assert.equal(present((await p.claim(a.id, { agent: 'two', now: later })).assignee).agent, 'two');
  await assert.rejects(() => p.release(a.id, { agent: 'one' }), { code: 'CONFLICT' });
  assert.equal((await p.release(a.id, { agent: 'two' })).status, 'todo');
  await p.claim(a.id, { agent: 'two' });
  const r = await p.finish(a.id, { agent: 'two', note: 'Implemented and tested' });
  assert.equal(r.ticket.status, 'done'); assert.equal(r.ticket.assignee, null);
  assert.deepEqual(r.unblocked.map((x:{id:string}) => x.id), [b.id]);
  assert.equal((await p.comments.list(a.id))[0].author, 'two');
});

test('concurrent claims by different agents leave exactly one owner', async t => {
  const p = await project(t); const a = await p.tickets.create({ title: 'Race' });
  const results = await Promise.allSettled(['x', 'y', 'z'].map(agent => p.claim(a.id, { agent })));
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
});

test('agent onboard prints the briefing and writes nothing', async t => {
  const p = await project(t); const before = await fs.readdir(p.root);
  const text = onboardText();
  assert.match(text, /## Keep what you learned/); assert.match(text, /configured Plantool MCP server/); assert.match(text, /Do not tell every new session to rerun this briefing/); assert.match(text, /MCP must be configured in the agent host/); assert.match(text, /outside `\.plan\/`/);
  for (const word of ['plantool guide', 'implements', 'blocks', 'todo', 'in_progress', 'MCP', 'Language', 'in English']) assert.ok(text.includes(word), `briefing mentions ${word}`);
  assert.deepEqual(await fs.readdir(p.root), before);
});

test('CLI exposes next, claim, done and relation remove', async t => {
  const p = await project(t); const cwd = p.root; const cli = (...a:string[]) => run(process.execPath, [bin, ...a], { cwd, env: { ...process.env, PLANTOOL_AGENT: 'cli-agent' } });
  const a = JSON.parse((await cli('ticket', 'create', '--title', 'A', '--kind', 'feature', '--status', 'todo', '--priority', 'high', '--labels', 'x,y', '--format', 'json')).stdout);
  assert.equal(a.kind, 'feature'); assert.deepEqual(a.labels, ['x', 'y']);
  const b = JSON.parse((await cli('ticket', 'create', '--title', 'B', '--format', 'json')).stdout);
  await cli('relation', 'add', a.id, b.id, 'blocks');
  assert.deepEqual(JSON.parse((await cli('next', '--format', 'json')).stdout).map((x:{id:string}) => x.id), [a.id]);
  await cli('claim', a.id);
  const done = JSON.parse((await cli('done', a.id, '--note', 'ok', '--format', 'json')).stdout);
  assert.deepEqual(done.unblocked.map((x:{id:string}) => x.id), [b.id]);
  await cli('relation', 'remove', a.id, b.id, 'blocks');
  assert.equal((await p.relations.list()).length, 0);
});

test('finishing a ticket with an active claim needs the claimant or force', async t => {
  const p = await project(t);
  const a = await p.tickets.create({ title: 'Claimed work' });
  await p.claim(a.id, { agent: 'one' });
  await assert.rejects(p.finish(a.id, { note: 'no identity' }), { code: 'CONFLICT' });
  await assert.rejects(p.finish(a.id, { agent: 'two', note: 'someone else' }), { code: 'CONFLICT' });
  assert.equal((await p.finish(a.id, { agent: 'one', note: 'mine' })).ticket.status, 'done');
});

test('runtime planning constants have one immutable TypeScript source', async () => {
  const canonical = await import('../src/planning-types.ts');
  const publicApi = await import('../src/index.js');
  const workflow = await import('../src/workflow.js');
  assert.equal(publicApi.DEFAULT_STATUSES, canonical.DEFAULT_STATUSES);
  assert.equal(publicApi.RELATION_TYPES, canonical.RELATION_TYPES);
  assert.equal(publicApi.TICKET_KINDS, canonical.TICKET_KINDS);
  assert.equal(workflow.PRIORITY_RANK, canonical.PRIORITY_RANK);
  assert.deepEqual([...canonical.DEFAULT_STATUSES], ['todo','in_planning','in_progress','done','cancelled']);
  assert.ok(Object.isFrozen(canonical.DEFAULT_STATUSES));
  assert.ok(Object.isFrozen(canonical.TICKET_KINDS));
  assert.ok(Object.isFrozen(canonical.RELATION_TYPES));
  assert.ok(Object.isFrozen(canonical.PRIORITY_RANK));
});

test('workflow key and UUID share one canonical lock across separate project handles', async t => {
  const p=await project(t), a=await p.tickets.create({title:'Canonical lock'});
  const p2=await openProject({cwd:p.root});
  const {checkoutLockPath,withTicketLock}=await import('../src/checkout-lock.ts');
  const key=present(p.ticketKey(a)), lock=await checkoutLockPath(p,'ticket-workflow-'+a.id);
  const {promise:gate,resolve:unblock}=Promise.withResolvers<void>(),{promise:ready,resolve:entered}=Promise.withResolvers<void>();
  const held=withTicketLock(p,key,async id=>{assert.equal(id,a.id);entered();await gate;});
  await ready;
  let secondEntered=false;
  const second=withTicketLock(p2,a.id,()=>{secondEntered=true;});
  try {
    assert.ok((await fs.stat(lock)).isDirectory());
    await new Promise(r=>setTimeout(r,120));
    assert.equal(secondEntered,false,'UUID must wait for the key lock');
  } finally {unblock();await Promise.all([held,second]);}
  assert.equal(secondEntered,true);
  const race=await Promise.allSettled([p.claim(key,{agent:'alice'}),p2.claim(a.id,{agent:'bob'})]);
  assert.equal(race.filter(r=>r.status==='fulfilled').length,1);
  assert.equal(present(race.find(r=>r.status==='rejected')).reason.code,'CONFLICT');
  const owner=present((await p.tickets.get(a.id)).assignee).agent;
  assert.equal((await p.release(key,{agent:owner})).status,'todo');
  await p2.claim(a.id,{agent:owner});
  assert.equal((await p.finish(key,{agent:owner,note:'Key-based completion'})).ticket.status,'done');
  assert.equal((await p.comments.list(a.id))[0].body,'Key-based completion');
});

test('checkout lock refuses traversal and never steals an old live lock', async t => {
  const p=await project(t);
  const {checkoutLockPath,withLock,withTicketLock}=await import('../src/checkout-lock.ts');
  let ran=false;
  for(const key of ['../other','a/b','a\\b','',null]) await assert.rejects(()=>withLock(p,malformed<string>(key),()=>{ran=true;}),{code:'VALIDATION'});
  await assert.rejects(()=>withTicketLock(p,'../other',()=>{ran=true;}),{code:'VALIDATION'});
  assert.equal(ran,false);
  const key='ticket-number', lock=await checkoutLockPath(p,key);
  const {promise:gate,resolve:unblock}=Promise.withResolvers<void>(),{promise:ready,resolve:entered}=Promise.withResolvers<void>();
  const held=withLock(p,key,async()=>{entered();await gate;});
  await ready;
  const past=new Date(Date.now()-60000);
  try {
    await fs.utimes(lock,past,past);
    await assert.rejects(()=>withLock(p,malformed<string>(key),()=>{ran=true;}),{code:'CONFLICT'});
    assert.equal(ran,false);
    assert.ok((await fs.stat(lock)).isDirectory());
  } finally {unblock();await held;}
  assert.equal(await withLock(p,key,()=>42),42);
  await assert.rejects(fs.access(lock),{code:'ENOENT'});
});

test('typed workflow rejects malformed options before mutation and normalizes agent identity', async t=>{
  const p=await project(t), a=await p.tickets.create({title:'Validated'});
  const before=await p.tickets.getVersioned(a.id);
  for(const options of [null, [], {}, {agent:' '},{agent:'a',force:'false'},{agent:'a',now:Infinity},{agent:'a',now:'1'},{agent:'a',leaseMinutes:0},{agent:'a',leaseMinutes:1e100}])
    await assert.rejects(()=>p.claim(a.id,malformed<Parameters<typeof p.claim>[1]>(options)),{code:'VALIDATION'});
  for(const options of [null,[],{force:'false'},{agent:42}]) await assert.rejects(()=>p.release(a.id,malformed<Parameters<typeof p.release>[1]>(options)),{code:'VALIDATION'});
  for(const options of [null,[],{force:'false'},{note:42},{outcome:'bad'},{outcome:{changedFiles:'bad'}}]) await assert.rejects(()=>p.finish(a.id,malformed<Parameters<typeof p.finish>[1]>(options)),{code:'VALIDATION'});
  assert.equal((await p.tickets.getVersioned(a.id)).revision,before.revision);
  await p.claim(a.id,{agent:' Alice '});
  await p.claim(a.id,{agent:'Alice'});
  const result=await p.finish(a.id,{agent:' Alice ',note:'Done',outcome:{verifiedBy:'test',changedFiles:['a.ts']}});
  assert.equal(result.ticket.status,'done');
  assert.equal(present(result.comment).author,'Alice');
});

test('typed workflow adapters preserve legacy entry points and actual project behavior', async t => {
  const typed = await import('../src/workflow.ts');
  const legacy = await import('../src/workflow.js');
  const { dependencies } = await import('../src/roadmap-deps.js');
  const { relationGraph } = await import('../src/relation-graph.js');
  for (const name of ['workGraph','nextTickets','claimTicket','releaseTicket','finishTicket','withLock','isFinished','readinessOf','TICKET_KINDS','PRIORITY_RANK'] as const) {
    assert.equal(legacy[name], typed[name], name);
  }
  assert.equal(dependencies, typed.dependencies);
  assert.equal(relationGraph, typed.relationGraph);
  const p = await project(t);
  const a = await p.tickets.create({ title: 'API' });
  const b = await p.tickets.create({ title: 'Consumer' });
  await p.relations.add(a.id, b.id, 'blocks');
  const graph = await typed.workGraph(p);
  assert.deepEqual(graph.openBlockers(b.id).map(t => t.id), [a.id]);
  const options = { now: Date.now(), includeSharedClaims: false };
  assert.deepEqual(await typed.nextTickets(p, options), await p.next(options));
  assert.deepEqual(await typed.dependencies(p), await p.deps());
  assert.deepEqual(await typed.relationGraph(p), await p.relationGraph());
  await typed.claimTicket(p, present(p.ticketKey(a)), { agent: 'adapter' });
  assert.equal(present((await p.tickets.get(a.id)).assignee).agent, 'adapter');
  assert.equal((await typed.releaseTicket(p, a.id, { agent: 'adapter' })).status, 'todo');
  await p.claim(a.id, { agent: 'adapter' });
  const result = await typed.finishTicket(p, present(p.ticketKey(a)), { agent: 'adapter', note: 'Verified' });
  assert.equal(result.ticket.status, 'done');
  assert.deepEqual(result.unblocked.map(t => t.id), [b.id]);
  assert.equal(present(result.comment).body, 'Verified');
});
