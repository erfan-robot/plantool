import test, {type TestContext} from 'node:test';
import {present} from './typed-fixtures.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { initProject, openProject } from '../src/index.ts';
import { registerProject, addProjectPath, removeProject, listProjects, pruneProjects, entryId } from '../src/registry.ts';

const cli = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'plantool.ts');
async function home(t:TestContext) { const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'plantool-home-')); const prev = process.env.PLANTOOL_HOME; process.env.PLANTOOL_HOME = dir; t.after(async () => { process.env.PLANTOOL_HOME = prev; await fs.rm(dir, { recursive: true, force: true }); }); return dir; }
async function proj(t:TestContext, name:string) { const cwd = await fs.mkdtemp(path.join(os.tmpdir(), `plantool reg ${name} `)); t.after(() => fs.rm(cwd, { recursive: true, force: true })); await initProject({ cwd, name }); return cwd; }

test('registry registers, lists, removes and prunes projects by root path', async t => {
  await home(t); const a = await proj(t, 'Shop'), b = await proj(t, 'Game Studio');
  await registerProject(await openProject({ cwd: a })); await registerProject(await openProject({ cwd: a }));
  await addProjectPath(path.join(b, '.plan'));
  let all = await listProjects(); assert.deepEqual(all.map(x => [x.name, x.key, x.available]), [['Game Studio', 'GS', true], ['Shop', 'SHOP', true]]);
  assert.equal(present(all.find(x => x.key === 'SHOP')).id, entryId(a));
  await removeProject('GS'); assert.deepEqual((await listProjects()).map(x => x.key), ['SHOP']);
  await addProjectPath(b); await fs.rm(path.join(b, '.plan'), { recursive: true, force: true });
  all = await listProjects(); assert.equal(present(all.find(x => x.root === path.resolve(b))).available, false);
  assert.equal((await pruneProjects()).length, 1); assert.deepEqual((await listProjects()).map(x => x.key), ['SHOP']);
  await assert.rejects(() => addProjectPath(os.tmpdir()), { code: 'NOT_FOUND' });
  await assert.rejects(() => removeProject('NOPE'), { code: 'NOT_FOUND' });
});

test('CLI registers projects automatically and lists them from any directory', async t => {
  const dir = await home(t); const a = await proj(t, 'Shop');
  const env:Record<string,string|undefined> = { ...process.env, PLANTOOL_HOME: dir }; delete env.PLANTOOL_NO_REGISTER;
  assert.equal(spawnSync(process.execPath, [cli, 'ticket', 'list'], { cwd: a, env, encoding: 'utf8' }).status, 0);
  const listed = spawnSync(process.execPath, [cli, 'projects', '--format', 'json'], { cwd: os.tmpdir(), env, encoding: 'utf8' });
  assert.equal(listed.status, 0, listed.stderr); assert.deepEqual(JSON.parse(listed.stdout).map((x:{key:string}) => x.key), ['SHOP']);
  const none = spawnSync(process.execPath, [cli, 'ticket', 'list'], { cwd: a, env: { ...env, PLANTOOL_NO_REGISTER: '1', PLANTOOL_HOME: path.join(dir, 'other') }, encoding: 'utf8' });
  assert.equal(none.status, 0); assert.equal(await fs.access(path.join(dir, 'other')).then(() => true, () => false), false);
});

test('registry refuses corrupt envelopes and retains unknown metadata and legacy missing names', async t=>{
  const dir=await home(t), a=await proj(t,'Shop'), p=await openProject({cwd:a});
  const entry=await registerProject(p), file=path.join(dir,'projects.json');
  for(const raw of ['{broken',JSON.stringify({schemaVersion:2,projects:[]}),JSON.stringify({schemaVersion:1,projects:[entry,entry]}),JSON.stringify({schemaVersion:1,projects:[{...entry,lastSeenAt:'bad'}]})]){
    await fs.writeFile(file,raw);
    await assert.rejects(()=>listProjects(),{code:'VALIDATION'});
    await assert.rejects(()=>registerProject(p),{code:'VALIDATION'});
    assert.equal(await fs.readFile(file,'utf8'),raw);
  }
  const legacy:Partial<typeof entry>&{custom:string}={...entry,custom:'keep'};delete legacy.name;
  await fs.writeFile(file,JSON.stringify({schemaVersion:1,projects:[legacy],extension:'keep'}));
  assert.equal((await listProjects())[0].name,'Shop');
  const refreshed=await registerProject(p);
  assert.equal(refreshed.addedAt,entry.addedAt);
  const data=JSON.parse(await fs.readFile(file,'utf8'));
  assert.equal(data.extension,'keep');assert.equal(data.projects[0].custom,'keep');
});

test('registry serializes independent CLI processes and rejects an ambiguous key', async t=>{
  const dir=await home(t);
  const roots=await Promise.all(Array.from({length:5},()=>proj(t,'Same')));
  const env={...process.env,PLANTOOL_HOME:dir};
  await Promise.all(roots.map(root=>new Promise<void>((resolve,reject)=>{
    const child=spawn(process.execPath,[cli,'projects','add',root],{cwd:root,env,stdio:['ignore','pipe','pipe']});
    let stderr='';child.stderr.on('data',d=>stderr+=d);
    child.on('error',reject);child.on('close',code=>code===0?resolve():reject(new Error(stderr)));
  })));
  const entries=await listProjects();assert.equal(entries.length,5);
  assert.deepEqual(new Set(entries.map(e=>e.id)),new Set(roots.map(entryId)));
  await assert.rejects(()=>removeProject('SAME'),{code:'CONFLICT'});
  await removeProject(entries[0].id);
  assert.equal((await listProjects()).length,4);
  assert.ok(await fs.access(path.join(entries[0].root,'.plan','config.json')).then(()=>true,()=>false));
});

test('old project registry lock is never stolen and original bytes remain intact',async t=>{
  const dir=await home(t),a=await proj(t,'Shop'), p=await openProject({cwd:a});
  await registerProject(p);
  const file=path.join(dir,'projects.json'),before=await fs.readFile(file,'utf8'),lock=path.join(dir,'projects.lock');
  await fs.mkdir(lock); const past=new Date(Date.now()-60000);await fs.utimes(lock,past,past);
  await assert.rejects(()=>registerProject(p),{code:'CONFLICT'});
  assert.equal(await fs.readFile(file,'utf8'),before);
  assert.ok((await fs.stat(lock)).isDirectory());
});

test('prune rechecks a project restored and registered before it gets the lock',async t=>{
  const dir=await home(t),a=await proj(t,'Shop');
  const entry=await addProjectPath(a);
  await fs.rm(path.join(a,'.plan'),{recursive:true,force:true});
  const lock=path.join(await fs.realpath(dir),'projects.lock'),mkdir=fs.mkdir;
  let paused=false;
  const {promise:waiting,resolve:entered}=Promise.withResolvers<void>(),{promise:proceed,resolve:release}=Promise.withResolvers<void>();
  fs.mkdir=(async(target:Parameters<typeof fs.mkdir>[0],...args:[Parameters<typeof fs.mkdir>[1]?])=>{
    if(!paused&&String(target)===lock){paused=true;entered();await proceed;}
    return mkdir(target,...args);
  }) as typeof fs.mkdir;
  t.after(()=>{fs.mkdir=mkdir;release?.();});
  const pruning=pruneProjects();
  await waiting;
  await initProject({cwd:a,name:'Restored'});
  const restored=await addProjectPath(a);
  assert.equal(restored.id,entry.id);
  release();assert.deepEqual(await pruning,[]);
  assert.equal((await listProjects())[0].name,'Restored');
});
