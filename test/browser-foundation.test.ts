import { present } from './typed-fixtures.ts';
type FetchOptions = RequestInit & {headers: Headers};
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { renderAppHtml, parseAppRoute, appPath } from '../src/ui.ts';
import { browserFoundationScript } from '../src/browser-foundation.ts';
import { initProject, openProject } from '../src/index.ts';
import { serve } from '../src/server.ts';

function emittedBrowser(){
  const source=browserFoundationScript(),html=renderAppHtml('test');
  assert.ok(html.includes(source));assert.ok(html.replace(/\s/g,'').includes('constapi=createBrowserApi(boot,()=>state.projectId)'));
  const browser=vm.createContext({URL,URLSearchParams,Headers,fetch});
  vm.runInContext(source,browser);
  return browser;
}
const json=(value:unknown)=>JSON.parse(JSON.stringify(value));

test('emitted browser API preserves scoped paths, CSRF, errors and real HTTP mutations',async t=>{
  const cwd=await fs.mkdtemp(path.join(os.tmpdir(),'plantool-browser-api-'));t.after(()=>fs.rm(cwd,{recursive:true,force:true}));await initProject({cwd});
  const p=await openProject({cwd});const seed=await p.tickets.create({title:'Foundation'});const app=await serve({cwd,port:0});t.after(()=>new Promise(r=>app.server.close(r)));
  const html=await (await fetch(app.url)).text(),csrf=present(/"csrf":"([a-f0-9]+)"/.exec(html))[1];
  const browser=emittedBrowser(),state=browser.createBrowserState(),requests:Array<[string,string|null]>=[];
  const fetcher=(url:string,options:FetchOptions)=>{requests.push([url,options.headers.get('x-plantool-csrf')]);return fetch(app.url+url,{...options,headers:new Headers([...options.headers,['origin',app.url]])});};
  const api=browser.createBrowserApi({csrf},()=>state.projectId,fetcher);
  const projects=await api('/api/projects');assert.equal(projects.defaultProjectId,app.defaultProjectId);
  state.projectId=app.defaultProjectId;
  assert.equal((await api('/api/tree')).items[0].id,seed.id);
  assert.deepEqual(requests[1],['/api/projects/'+app.defaultProjectId+'/tree',csrf]);
  assert.equal((await api('/api/projects')).defaultProjectId,app.defaultProjectId);
  const ticket=await api('/api/tickets',{method:'POST',body:JSON.stringify({title:'From typed browser'})});
  assert.equal(ticket.title,'From typed browser');assert.equal((await p.tickets.get(ticket.id)).title,ticket.title);
  await assert.rejects(api('/api/tickets',{method:'POST',body:'{"title":42}'}),(e:unknown)=>typeof e==='object'&&e!==null&&'code' in e&&e.code==='VALIDATION');
  await assert.rejects(api('https://evil.example/api/tickets'),/local API path/);
  state.projectId='invalid';await assert.rejects(api('/api/tree'),/Invalid project ID/);
  assert.equal(requests.length,5,'invalid scope or absolute URLs never reach fetch');
});

test('emitted browser navigation preserves history, roadmap mode, comment deep links and list restoration',async()=>{
  const browser=emittedBrowser(),state=browser.createBrowserState(),id='a1b2c3d4e5f6',project={id,available:true,key:'P',name:'Project',root:'/example'},calls:unknown[]=[];
  state.projects=[project];
  const ports={
    parseAppRoute,findProject:(ref:string)=>ref===id?project:null,loadProjects:async()=>calls.push('load'),showProjects:async (options:unknown)=>calls.push(['projects',options]),
    selectProject:async (ref:string)=>{state.projectId=ref;calls.push(['select',ref]);},
    setRoadmapControls:(...args:unknown[])=>calls.push(['controls',...args]),openDocumentView:async (ref:string)=>calls.push(['document',ref]),
    openTicket:async(ref:string,opts:unknown)=>calls.push(['ticket',ref,opts]),setMobileDetail:(value:boolean)=>calls.push(['detail',value]),setView:(view:string)=>calls.push(['view',view]),restoreListState:(value:unknown)=>calls.push(['restore',value]),renderTree:()=>calls.push('render')
  };
  await browser.navigateFromLocation(state,'http://127.0.0.1/',ports);assert.deepEqual(json(calls),[['projects',{replace:false}]]);calls.length=0;
  const restore={filter:'query',status:'todo',priority:'',kind:'',label:'',scope:null,scroll:3};
  await browser.navigateFromLocation(state,'http://127.0.0.1/'+id+'/list/ticket?view=roadmap&mode=deps&root=PLAN-1&includeFinished=true#comment=hello%20world',ports,restore);
  assert.deepEqual(json(calls),[['select',id],['controls','PLAN-1',true,''],['ticket','ticket',{commentId:'hello world',restore,roadmap:true}]]);
  assert.equal(state.roadmapMode,'deps');
  let history;const historyPort={pushState:(entry:unknown,_title:string,path:string)=>history={entry:json(entry),path},replaceState:(entry:unknown,_title:string,path:string)=>history={entry:json(entry),path}};
  browser.updateBrowserHistory(state,'ticket','hello world','push',{roadmap:true,listRoute:true,listState:restore},appPath,()=>restore,historyPort);
  assert.deepEqual(history,{entry:{view:'tickets',ticketId:'ticket',listState:restore},path:'/'+id+'/list/ticket?view=roadmap&mode=deps&root=PLAN-1&includeFinished=true#comment=hello%20world'});
  calls.length=0;await browser.navigateFromLocation(state,'http://127.0.0.1/'+id+'/list/ticket#comment=%ZZ',ports);
  assert.equal((present(calls.at(-1)) as [string,string,{commentId:string|null}])[2].commentId,null);
  calls.length=0;await browser.navigateFromLocation(state,'http://127.0.0.1/'+id+'/list',ports,restore);
  assert.deepEqual(json(calls).slice(-3),[['detail',false],['view','tickets'],['restore',restore]]);
  calls.length=0;await browser.navigateFromLocation(state,'http://127.0.0.1/'+id+'/documents/doc',ports);
  assert.deepEqual(calls.at(-1),['document','doc']);
});
