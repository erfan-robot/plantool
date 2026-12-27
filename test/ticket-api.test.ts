import test, {type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { initProject, openProject, uuidv7 } from '../src/index.js';

import {present,malformed} from './typed-fixtures.ts';
async function project(t:TestContext) {
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'plantool ticket API '));
  t.after(() => fs.rm(cwd, { recursive: true, force: true }));
  await initProject({ cwd, key:'TAPI' });
  return openProject({ cwd, cache:true });
}

test('ticket lifecycle validates revision, force and list options before mutation', async t => {
  const p = await project(t);
  const a = await p.tickets.create({ title: 'Parent' });
  const b = await p.tickets.create({ title: 'Child', parentId: 'TAPI-1' });
  const before = await p.tickets.getVersioned(a.id);
  for (const options of [null, [], {force:'false'}, {force:1}, {expectedRevision:0}, {expectedRevision:''}]) {
    await assert.rejects(() => p.tickets.update(a.id,{status:'done'},malformed<Parameters<typeof p.tickets.update>[2]>(options)),{code:'VALIDATION'});
    assert.equal((await p.tickets.getVersioned(a.id)).revision,before.revision);
  }
  await assert.rejects(()=>p.tickets.update(a.id,{status:'done'},{force:false}),{code:'OPEN_WORK'});
  for (const options of [null, [], {limit:-1}, {limit:'2'}, {limit:1.5}, {parentId:0}]) {
    await assert.rejects(()=>p.tickets.list(malformed<Parameters<typeof p.tickets.list>[0]>(options)),{code:'VALIDATION'});
  }
  assert.deepEqual((await p.tickets.list({parentId:'TAPI-1',limit:Infinity})).map(x=>x.id),[b.id]);
  assert.deepEqual(await p.tickets.list({limit:0}),[]);
  await assert.rejects(()=>p.tickets.readiness(uuidv7()),{code:'NOT_FOUND'});
  await assert.rejects(()=>p.tickets.create({title:'Invalid parent',parentId:uuidv7()}),{code:'NOT_FOUND'});
  await p.tickets.update(b.id,{status:'done'});
  const done=await p.tickets.update(a.id,{status:'done'},{expectedRevision:before.revision});
  assert.equal(done.completedAt,done.updatedAt);
});

test('simultaneous opposite moves cannot both commit a hierarchy cycle', async t => {
  const p=await project(t), q=await openProject({cwd:p.root,cache:true});
  const a=await p.tickets.create({title:'A'}),b=await p.tickets.create({title:'B'});
  const results=await Promise.allSettled([p.tickets.move(a.id,b.id),q.tickets.move(b.id,a.id)]);
  assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
  assert.equal(present(results.find(x=>x.status==='rejected')).reason.code,'CYCLE');
  assert.equal((await p.validate()).valid,true);
  const decision=await p.tickets.create({title:'Decision',kind:'decision'});
  const option=await p.tickets.create({title:'Option',kind:'option',parentId:decision.id});
  await assert.rejects(()=>p.tickets.move(option.id,a.id),{code:'VALIDATION'});
  assert.equal((await p.tickets.get(option.id)).parentId,decision.id);
});

test('parent lookup refuses links to files outside the canonical store', async t => {
  const p=await project(t);
  const parent=await p.tickets.create({title:'Parent'});
  const file=path.join(p.dir,'tickets',parent.id.slice(0,2),parent.id+'.json');
  const external=await fs.mkdtemp(path.join(os.tmpdir(),'plantool external parent '));
  t.after(()=>fs.rm(external,{recursive:true,force:true}));
  const shard=path.dirname(file), targetShard=path.join(external,'shard');
  await fs.rename(shard,targetShard);
  await fs.symlink(targetShard,shard,'junction');
  const target=path.join(targetShard,parent.id+'.json');
  await assert.rejects(()=>p.tickets.create({title:'Unsafe child',parentId:parent.id}),{code:'VALIDATION'});
  assert.equal(JSON.parse(await fs.readFile(target,'utf8')).id,parent.id);
});
