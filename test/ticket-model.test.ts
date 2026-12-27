import test, {type TestContext} from 'node:test';
import type {TicketCreateInput,TicketPatch} from '../src/planning-types.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { initProject, openProject } from '../src/index.js';

async function project(t:TestContext) {
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'plantool ticket input '));
  t.after(() => fs.rm(cwd, { recursive: true, force: true }));
  await initProject({ cwd });
  return openProject({ cwd });
}

test('invalid input envelopes and reserved metadata cannot change tickets', async t => {
  const p = await project(t);
  const a = await p.tickets.create({ title: 'Valid' });
  const before = await p.tickets.getVersioned(a.id);
  for (const input of [null, [], 'text', {title:'Bad', status:''}, {title:'Bad', status:null}, {title:'Bad', parentId:0}, {title:'Bad', number:99}, {title:'Bad', assignee:null}, {title:'Bad', requestHash:'f'.repeat(64)}]) {
    await assert.rejects(() => p.tickets.create(input as TicketCreateInput) /* deliberately malformed runtime input */, { code: 'VALIDATION' });
  }
  for (const patch of [null, [], 'text', {status:''}, {status:null}, {status:undefined}, {description:undefined}, {labels:undefined}, {parentId:0}, {number:99}, {id:a.id}, {completedAt:undefined}, {requestKey:'create-request-00000001'}, {assignee:{agent:'A',expiresAt:123}}]) {
    await assert.rejects(() => p.tickets.update(a.id, patch as TicketPatch) /* deliberately malformed runtime input */, { code: 'VALIDATION' });
    assert.equal((await p.tickets.getVersioned(a.id)).revision, before.revision);
  }
  assert.equal((await p.tickets.list()).length, 1);
});

test('legacy metadata and custom statuses remain supported; malformed records reported', async t => {
  const p = await project(t);
  await p.saveConfig({...p.config, statuses:[...p.config.statuses,'review']});
  const a = await p.tickets.create({title:'Custom',status:'review',properties:{customKey:'value'}});
  const file = path.join(p.dir,'tickets',a.id.slice(0,2),a.id+'.json');
  await fs.writeFile(file, JSON.stringify({...a, vendorExtension:{preserve:true}}));
  const result = await p.tickets.update(a.id,{title:'Updated'});
  assert.equal(result.status,'review');
  assert.deepEqual(result.properties,{customKey:'value'});
  assert.deepEqual(result.vendorExtension,{preserve:true});
  assert.equal((await p.validate()).valid,true);
  await fs.writeFile(file,JSON.stringify({...result,status:null}));
  assert.equal((await p.validate()).valid,false);
});
