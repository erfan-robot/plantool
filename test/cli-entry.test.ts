import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const entry=()=>fileURLToPath(new URL('../bin/plantool.ts',import.meta.url));
const flags=['run','--no-config','--no-lock','--no-npm','--no-remote','--allow-read','--allow-write','--allow-env','--allow-sys','--allow-run=git','--allow-net=127.0.0.1,localhost'];
function run(cwd:string,home:string,mode:"direct"|"explicit",args:string[],input?:string){return spawnSync(process.execPath,[...(mode==="explicit"?flags:[]),entry(),...args],{cwd,encoding:'utf8',input,env:{...process.env,PLANTOOL_HOME:home,PLANTOOL_NO_REGISTER:'',PLANTOOL_SIMILAR:'off',PLANTOOL_AGENT:''}});}
function ok(cwd:string,home:string,mode:"direct"|"explicit",...args:string[]){const result=run(cwd,home,mode,args);assert.equal(result.status,0,result.stderr);return result;}
test('canonical Deno TS CLI direct and explicit permission entry agree on help, onboarding, registry, status, keys and errors',async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'cli entry '));t.after(()=>fs.rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:100}));
  const cwd=path.join(root,'project'),outside=path.join(root,'outside'),home=path.join(root,'registry');await fs.mkdir(cwd);await fs.mkdir(outside);
  for(const args of [['--help'],['--version'],['agent','onboard'],['guide','setup'],['projects','list','--format','json']]){
    const a=ok(outside,home,'explicit',...args),b=ok(outside,home,'direct',...args);assert.equal(a.stdout,b.stdout);assert.equal(a.stderr,b.stderr);
  }
  ok(cwd,home,'explicit','init','--name','Entry','--key','ENT');
  const projects=JSON.parse(ok(outside,home,'explicit','projects','list','--format','json').stdout);assert.equal(projects.length,1);assert.equal(projects[0].key,'ENT');
  ok(cwd,home,'explicit','status','add','review');ok(cwd,home,'explicit','ticket','create','--title','First');
  for(const args of [['status','list','--format','json'],['ticket','list','--format','json'],['next'],['keys','renumber','--format','json'],['validate'],['nonsense'],['mcp']]){
    const a=run(cwd,home,'explicit',args),b=run(cwd,home,'direct',args);assert.equal(a.status,b.status);assert.equal(a.stdout,b.stdout);assert.equal(a.stderr,b.stderr);
  }
  const changed=JSON.parse(ok(cwd,home,'explicit','keys','init','--key','NEW','--format','json').stdout);assert.equal(changed.key,'NEW');
  const rpc=JSON.stringify({jsonrpc:'2.0',id:1,method:'initialize',params:{}})+'\n';
  const mcp=run(cwd,home,'explicit',['mcp','--agent','Dot'],rpc);assert.equal(mcp.status,0,mcp.stderr);assert.equal(mcp.stderr,'');assert.equal(JSON.parse(mcp.stdout).id,1);
});
test('canonical Deno TS CLI starts a real loopback server and rejects a bad port',async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'cli serve '));t.after(()=>fs.rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:100}));
  const home=path.join(root,'registry');ok(root,home,'explicit','init','--name','Serve','--key','SV');
  const invalid=run(root,home,'explicit',['serve','--port','99999']);assert.equal(invalid.status,1);assert.equal(JSON.parse(invalid.stderr).code,'VALIDATION');
  // Deno's native child lifecycle is also used in the cross-platform install
  // smoke: await termination before the test's directory-removal after hook.
  const child=new Deno.Command(Deno.execPath(),{
    args:[...flags,entry(),'serve','--port','0'],cwd:root,
    env:{PLANTOOL_HOME:home,PLANTOOL_NO_REGISTER:'1'},
    stdin:'null',stdout:'piped',stderr:'inherit',signal:AbortSignal.timeout(30000),
  }).spawn();
  const reader=child.stdout.getReader(),decoder=new TextDecoder();
  try{
    let stdout='',url;
    while(!url){
      const {value,done}=await reader.read();
      assert.equal(done,false,'Server exited before binding: '+stdout);
      stdout+=decoder.decode(value,{stream:true});
      url=/at (http:\/\/127\.0\.0\.1:\d+)/.exec(stdout)?.[1];
    }
    const result=await fetch(url+'/api/validate',{signal:AbortSignal.timeout(5000)});
    assert.equal(result.status,200);assert.equal((await result.json()).valid,true);
  }finally{
    try{child.kill('SIGKILL')}catch{/* already stopped */}
    await child.status;
    await reader.cancel();
  }
});
