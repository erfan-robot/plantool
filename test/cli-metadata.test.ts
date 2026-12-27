import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parse } from '../src/cli-arguments.ts';
import { customFlags, fieldFlags, resolveLinks } from '../src/cli-metadata.ts';
import { gitFiles, parseGitStatus } from '../src/git-changed-files.ts';
import { fieldsFor } from '../src/fields.ts';
const bin=fileURLToPath(new URL('../bin/plantool.ts',import.meta.url));
const options=(...args:string[])=>parse(args).opts;
function cli(cwd:string,...args:string[]){
  return spawnSync(process.execPath,['run','--no-config','--no-lock','--no-npm','--no-remote','--allow-read','--allow-write','--allow-env','--allow-sys','--allow-run=git',bin,...args],{cwd,encoding:'utf8',env:{...process.env,PLANTOOL_NO_REGISTER:'1',PLANTOOL_SIMILAR:'off'}});
}
function ok(cwd:string,...args:string[]){const result=cli(cwd,...args);assert.equal(result.status,0,result.stderr);return result;}
test('typed metadata preserves empty lists, final scalar values, custom properties and resolves aliases before mutation',async()=>{
  assert.deepEqual(fieldFlags(options('--size','s','--size','m','--why','old','--why','last','--accept','with, comma; second','--todo',';','--files','a.ts,b.ts','--assume','one;two','--refs','x,y','--risks','risk, phrase','--evaluation','--no-evaluation','--steps','A;B','--expected','ok','--actual','bad','--environment','local')),{
    size:'m',why:'last',acceptance:[{text:'with, comma',met:false},{text:'second',met:false}],todos:[],files:['a.ts','b.ts'],assumptions:['one','two'],refs:['x','y'],risks:['risk, phrase'],evaluation:false,repro:{steps:['A','B'],expected:'ok',actual:'bad',environment:'local'}
  });
  assert.deepEqual(fieldFlags(options('--files')), {});
  assert.throws(()=>fieldFlags(options('--files','--files','anything')),/Expected text for --files/);
  assert.throws(()=>fieldFlags(options('--size','bad')),{code:'VALIDATION'});
  const config={fields:[{name:'effort',type:'number'},{name:'enabled',type:'bool'},{name:'constructor',type:'text'},{name:'tags',type:'list'}]};
  const host={fields:(kind:string)=>fieldsFor(kind,config)};
  const patch=customFlags(host,'task',options('--set','effort=3','--set','enabled=false','--set','constructor=kept','--set','tags=one,two;three'),{other:'preserve'});
  assert.deepEqual(patch,{other:'preserve',effort:3,enabled:false,constructor:'kept',tags:['one,two','three']});
  const cleared=customFlags(host,'task',options('--set','effort='),patch);assert.ok(cleared);assert.equal(cleared.effort,undefined);
  assert.throws(()=>customFlags(host,'task',options('--set','effort=NaN')),{code:'VALIDATION'});
  assert.throws(()=>customFlags(host,'task',options('--set','enabled=maybe')),{code:'VALIDATION'});
  const refs={resolveTicket:async()=> 'same-uuid'};
  await assert.rejects(resolveLinks(refs,options('--blocked-by','X-1','--blocks','uuid')),{code:'VALIDATION'});
});
test('actual CLI rejects malformed typed custom fields without changing the existing ticket',async t=>{
  const cwd=await fs.mkdtemp(path.join(os.tmpdir(),'cli metadata '));t.after(()=>fs.rm(cwd,{recursive:true,force:true}));
  ok(cwd,'init','--name','Metadata','--key','META');
  const configPath=path.join(cwd,'.plan','config.json');
  const config=JSON.parse(await fs.readFile(configPath,'utf8'));
  config.fields=[{name:'enabled',type:'bool'},{name:'effort',type:'number'},{name:'constructor',type:'text'}];
  await fs.writeFile(configPath,JSON.stringify(config,null,2)+'\n');
  ok(cwd,'ticket','create','--title','Task','--set','enabled=true','--set','effort=5','--set','constructor=original','--size','s');
  const show=()=>JSON.parse(ok(cwd,'ticket','show','META-1','--format','json').stdout);
  const initial=show();assert.deepEqual(initial.properties,{enabled:true,effort:5,constructor:'original'});
  for(const set of ['enabled=oops','effort=not-number']){
    const result=cli(cwd,'ticket','update','META-1','--title','Do not change','--set',set);
    assert.equal(result.status,1,result.stderr);assert.equal(JSON.parse(result.stderr).code,'VALIDATION');assert.deepEqual(show(),initial);
  }
  ok(cwd,'ticket','update','META-1','--set','enabled=false','--set','effort=');
  assert.deepEqual(show().properties,{enabled:false,constructor:'original'});
});
test('Git status and commit evidence preserve real filenames, rename destinations and reject option-looking refs',async t=>{
  const cwd=await fs.mkdtemp(path.join(os.tmpdir(),'cli git evidence '));t.after(()=>fs.rm(cwd,{recursive:true,force:true}));
  const git=(...args:string[])=>execFileSync('git',args,{cwd,encoding:'utf8',stdio:['ignore','pipe','pipe']});
  git('init','-q');git('config','user.name','Plantool test');git('config','user.email','plantool@example.invalid');
  const source='old file.txt',destination='new file.txt',unicode='ä test.txt';
  await fs.writeFile(path.join(cwd,source),'content');git('add','--',source);git('commit','-qm','Initial');
  git('mv','--',source,destination);await fs.writeFile(path.join(cwd,unicode),'next');
  assert.deepEqual(new Set(gitFiles(cwd)),new Set([destination,unicode]));
  assert.deepEqual(parseGitStatus('R  new -> file.txt\0old file.txt\0 M line\nbreak\0?? untracked\0'),['new -> file.txt','line\nbreak','untracked']);
  git('add','--',unicode);git('commit','-qm','Changed files');
  assert.deepEqual(new Set(gitFiles(cwd,'HEAD')),new Set([destination,unicode]));
  assert.deepEqual(gitFiles(cwd,'--stat'),[]);assert.deepEqual(gitFiles(cwd,'not-a-revision'),[]);
  ok(cwd,'init','--name','Evidence','--key','EV');
  ok(cwd,'ticket','create','--title','Record changed files');
  ok(cwd,'done','EV-1','--commit','HEAD','--note','Recorded');
  const ticket=JSON.parse(ok(cwd,'ticket','show','EV-1','--format','json').stdout);
  assert.deepEqual(new Set(ticket.outcome.changedFiles),new Set([destination,unicode]));
  assert.deepEqual(ticket.outcome.commits,['HEAD']);
});
