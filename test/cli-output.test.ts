import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createCliOutput, renderOutput, withKeys, renderImpact, ticketText, contextCutLine } from '../src/cli-output.ts';
import { openProject } from '../src/project.ts';
const bin=fileURLToPath(new URL('../bin/plantool.ts',import.meta.url));
function run(cwd:string,...args:string[]){return spawnSync(process.execPath,['run','--no-config','--no-lock','--no-npm','--no-remote','--allow-read','--allow-write','--allow-env','--allow-sys','--allow-run=git',bin,...args],{cwd,encoding:'utf8',env:{...process.env,PLANTOOL_NO_REGISTER:'1',PLANTOOL_SIMILAR:'off'}});}
function ok(cwd:string,...args:string[]){const result=run(cwd,...args);assert.equal(result.status,0,result.stderr);return result;}
test('CLI output preserves record, list, validation and JSON formatting with isolated project keys',()=>{
  const row={id:'123456789',number:4,title:'Work',status:'todo'};
  const a:string[]=[],b:string[]=[],none:string[]=[];
  const one=createCliOutput('ONE',s=>a.push(s)),two=createCliOutput('TWO',s=>b.push(s)),plain=createCliOutput(undefined,s=>none.push(s));
  one(row,'json');two(row,'json');plain(row,'json');one([row],'text');
  assert.equal(JSON.parse(a[0]).key,'ONE-4');
  assert.equal(JSON.parse(b[0]).key,'TWO-4');
  assert.equal(JSON.parse(none[0]).key,undefined);
  assert.equal(a[1],'ONE-4       todo         Work');
  assert.deepEqual(row,{id:'123456789',number:4,title:'Work',status:'todo'});
  assert.deepEqual(withKeys([{...row,key:'EX-1'},row],'ONE'),[{...row,key:'EX-1'},{key:'ONE-4',...row}]);
  assert.deepEqual(renderOutput([], 'text'),['No matching items.']);
  assert.deepEqual(renderOutput({valid:false,errors:['one'],warnings:['two']}),['✗ one','! two','Project has 1 validation error(s).']);
  assert.deepEqual(renderOutput({valid:true,errors:[],warnings:[]}),['Project is valid.']);
  assert.deepEqual(renderOutput({...row,depth:2},'text','ticket','ONE'),['ticket ONE-4 123456789  Work']);
  assert.deepEqual(renderOutput([null,42,'text']),[JSON.stringify([null,42,'text'],null,2)]);
});
test('schema impact renders ordered changes and affected consumer details',()=>{
  const result=renderImpact('type Account v2',{breaking:true,changes:[{side:'output',path:'name',change:'type',breaking:true,componentId:'component',from:'string',to:'number'},{side:'input',path:'',change:'added',breaking:false}],affectedConsumers:[{ticketId:'T-1',title:'Consumer',reasons:['reason one','reason two']}]},true,new Map([['component','Domain.Account']]));
  assert.deepEqual(result,['[dry run] type Account v2','  ✗ breaking  Domain.Account output.name type (string → number)','  · compatible  input.(root) added','  Affected open consumer tickets:','    T-1  Consumer\n      reason one; reason two']);
});
test('actual Deno CLI emits stable ticket, context, relation and component output',async t=>{
  const cwd=await fs.mkdtemp(path.join(os.tmpdir(),'cli output '));t.after(()=>fs.rm(cwd,{recursive:true,force:true}));
  ok(cwd,'init','--name','Output','--key','OUT');
  ok(cwd,'ticket','create','--title','First','--description','First line\nSecond line','--why','Reason','--accept','Check');
  ok(cwd,'ticket','create','--title','Second','--description','x'.repeat(5000),'--blocked-by','OUT-1');
  ok(cwd,'component','add','--kind','service','--name','Engine');
  ok(cwd,'codeplan','add','OUT-1','implements','Engine');
  ok(cwd,'codeplan','add','OUT-2','consumes','Engine');
  const p=await openProject({cwd}),a=await p.tickets.get('OUT-1');
  const text=ok(cwd,'ticket','show','OUT-1');assert.equal(text.stdout,(await ticketText(p,a))+'\n');
  assert.match(text.stdout,/OUT-1  First\ntask · todo\n\nDescription\n  First line\n  Second line/);
  assert.match(text.stdout,/\n  blocks\n    OUT-2  Second  \(todo\)/);
  assert.match(text.stdout,/\nCode plan\n  implements Engine \(service\)   plantool contract show Engine/);
  const json=ok(cwd,'ticket','show','OUT-1','--format','json');assert.equal(json.stderr,'');assert.equal(json.stdout,JSON.stringify({key:'OUT-1',...a},null,2)+'\n');
  const list=ok(cwd,'ticket','list','--format','json');assert.deepEqual((JSON.parse(list.stdout) as {key:string}[]).map(r=>r.key),['OUT-1','OUT-2']);
  const components=ok(cwd,'component','list','--format','json');assert.equal(JSON.parse(components.stdout)[0].qualifiedName,'Engine');
  const packet=ok(cwd,'context','OUT-2','--budget','2000');const decoded=JSON.parse(packet.stdout);
  assert.equal(decoded.truncated,true);assert.equal(packet.stderr,contextCutLine(decoded)+'\n');
  assert.equal(ok(cwd,'validate').stdout,'Project is valid.\n');
});
