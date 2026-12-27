import test, {type TestContext} from 'node:test';
import {present} from './typed-fixtures.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { initProject } from '../src/project-config.ts';
import { onboardText } from '../src/onboard.ts';
import { GUIDE, GUIDE_TOPICS, guide } from '../src/guide.ts';
import { packageMetadata, parsePackageMetadata, versionText } from '../src/runtime-metadata.ts';
import { browserCommand } from '../src/browser-platform.ts';
import { createMcpHandler } from '../src/mcp.ts';
import { openProject as open } from '../src/project.ts';

const bin=fileURLToPath(new URL('../bin/plantool.ts',import.meta.url));
async function snapshot(dir:string) {
  const result:Record<string,string>={};
  async function visit(root:string) {
    for(const entry of (await fs.readdir(root,{withFileTypes:true})).sort((a,b)=>a.name.localeCompare(b.name))){
      const p=path.join(root,entry.name);
      if(entry.isDirectory())await visit(p);
      else result[path.relative(dir,p)]=await fs.readFile(p,'utf8');
    }
  }
  await visit(dir);return result;
}
test('real Deno onboarding and setup guide work inside and outside a plan without registering or writing anything',async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'plantool onboarding '));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const project=path.join(root,'project'), outside=path.join(root,'outside'), home=path.join(root,'registry');
  await fs.mkdir(project);await fs.mkdir(outside);
  await initProject({cwd:project,name:'Onboarding'});
  const before=await snapshot(project);
  const cli=(cwd:string,...args:string[])=>spawnSync(process.execPath,['run','--no-config','--no-lock','--no-npm','--no-remote','--allow-read','--allow-env','--allow-sys',bin,...args],{cwd,env:{...process.env,PLANTOOL_HOME:home,PLANTOOL_NO_REGISTER:''},encoding:'utf8'});
  for(const cwd of [project,outside]){
    const onboard=cli(cwd,'agent','onboard');assert.equal(onboard.status,0,onboard.stderr);assert.equal(onboard.stdout,onboardText()+'\n');
    assert.match(onboard.stdout,/deno task plan/);assert.doesNotMatch(onboard.stdout,/pnpm exec|npm install/);
    const setup=cli(cwd,'guide','setup');assert.equal(setup.status,0,setup.stderr);assert.equal(setup.stdout,GUIDE.setup+'\n');
    assert.match(setup.stdout,/--no-npm --no-remote/);assert.match(setup.stdout,/mcp --agent NAME/);
    for(const flag of ['--version','-v','-V','version']){const version=cli(cwd,flag);assert.equal(version.status,0,version.stderr);assert.equal(version.stdout,versionText()+'\n');}
  }
  assert.deepEqual(await snapshot(project),before);
  assert.deepEqual(await fs.readdir(outside),[]);
  await assert.rejects(fs.access(home),{code:'ENOENT'});
  assert.equal(guide('__proto__'),null);
});
test('MCP setup, version and topic list reuse the typed read-only metadata',async t=>{
  const cwd=await fs.mkdtemp(path.join(os.tmpdir(),'plantool-onboard-mcp-'));t.after(()=>fs.rm(cwd,{recursive:true,force:true}));
  await initProject({cwd,name:'MCP'});
  const p=await open({cwd}),before=await snapshot(cwd),handle=createMcpHandler(p,{agent:'Dot'});
  const request=(id:number,method:string,params:Record<string,unknown>)=>handle({jsonrpc:'2.0',id,method,params});
  const initialized=await request(1,'initialize',{});
  assert.ok(initialized&&"result" in initialized);assert.equal((initialized.result as {serverInfo:{version:string}}).serverInfo.version,packageMetadata().version);
  const topics=await request(2,'tools/call',{name:'plantool_guide',arguments:{}});
  assert.deepEqual(JSON.parse((present(topics) as {result:{content:{text:string}[]}}).result.content[0].text).topics,GUIDE_TOPICS);
  const setup=await request(3,'tools/call',{name:'plantool_guide',arguments:{topic:'setup'}});
  assert.equal(JSON.parse((present(setup) as {result:{content:{text:string}[]}}).result.content[0].text).text,GUIDE.setup);
  assert.deepEqual(await snapshot(cwd),before);
});
test('version metadata rejects malformed manifests and browser commands are safe platform-specific values',()=>{
  const pkg=packageMetadata();assert.deepEqual(parsePackageMetadata(pkg),pkg);
  for(const x of [null,[],{}, {name:'a',version:42},{name:' ',version:'1.0.0'}])assert.throws(()=>parsePackageMetadata(x),/name or version/);
  const url='http://127.0.0.1:4242';
  assert.deepEqual(browserCommand(url,'darwin'),{file:'open',args:[url]});
  assert.deepEqual(browserCommand(url,'win32'),{file:'cmd',args:['/c','start','',url]});
  assert.deepEqual(browserCommand(url,'linux'),{file:'xdg-open',args:[url]});
  for(const unsafe of ['https://example.com','http://127.0.0.1:99999',url+'&whoami',url+'/path'])assert.throws(()=>browserCommand(unsafe),/local server URL/);
});
