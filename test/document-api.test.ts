import test, {type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { initProject, openProject, uuidv7 } from '../src/index.js';

async function project(t:TestContext) {
  const cwd=await fs.mkdtemp(path.join(os.tmpdir(),'plantool typed doc '));
  t.after(()=>fs.rm(cwd,{recursive:true,force:true}));
  await initProject({cwd});
  return openProject({cwd,cache:true});
}
import type {Project} from '../src/project-api-types.ts';
import {present,malformed} from './typed-fixtures.ts';
const fileOf=(p:Project,kind:string,id:string)=>path.join(p.dir,kind,id.slice(0,2),id+'.md');

test('typed documents preserve canonical header bytes, legacy extensions and body on metadata edits', async t=>{
  const p=await project(t),doc=await p.documents.create('plans',{title:'Übersicht',body:'Line 1\nLine 2'});
  const file=fileOf(p,'plans',doc.id), original=await fs.readFile(file,'utf8');
  assert.equal(original,`---\nschemaVersion: 1\nid: "${doc.id}"\ntitle: "Übersicht"\nstatus: "todo"\nlinks: []\ncreatedAt: "${doc.createdAt}"\nupdatedAt: "${doc.updatedAt}"\n---\nLine 1\nLine 2\n`);
  await fs.writeFile(file,original.replace('\n---\n','\nvendor: {"marker":7}\nlegacy: plain text\n---\n'));
  const current=await p.documents.getVersioned('plans',doc.id);
  const updated=await p.documents.update('plans',doc.id,{title:'After'},{expectedRevision:current.revision});
  assert.deepEqual(updated.document.vendor,{marker:7});
  assert.equal(updated.document.legacy,'plain text');
  assert.equal(updated.document.body,current.document.body);
  const again=await p.documents.update('plans',doc.id,{status:'in_progress'});
  assert.equal(again.document.body,current.document.body);
  const before=await fs.readFile(file,'utf8');
  const same=await p.documents.update('plans',doc.id,{body:'Line 1\r\nLine 2'},{expectedRevision:again.revision});
  assert.equal(same.changed,false);
  assert.equal(await fs.readFile(file,'utf8'),before);
  const metadata=(await p.documents.list('plans',{body:false}))[0];
  assert.equal(Object.hasOwn(metadata,'body'),false);
  assert.deepEqual(metadata.vendor,{marker:7});
});

test('document mutations serialize and detect external changes during the atomic write',async t=>{
  const p=await project(t),q=await openProject({cwd:p.root,cache:true});
  const doc=await p.documents.create('goals',{title:'Original',body:'Original body'});
  const {revision}=await p.documents.getVersioned('goals',doc.id);
  const results=await Promise.allSettled([
    p.documents.update('goals',doc.id,{title:'One'},{expectedRevision:revision}),
    q.documents.update('goals',doc.id,{title:'Two'},{expectedRevision:revision})
  ]);
  assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
  assert.equal(present(results.find(x=>x.status==='rejected')).reason.code,'CONFLICT');
  await Promise.all([
    p.documents.update('goals',doc.id,{title:'New title'}),
    q.documents.update('goals',doc.id,{body:'New body'})
  ]);
  const current=await p.documents.getVersioned('goals',doc.id);
  assert.equal(current.document.title,'New title');
  assert.equal(current.document.body,'New body\n');
  const file=fileOf(p,'goals',doc.id), raw=await fs.readFile(file,'utf8'), external=raw.replace('New title','External edit');
  const originalWrite=fs.writeFile;
  let changed=false;
  fs.writeFile=async (target,...args)=>{
    const result=await originalWrite(target,...args);
    if(!changed&&String(target).startsWith(file+'.')&&String(target).endsWith('.tmp')){
      changed=true;await originalWrite(file,external);
    }
    return result;
  };
  try {await assert.rejects(()=>p.documents.update('goals',doc.id,{title:'Lost update'},{expectedRevision:current.revision}),{code:'CONFLICT'});}
  finally{fs.writeFile=originalWrite;}
  assert.equal(changed,true);
  assert.equal(await fs.readFile(file,'utf8'),external);
  assert.ok(!(await fs.readdir(path.dirname(file))).some(name=>name.endsWith('.tmp')));
});

test('malformed document input and conflicting header IDs fail before writes',async t=>{
  const p=await project(t),doc=await p.documents.create('decisions',{title:'Question'});
  const file=fileOf(p,'decisions',doc.id),before=await fs.readFile(file,'utf8');
  for(const input of [null,[],{title:42},{title:'Bad',links:null},{title:'Bad',body:3},{title:'Bad',id:doc.id}]){
    await assert.rejects(()=>p.documents.create('plans',malformed<Parameters<typeof p.documents.create>[1]>(input)),{code:'VALIDATION'});
  }
  for(const patch of [null,[],{title:42},{body:null},{schemaVersion:2}]) {
    await assert.rejects(()=>p.documents.update('decisions',doc.id,malformed<Parameters<typeof p.documents.update>[2]>(patch)),{code:'VALIDATION'});
  }
  for(const options of [null,{expectedRevision:''},{expectedRevision:1}]){
    await assert.rejects(()=>p.documents.update('decisions',doc.id,{title:'No'},malformed<Parameters<typeof p.documents.update>[3]>(options)),{code:'VALIDATION'});
  }
  await assert.rejects(()=>p.documents.list('decisions',{body:malformed<boolean>('false')}),{code:'VALIDATION'});
  assert.equal(await fs.readFile(file,'utf8'),before);
  await fs.writeFile(file,before.replace(doc.id,uuidv7()));
  await assert.rejects(()=>p.documents.get('decisions',doc.id),{code:'VALIDATION'});
  assert.equal((await p.validate()).valid,false);
  await fs.writeFile(file,before.replace('title: "Question"','title: "Question"\ntitle: "Duplicate"'));
  await assert.rejects(()=>p.documents.get('decisions',doc.id),{code:'VALIDATION'});
});
