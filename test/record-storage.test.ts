import test, {type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { _store as legacyStore, initProject, openProject } from '../src/index.ts';
import { _store, readJson, writeJson, listJson, folderStamp } from '../src/record-storage.ts';
import { canonical, hash, idPath, uuidv7 } from '../src/storage-primitives.ts';
import { ValidationError, ConflictError, NotFoundError, UnsupportedSchemaVersionError } from '../src/errors.ts';

async function host(t:TestContext) {
  const cwd=await fs.mkdtemp(path.join(os.tmpdir(),'plantool-record-store-'));
  t.after(()=>fs.rm(cwd,{recursive:true,force:true}));
  await initProject({cwd});
  return openProject({cwd,cache:true});
}

test('typed record storage preserves atomic canonical bytes, revision conflicts and legacy store identity',async t=>{
  const p=await host(t),id=uuidv7(),folder='components';
  assert.equal(legacyStore,_store);
  const rec={schemaVersion:1 as const,id,name:'First',properties:{value:1}};
  const file=idPath(path.join(p.dir,folder),id);
  await assert.rejects(readJson(file),NotFoundError);
  const stored=await writeJson(p,folder,rec,{create:true});
  assert.equal(stored,rec);
  const bytes=await fs.readFile(file,'utf8');
  assert.equal(bytes,canonical(rec));
  const first=await readJson(file);
  assert.equal(first.revision,hash(bytes));assert.deepEqual(first.value,rec);
  await assert.rejects(writeJson(p,folder,rec,{create:true}),ConflictError);
  const next={...rec,name:'Other'};
  await writeJson(p,folder,next,{expectedRevision:first.revision});
  await assert.rejects(writeJson(p,folder,rec,{expectedRevision:first.revision}),ConflictError);
  assert.equal((await readJson(file)).value.name,'Other');
  assert.equal((await fs.readdir(path.dirname(file))).some(f=>f.endsWith('.tmp')),false);
  await fs.writeFile(file,JSON.stringify({...next,id:uuidv7()}));
  await assert.rejects(_store.get(p,folder,id),ValidationError);
  await assert.rejects(listJson(p,folder),ValidationError);
  await fs.writeFile(file,JSON.stringify({...next,schemaVersion:9}));
  await assert.rejects(readJson(file),UnsupportedSchemaVersionError);
  await fs.writeFile(file,'null');
  await assert.rejects(readJson(file),ValidationError);
});

test('record cache detects equal-size atomic replacement with same mtime and rejects swapped directory',async t=>{
  const p=await host(t),folder='components',id=uuidv7();
  const first={schemaVersion:1 as const,id,name:'First'},second={...first,name:'Other'};
  await writeJson(p,folder,first,{create:true});
  const file=idPath(path.join(p.dir,folder),id);
  const preserved=new Date('2020-01-01T00:00:00Z');
  await fs.utimes(file,preserved,preserved);
  const before=await folderStamp(p,folder,'.json');
  const records=await listJson(p,folder);
  assert.equal(records[0].name,'First');assert.ok(Object.isFrozen(records[0]));
  const temp=file+'.swap';
  await fs.writeFile(temp,canonical(second));await fs.utimes(temp,preserved,preserved);
  await fs.rename(temp,file);
  assert.equal((await fs.stat(file)).mtimeMs,preserved.getTime());
  assert.equal(canonical(first).length,canonical(second).length);
  const after=await folderStamp(p,folder,'.json');assert.notEqual(before.stamp,after.stamp);
  assert.equal((await listJson(p,folder))[0].name,'Other');
  const moved=path.join(p.root,'moved-components');
  await fs.rename(path.join(p.dir,folder),moved);
  await fs.symlink(moved,path.join(p.dir,folder),'junction');
  await assert.rejects(listJson(p,folder),ValidationError);
});
