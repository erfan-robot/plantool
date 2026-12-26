import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const entry=ext=>fileURLToPath(new URL('../bin/plantool.'+ext,import.meta.url));
const flags=['run','--no-config','--no-lock','--no-npm','--no-remote','--allow-read','--allow-write','--allow-env','--allow-sys','--allow-run=git','--allow-net=127.0.0.1,localhost'];
function run(cwd,home,ext,args,input){return spawnSync(process.execPath,[...flags,entry(ext),...args],{cwd,encoding:'utf8',input,env:{...process.env,PLANTOOL_HOME:home,PLANTOOL_NO_REGISTER:'',PLANTOOL_SIMILAR:'off',PLANTOOL_AGENT:''}});}
function ok(cwd,home,ext,...args){const result=run(cwd,home,ext,args);assert.equal(result.status,0,result.stderr);return result;}
test('canonical Deno TS CLI and JS compatibility entry agree on help, onboarding, registry, status, keys and errors',async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'cli entry '));t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const cwd=path.join(root,'project'),outside=path.join(root,'outside'),home=path.join(root,'registry');await fs.mkdir(cwd);await fs.mkdir(outside);
  for(const args of [['--help'],['--version'],['agent','onboard'],['guide','setup'],['projects','list','--format','json']]){
    const a=ok(outside,home,'ts',...args),b=ok(outside,home,'js',...args);assert.equal(a.stdout,b.stdout);assert.equal(a.stderr,b.stderr);
  }
  ok(cwd,home,'ts','init','--name','Entry','--key','ENT');
  const projects=JSON.parse(ok(outside,home,'ts','projects','list','--format','json').stdout);assert.equal(projects.length,1);assert.equal(projects[0].key,'ENT');
  ok(cwd,home,'ts','status','add','review');ok(cwd,home,'ts','ticket','create','--title','First');
  for(const args of [['status','list','--format','json'],['ticket','list','--format','json'],['next'],['keys','renumber','--format','json'],['validate'],['nonsense'],['mcp']]){
    const a=run(cwd,home,'ts',args),b=run(cwd,home,'js',args);assert.equal(a.status,b.status);assert.equal(a.stdout,b.stdout);assert.equal(a.stderr,b.stderr);
  }
  const changed=JSON.parse(ok(cwd,home,'ts','keys','init','--key','NEW','--format','json').stdout);assert.equal(changed.key,'NEW');
  const rpc=JSON.stringify({jsonrpc:'2.0',id:1,method:'initialize',params:{}})+'\n';
  const mcp=run(cwd,home,'ts',['mcp','--agent','Dot'],rpc);assert.equal(mcp.status,0,mcp.stderr);assert.equal(mcp.stderr,'');assert.equal(JSON.parse(mcp.stdout).id,1);
});
test('canonical Deno TS CLI starts a real loopback server and rejects a bad port',async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'cli serve '));t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const home=path.join(root,'registry');ok(root,home,'ts','init','--name','Serve','--key','SV');
  const invalid=run(root,home,'ts',['serve','--port','99999']);assert.equal(invalid.status,1);assert.equal(JSON.parse(invalid.stderr).code,'VALIDATION');
  const child=spawn(process.execPath,[...flags,entry('ts'),'serve','--port','0'],{cwd:root,env:{...process.env,PLANTOOL_HOME:home,PLANTOOL_NO_REGISTER:'1'},stdio:['ignore','pipe','pipe']});
  let timer;const exited=new Promise(resolve=>child.once('exit',resolve));t.after(async()=>{clearTimeout(timer);if(child.exitCode===null&&child.signalCode===null)child.kill();await exited;});
  let stderr='';child.stderr.on('data',chunk=>stderr+=String(chunk));
  const url=await new Promise((resolve,reject)=>{
    let stdout=''; timer=setTimeout(()=>reject(new Error('Server did not start: '+stderr)),10000);
    child.once('error',reject);child.once('exit',code=>reject(new Error('server exited '+code+': '+stderr)));
    child.stdout.on('data',chunk=>{stdout+=String(chunk);const match=/at (http:\/\/127\.0\.0\.1:\d+)/.exec(stdout);if(match){clearTimeout(timer);resolve(match[1]);}});
  });
  const result=await fetch(url+'/api/validate');assert.equal(result.status,200);assert.equal((await result.json()).valid,true);
});
