import test, {type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import * as publicApi from '../src/index.ts';
import { initProject, findProject, loadProjectState, validateProjectConfig, ticketRef } from '../src/project-config.ts';
import { ValidationError, UnsupportedSchemaVersionError, ConflictError } from '../src/errors.ts';

async function temp(t:TestContext){
  const cwd=await fs.mkdtemp(path.join(os.tmpdir(),'plantool-config-'));
  t.after(()=>fs.rm(cwd,{recursive:true,force:true}));
  return cwd;
}
test('typed configuration keeps canonical project identity, extensions and key lifecycle',async t=>{
  const cwd=await temp(t);
  assert.equal(publicApi.initProject,initProject);assert.equal(publicApi.findProject,findProject);
  await assert.rejects(initProject({cwd,key:'1bad'}),ValidationError);
  await assert.rejects(fs.access(path.join(cwd,'.plan')),{code:'ENOENT'});
  const config=await publicApi.initProject({cwd,name:'Mimico Core',key:'MC'});
  const file=path.join(cwd,'.plan','config.json');
  const old={...config,customPlugin:{enabled:true}};
  delete old.key;
  await fs.writeFile(file,JSON.stringify(old,null,2)+'\n');
  const nested=path.join(cwd,'src','nested');await fs.mkdir(nested,{recursive:true});
  assert.equal(await findProject(nested),cwd);
  const state=await loadProjectState({cwd:nested,cache:true});assert.equal(state.key,'MC');
  assert.equal(state.config.key,undefined);
  assert.deepEqual(state.config.customPlugin,{enabled:true});
  const p=await publicApi.openProject({cwd});
  const ticket=await p.tickets.create({title:'First'});
  assert.equal(await ticketRef(state,p.ticketKey(ticket)),ticket.id);
  const updated=await p.keys.init({key:'new'});
  assert.equal(updated.key,'NEW');
  const persisted=JSON.parse(await fs.readFile(file,'utf8'));
  assert.equal(persisted.projectId,old.projectId);assert.deepEqual(persisted.customPlugin,old.customPlugin);
  assert.equal((await publicApi.openProject({cwd})).key,'NEW');
  await assert.rejects(publicApi.initProject({cwd}),ConflictError);
});
test('config validation and write guard reject invalid metadata and replaced directory',async t=>{
  const cwd=await temp(t);const config=await initProject({cwd,name:'Test'});
  for(const broken of [null,{...config,statuses:['todo','todo']},{...config,key:42},{...config,projectId:['invalid']},{...config,properties:[]}]){
    assert.throws(()=>validateProjectConfig(broken),ValidationError);
  }
  assert.throws(()=>validateProjectConfig({...config,schemaVersion:9}),UnsupportedSchemaVersionError);
  const p=await publicApi.openProject({cwd}),file=path.join(cwd,'.plan','config.json'),original=await fs.readFile(file,'utf8');
  await assert.rejects(p.saveConfig({...config,statuses:[]}),ValidationError);
  assert.equal(await fs.readFile(file,'utf8'),original);
  const moved=path.join(cwd,'moved-plan');await fs.rename(p.dir,moved);
  await fs.symlink(moved,p.dir,'junction');
  await assert.rejects(p.saveConfig({...config,name:'No write'}),ValidationError);
  assert.equal(await fs.readFile(path.join(moved,'config.json'),'utf8'),original);
  await assert.rejects(publicApi.openProject({cwd}),ValidationError);
});

test('stale project config writer cannot overwrite another owner or agent configuration edit',async t=>{
  const cwd=await temp(t);await initProject({cwd,name:'Test'});
  const first=await publicApi.openProject({cwd}),stale=await publicApi.openProject({cwd});
  await first.saveConfig({...first.config,statuses:[...first.config.statuses,'review']});
  await assert.rejects(stale.saveConfig({...stale.config,name:'Stale edit'}),ConflictError);
  const fresh=await publicApi.openProject({cwd});
  assert.equal(fresh.config.name,'Test');assert.ok(fresh.config.statuses.includes('review'));
  await fresh.saveConfig({...fresh.config,name:'Fresh edit'});
  const last=await publicApi.openProject({cwd});
  assert.equal(last.config.name,'Fresh edit');assert.ok(last.config.statuses.includes('review'));
  assert.ok(!(await fs.readdir(last.dir)).some(name=>name.endsWith('.tmp')));
});

test('typed openProject attaches one live state to all APIs without writing the plan on open',async t=>{
  const {openProject}=await import('../src/project.ts');
  assert.equal(publicApi.openProject,openProject);
  const cwd=await temp(t);
  await initProject({cwd,name:'Assembly',key:'ASM'});
  const file=path.join(cwd,'.plan','config.json');
  const bytes=await fs.readFile(file,'utf8');
  const p=await openProject({cwd,cache:true});
  const independent=await publicApi.openProject({cwd,cache:true});
  assert.equal(await fs.readFile(file,'utf8'),bytes);
  assert.notEqual(p.cache,independent.cache);
  assert.equal(p.roadmap.deps,p.deps);
  assert.equal(p.ticketKey(undefined),null);
  const first=await p.tickets.create({title:'Foundation'});
  const child=await p.tickets.create({title:'Child',parentId:first.id});
  assert.equal((await p.next())[0].id,child.id);
  const tree=await p.tree();assert.ok(Array.isArray(tree));assert.equal(tree[0].id,first.id);
  const totalTree=await p.tree(null,{fields:'row',withTotal:true});assert.ok(!Array.isArray(totalTree));assert.equal(totalTree.total,2);
  assert.deepEqual(await p.tree(null,{fields:'plan',withTotal:true}),await p.roadmap.structure(null,{fields:'plan'}));
  await p.keys.init({key:'NEW'});
  assert.equal(p.key,'NEW');
  const firstKey=p.ticketKey(first);assert.ok(firstKey);assert.equal(await p.resolveTicket(firstKey),first.id);
  const childKey=p.ticketKey(child);assert.ok(childKey);assert.equal((await p.context(childKey)).ticket.id,child.id);
  await p.saveConfig({...p.config,statuses:[...p.config.statuses,'review']});
  assert.equal((await p.tickets.update(child.id,{status:'review'})).status,'review');
  assert.ok(p.fields('task').some(field=>field.name==='why'));
  assert.ok(Array.isArray(await p.blueprints.list()));
  assert.ok(Array.isArray(await p.checklists.list()));
  assert.equal((await p.validate()).valid,true);
  const hybrid=await p.semantic.hybrid('Foundation');
  assert.equal(hybrid.mode,'keyword');
  assert.equal(hybrid.hits[0].id,first.id);
});

test('optional project checks validate as bounded inert instructions and remain in context',async t=>{
  const cwd=await temp(t);const original=await initProject({cwd,key:'CHK'});
  const p=await publicApi.openProject({cwd});
  for(const checks of [null,{},[],{quick:42},{full:' '},{quick:'a\nb'},{full:'x'.repeat(513)},{other:'deno test'},{quick:'ok',extra:'bad'}]){
    assert.throws(()=>validateProjectConfig({...original,checks}),ValidationError);
  }
  const ticket=await p.tickets.create({title:'Needs verification'});
  assert.equal((await p.context(ticket.id)).checks,undefined);
  const marker=path.join(cwd,'MUST_NOT_EXECUTE');
  const checks={quick:'deno task test:changed',full:'touch MUST_NOT_EXECUTE'};
  await p.saveConfig({...p.config,checks});
  const result=await p.context(ticket.id);
  assert.deepEqual(result.checks,checks);
  assert.ok(Buffer.byteLength(JSON.stringify(result,null,2))<=result.budget);
  assert.ok(result.checks.full.includes('MUST_NOT_EXECUTE'));
  await assert.rejects(fs.access(marker),{code:'ENOENT'});
  const {spawnSync}=await import('node:child_process');const {fileURLToPath}=await import('node:url');
  const cli=fileURLToPath(new URL('../bin/plantool.ts',import.meta.url));
  const ret=spawnSync(process.execPath,[cli,'context',ticket.id,'--format','json'],{cwd,encoding:'utf8',env:{...process.env,PLANTOOL_NO_REGISTER:'1'}});
  assert.equal(ret.status,0,ret.stderr);assert.deepEqual(JSON.parse(ret.stdout).checks,checks);
  const fresh=await publicApi.openProject({cwd});
  await fresh.saveConfig({...fresh.config,checks:{full:'godot --headless --path .'}});
  assert.deepEqual((await p.context(ticket.id)).checks,{full:'godot --headless --path .'});
  await assert.rejects(fs.access(marker),{code:'ENOENT'});
});
