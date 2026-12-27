import test,{type TestContext} from 'node:test';
import {present} from './typed-fixtures.ts';
import type {RpcResponse} from '../src/mcp.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { initProject, openProject } from '../src/index.js';
import { closeCaches } from '../src/semantic.js';
import { createMcpHandler, MCP_PROTOCOL } from '../src/mcp.js';

process.env.PLANTOOL_EMBEDDER = 'hash';
async function setup(t:TestContext) {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'plantool-mcp-home-')); const prev = process.env.PLANTOOL_HOME; process.env.PLANTOOL_HOME = home;
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'plantool-mcp-'));
  t.after(async () => { closeCaches(); process.env.PLANTOOL_HOME = prev; await fs.rm(home, { recursive: true, force: true }); await fs.rm(cwd, { recursive: true, force: true }); });
  await initProject({ cwd, name: 'Mcp', key: 'MCP' });
  return openProject({ cwd });
}
function rpcResult<T>(response:RpcResponse|null):T {
  assert.ok(response&&"result" in response);return response.result as T;
}
function rpcError(response:RpcResponse|null){
  assert.ok(response&&"error" in response);return response.error;
}
interface ToolReply {isError?:boolean;content?:{text:string}[];}
let nextId = 1;
const call = async (handle:ReturnType<typeof createMcpHandler>, name:string, args:Record<string,unknown> = {}) => {
  const res = await handle({ jsonrpc: '2.0', id: nextId++, method: 'tools/call', params: { name, arguments: args } });
  assert.ok(res);
  const result='result' in res?res.result as ToolReply:undefined;
  const text=result?.content?.[0]?.text??('error' in res?res.error.message:undefined);
  return {isError:!!result?.isError,text:present(text),json:()=>JSON.parse(present(present(result).content)[0].text)};
};

test('the handshake names the server and notifications get no answer', async t => {
  const p = await setup(t); const handle = createMcpHandler(p, { agent: 'claude' });
  const init = rpcResult<{protocolVersion:string;serverInfo:{name:string};instructions:string}>(await handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }));
  assert.equal(init.protocolVersion, MCP_PROTOCOL);
  assert.equal(init.serverInfo.name, 'plantool');
  assert.match(init.instructions, /plantool_next/);
  assert.equal(await handle({ jsonrpc: '2.0', method: 'notifications/initialized' }), null);
  assert.equal(rpcError(await handle({ jsonrpc: '2.0', id: 9, method: 'nope' })).code, -32601);
  assert.throws(() => createMcpHandler(p, {}), /agent name/);
});

test('no tool lets the caller choose who decides or who owns a decision', async t => {
  const p = await setup(t); const handle = createMcpHandler(p, { agent: 'claude' });
  const tools = rpcResult<{tools:{name:string;inputSchema:{properties?:Record<string,unknown>}}[]}>(await handle({ jsonrpc: '2.0', id: 2, method: 'tools/list' })).tools;
  assert.ok(tools.length >= 15);
  for (const tool of tools) {
    const props = Object.keys(tool.inputSchema.properties ?? {});
    assert.ok(!props.includes('by') && !props.includes('owner') && !props.includes('author') && !props.includes('agent') && !props.includes('createdBy'), tool.name);
    assert.match(tool.name, /^plantool_/);
  }
});

test('the agent works the loop: next, claim, todo, done; the name comes from the server', async t => {
  const p = await setup(t); const handle = createMcpHandler(p, { agent: 'claude' });
  await p.tickets.create({ title: 'Write the docs', todos: [{ text: 'outline', met: false }, { text: 'review', met: false }] });
  const next = await call(handle, 'plantool_next', { limit: 3 });
  assert.equal(next.json()[0].key, 'MCP-1');
  assert.equal((await call(handle, 'plantool_claim', { ticket: 'MCP-1' })).isError, false);
  const todo = await call(handle, 'plantool_todo', { ticket: 'MCP-1', n: 1 });
  assert.deepEqual(todo.json()[0], { n: 1, met: true, text: 'outline' });
  const renamed = await call(handle, 'plantool_todo', { ticket: 'MCP-1', n: 2, text: 'review with the owner' });
  assert.equal(renamed.json()[1].text, 'review with the owner');
  assert.equal((await call(handle, 'plantool_todo', { ticket: 'MCP-1', n: 9 })).isError, true);
  const done = await call(handle, 'plantool_done', { ticket: 'MCP-1', note: 'docs written', verified: 'read through' });
  assert.equal(done.json().ticket.status, 'done');
  const stored = await p.tickets.get('MCP-1');
  assert.equal((stored.outcome as {summary:string;verifiedBy:string}).summary, 'docs written');
  assert.equal((stored.outcome as {summary:string;verifiedBy:string}).verifiedBy, 'read through');
});

test('a person decides; the agent cannot, and the agent can decide its own question', async t => {
  const p = await setup(t); const handle = createMcpHandler(p, { agent: 'claude' });
  await p.decisions.ask('Which vendor?', { owner: 'human', options: ['Acme', 'Beta'] });
  const human = await call(handle, 'plantool_decisions', { all: false });
  const decision = present((human.json() as {question:string;owner:string;id:string;key?:string}[]).find(d=>d.question==='Which vendor?'));
  assert.equal(decision.owner, 'human');
  const option = (await p.tickets.list()).find(x => x.kind === 'option' && x.parentId === decision.id);
  const refused = await call(handle, 'plantool_decision_decide', { decision: decision.key ?? decision.id, option: present(option).id, why: 'cheapest' });
  assert.equal(refused.isError, true);
  assert.match(refused.text, /CONFLICT/);
  assert.equal(present((await p.decisions.list({ all: true })).find(d => d.id === decision.id)).status, 'open');

  const ask = await call(handle, 'plantool_decision_ask', { question: 'Which colour?', options: ['Blue', 'Green'], why: 'for the header' });
  assert.equal(ask.isError, false);
  const own = present((await p.decisions.list()).find(d => d.question === 'Which colour?'));
  assert.equal(own.owner, 'agent');
  const blue = (await p.tickets.list()).find(x => x.kind === 'option' && x.parentId === own.id);
  assert.equal((await call(handle, 'plantool_decision_decide', { decision: own.id, option: present(blue).id, why: 'matches the logo' })).isError, false);
});

test('the read tools answer, and an unknown topic or ticket is reported as a tool error', async t => {
  const p = await setup(t); const handle = createMcpHandler(p, { agent: 'claude' });
  const t1 = await p.tickets.create({ title: 'Login page', description: 'Email and password.' });
  assert.equal((await call(handle, 'plantool_ticket_show', { ticket: p.ticketKey(t1) })).json().key, 'MCP-1');
  assert.equal((await call(handle, 'plantool_ticket_list', { status: 'todo' })).json().length, 1);
  await p.tickets.create({ title: 'Planned feature', kind: 'feature' });
  assert.equal((await call(handle, 'plantool_ticket_list', { status: 'in_planning' })).json().length, 1);
  assert.match((await call(handle, 'plantool_guide', {})).json().topics.join(','), /decisions/);
  assert.match((await call(handle, 'plantool_guide', { topic: 'workflow' })).json().text, /Working the plan/);
  assert.equal((await call(handle, 'plantool_guide', { topic: 'nope' })).isError, true);
  const missing = await call(handle, 'plantool_ticket_show', { ticket: 'MCP-99' });
  assert.equal(missing.isError, true);
  assert.match(missing.text, /NOT_FOUND/);
});

test('create and update tickets, add comments and relations as the agent', async t => {
  const p = await setup(t); const handle = createMcpHandler(p, { agent: 'codex' });
  const created = await call(handle, 'plantool_ticket_create', { title: 'Add search', why: 'people look for things', accept: ['finds a ticket'], todo: ['index', 'query'] });
  assert.equal(created.json().key, 'MCP-1');
  assert.equal(created.json().createdBy, 'codex');
  assert.equal((await call(handle, 'plantool_ticket_update', { ticket: 'MCP-1', accept: ['finds a ticket', 'ranks it'] })).isError, false);
  assert.equal(present((await p.tickets.get('MCP-1')).acceptance).length, 2);
  assert.equal((await call(handle, 'plantool_ticket_update', { ticket: 'MCP-1' })).isError, true);
  assert.equal((await call(handle, 'plantool_comment_add', { ticket: 'MCP-1', body: 'start with the index' })).isError, false);
  assert.equal((await p.comments.list((await p.tickets.get('MCP-1')).id))[0].author, 'codex');
  await call(handle, 'plantool_ticket_create', { title: 'Index it' });
  assert.equal((await call(handle, 'plantool_relation_add', { source: 'MCP-2', target: 'MCP-1', type: 'blocks' })).isError, false);
  assert.equal((await call(handle, 'plantool_relation_add', { source: 'MCP-2', target: 'MCP-1', type: 'friends' })).isError, true);
});

test('MCP validates envelopes and arguments, rejects spoofed agent identity, and ignores mutation notifications',async t=>{
  const p=await setup(t), handle=createMcpHandler(p,{agent:'agent'});
  const ticket=await p.tickets.create({title:'Protected'});
  for(const msg of [null,[],42,{jsonrpc:'1.0',id:1,method:'ping'},{jsonrpc:'2.0',id:{},method:'ping'}]){
    assert.equal(rpcError(await handle(msg)).code,-32600);
  }
  assert.equal(rpcError(await handle({jsonrpc:'2.0',id:1,method:'tools/call',params:null})).code,-32602);
  for(const args of [null,[],{},{ticket:ticket.id,lease_minutes:-1},{ticket:ticket.id,lease_minutes:'60'},{ticket:ticket.id,agent:'imposter'}]){
    const res=await handle({jsonrpc:'2.0',id:5,method:'tools/call',params:{name:'plantool_claim',arguments:args}});
    assert.equal(rpcResult<ToolReply>(res).isError,true);
  }
  const note={jsonrpc:'2.0',method:'tools/call',params:{name:'plantool_claim',arguments:{ticket:ticket.id}}};
  assert.equal(await handle(note),null);
  assert.equal((await p.tickets.get(ticket.id)).status,'todo');
  assert.equal((await call(handle,'plantool_claim',{ticket:ticket.id})).isError,false);
  assert.equal(present((await p.tickets.get(ticket.id)).assignee).agent,'agent');
  const failed=await call(handle,'plantool_done',{ticket:ticket.id,note:42});
  assert.equal(failed.isError,true);
  assert.equal((await p.tickets.get(ticket.id)).status,'in_progress');
});
test('MCP stdio CLI keeps parsing after malformed JSON and emits only protocol lines',async t=>{
  const p=await setup(t);
  const {spawnSync}=await import('node:child_process');const {fileURLToPath}=await import('node:url');
  const cli=fileURLToPath(new URL('../bin/plantool.js',import.meta.url));
  const input=['not json',JSON.stringify(null),JSON.stringify({jsonrpc:'2.0',id:1,method:'initialize'}),JSON.stringify({jsonrpc:'2.0',method:'notifications/initialized'}),JSON.stringify({jsonrpc:'2.0',id:2,method:'ping'})].join('\n')+'\n';
  const child=spawnSync(process.execPath,[cli,'mcp','--agent','stdio-test'],{cwd:p.root,env:{...process.env,PLANTOOL_NO_REGISTER:'1'},encoding:'utf8',input,timeout:10000});
  assert.equal(child.status,0,child.stderr);
  const rows=child.stdout.trim().split('\n').map(line=>JSON.parse(line));
  assert.equal(rows.length,4);
  assert.equal(rows[0].error.code,-32700);assert.equal(rows[1].error.code,-32600);
  assert.equal(rows[2].id,1);assert.equal(rows[2].result.serverInfo.name,'plantool');
  assert.deepEqual(rows[3],{jsonrpc:'2.0',id:2,result:{}});
});

test('MCP context uses the same bounded packet and reports impossible budgets as tool errors',async t=>{
  const p=await setup(t), ticket=await p.tickets.create({title:'Context',description:'🚀'.repeat(2000)});
  await p.saveConfig({...p.config,checks:{quick:'deno test --changed'}});
  const handle=createMcpHandler(p,{agent:'claude'}), args={ticket:ticket.id,budget:1600};
  const reply=await call(handle,'plantool_context',args);
  assert.equal(reply.isError,false,reply.text);
  assert.deepEqual(reply.json().checks,{quick:'deno test --changed'});
  assert.deepEqual(reply.json(),JSON.parse(JSON.stringify(await p.context(ticket.id,{budget:1600}))));
  assert.ok(Buffer.byteLength(JSON.stringify(reply.json(),null,2))<=1600);
  const impossible=await call(handle,'plantool_context',{ticket:ticket.id,budget:512});
  assert.equal(impossible.isError,true);assert.match(impossible.text,/too small for essential metadata/);
});
