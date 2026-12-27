import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import * as publicApi from '../src/index.ts';
import * as errors from '../src/errors.ts';
import { uuidv7, deriveKey, ticketKey, canonical, stableJson, hash, validIsoDate, checkId, idPath, exists, assertSafePath } from '../src/storage-primitives.ts';

test('strict storage primitives preserve historic public error/ID identities and canonical bytes',()=>{
  const codes={PlanError:'PLANTOOL_ERROR',NotFoundError:'NOT_FOUND',ValidationError:'VALIDATION',CycleError:'CYCLE',ConflictError:'CONFLICT',UnsupportedSchemaVersionError:'UNSUPPORTED_SCHEMA_VERSION',StorageError:'STORAGE',OpenWorkError:'OPEN_WORK'};
  for(const [name,code] of Object.entries(codes) as [keyof typeof codes,string][]){
    assert.equal(publicApi[name],errors[name]);
    const e=new errors[name]('message');
    assert.equal(e.code,code);assert.equal(e.name,name);assert.deepEqual(e.details,{});
    assert.ok(e instanceof publicApi.PlanError);
  }
  assert.equal(publicApi.uuidv7,uuidv7);assert.equal(publicApi.deriveKey,deriveKey);assert.equal(publicApi.ticketKey,ticketKey);
  const ts=1780000000000,id=uuidv7(ts);checkId(id);
  assert.equal(parseInt(id.replaceAll('-','').slice(0,12),16),ts);
  assert.match(id,/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
  assert.notEqual(uuidv7(ts),id);assert.throws(()=>checkId([id]),errors.ValidationError);
  assert.throws(()=>checkId('../outside'),errors.ValidationError);
  assert.equal(deriveKey('Mimico Active Ragdoll'),'MAR');
  assert.equal(ticketKey({key:'PLAN'},{number:3}),'PLAN-3');
  assert.equal(ticketKey({key:'PLAN'},{number:'3'}),null);
  const record={z:1,nested:{z:2,a:3},a:[{b:1,a:2},'x'],ignored:undefined};
  assert.equal(canonical(record),JSON.stringify(record,null,2)+'\n');
  assert.equal(stableJson(record),'{"a":[{"a":2,"b":1},"x"],"nested":{"a":3,"z":2},"z":1}');
  assert.equal(hash('abc'),'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.equal(validIsoDate('2026-02-29',true),false);assert.equal(validIsoDate('2024-02-29',true),true);
  assert.equal(validIsoDate('2026-12-25'),false);assert.equal(validIsoDate('2026-12-25T12:15:00Z'),true);
});

test('typed path helpers reject traversal and symlink without touching external files',async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'plantool-primitives-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const plan=path.join(root,'.plan'),outside=path.join(root,'outside');
  await fs.mkdir(plan);await fs.mkdir(outside);
  const id=uuidv7(),file=idPath(path.join(plan,'tickets'),id);
  assert.equal(file,path.join(plan,'tickets',id.slice(0,2),id+'.json'));
  assert.equal(await exists(file),false);await assertSafePath(plan,file);
  await assert.rejects(assertSafePath(plan,path.join(outside,'unsafe.json')),errors.ValidationError);
  await fs.symlink(outside,path.join(plan,'tickets'),'junction');
  await assert.rejects(assertSafePath(plan,file),errors.ValidationError);
  assert.deepEqual(await fs.readdir(outside),[]);
});
