import { present } from './typed-fixtures.ts';
type EventHandler = (...args: unknown[]) => unknown;
type FetchOptions = RequestInit & {headers: Headers};
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { renderAppHtml, appPath } from '../src/ui.ts';
import { browserFoundationScript } from '../src/browser-foundation.ts';
import { browserProjectsScript } from '../src/browser-projects.ts';
import { initProject, openProject } from '../src/index.js';
import { serve } from '../src/server.ts';

class Element {
 declare dataset: Record<string,string>;
 declare handlers: Record<string,EventHandler>;
 declare innerHTML: string;
 declare textContent: string;
 declare value: string;
 declare hidden: boolean;
 declare disabled: boolean;
 declare focused: boolean;
 declare id: string;
 declare anchors: Element[];
 declare buttons: Element[];
 declare retry: Element;
 declare className: string;
 declare classList: {add(...names:string[]):void};

  constructor(values:Partial<Element>={}){Object.assign(this,{handlers:{},hidden:false,textContent:'',value:'',className:'',dataset:{},disabled:false,classList:{add(){}}},values);}
  addEventListener(name:string,fn:EventHandler){this.handlers[name]=fn;}
  querySelector(sel:string){return sel==='#projects-retry'?this.retry:null;}
  querySelectorAll(sel:string){return sel==='[data-open-project]'?(this.anchors||[]):(this.buttons||[]);}
  focus(){this.focused=true;}
}
function emitted(){
 const html=renderAppHtml('test'),source=browserProjectsScript();
 assert.ok(html.includes(source));assert.ok(html.includes('projectView.install()'));
 const browser=vm.createContext({URL,URLSearchParams,Headers,fetch,HTMLInputElement:Element});
 vm.runInContext(browserFoundationScript()+'\n'+source,browser);return browser;
}
const json=(v:unknown)=>JSON.parse(JSON.stringify(v));
test('emitted project registry uses real local endpoints and rejects malformed response without replacing current projects',async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'plantool-browser-projects-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const home=path.join(root,'home'),old=process.env.PLANTOOL_HOME;process.env.PLANTOOL_HOME=home;t.after(()=>{if(old===undefined)delete process.env.PLANTOOL_HOME;else process.env.PLANTOOL_HOME=old;});
  const first=path.join(root,'first'),second=path.join(root,'second');await fs.mkdir(first);await fs.mkdir(second);await initProject({cwd:first,name:'First'});await initProject({cwd:second,name:'Second'});
  const app=await serve({cwd:first,port:0});t.after(()=>new Promise(r=>app.server.close(r)));
  const csrf=present(/"csrf":"([a-f0-9]+)"/.exec(await(await fetch(app.url)).text()))[1],browser=emitted(),state=browser.createBrowserState();
  const api=browser.createBrowserApi({csrf},()=>state.projectId,(url:string,opts:FetchOptions)=>fetch(app.url+url,{...opts,headers:new Headers([...opts.headers,['origin',app.url]])}));
  const registry=browser.createProjectRegistry(state,api);
  await registry.loadProjects();assert.ok(registry.findProject(present(app.project).key.toLowerCase()));assert.equal(state.defaultProjectId,app.defaultProjectId);
  state.projectId=app.defaultProjectId;
  const added=await registry.addProject(second);assert.equal(added.name,'Second');await registry.loadProjects();assert.equal(registry.findProject(added.id).name,'Second');
  await registry.removeProject(added.id);await registry.loadProjects();assert.equal(registry.findProject(added.id),null);
  await fs.access(path.join(second,'.plan','config.json'));
  const current=json(state.projects),bad=browser.createProjectRegistry(state,async()=>({projects:[{id:'evil'}],defaultProjectId:null}));
  await assert.rejects(bad.loadProjects(),/Invalid project entry/);assert.deepEqual(json(state.projects),current);assert.equal(state.projectsError,'Invalid project entry');
});

test('emitted registry table escapes content and typed project view binds add, open and confirmed remove actions',async()=>{
 const b=emitted(),state=b.createBrowserState(),id='a1b2c3d4e5f6';
 state.projects=[{id,name:'<script>unsafe</script>',key:'DEMO',root:'/folder/"quoted"',available:true,open:2,inProgress:1}];
 const ports={esc:b.esc,avatarColor:b.avatarColor,relTime:b.relTime,appPath,renderProjectTable:b.renderProjectTable};
 const html=b.renderProjectTable(state,'',ports);assert.ok(html.includes('&lt;script&gt;unsafe&lt;/script&gt;'));assert.ok(html.includes('&quot;quoted&quot;'));assert.ok(!html.includes('<script>unsafe</script>'));
 assert.ok(b.renderProjectTable(state,'no match',ports).includes('No projects match'));
 const anchor=new Element({dataset:{openProject:id}}),button=new Element({dataset:{removeProject:id}}),host=new Element({anchors:[anchor],buttons:[button]});
 const elements:Record<string,Element>={'projects-table':host,'projects-filter':new Element(),'project-add-open':new Element(),'project-add-form':new Element(),'project-add-path':new Element(),'project-add-status':new Element(),'project-add-cancel':new Element()};
 const doc={getElementById:(key:string)=>elements[key]},calls:unknown[]=[];
 const registry={loadProjects:async()=>calls.push('load'),addProject:async (path:string)=>{calls.push(['add',path]);return {name:'New',key:'NEW'};},removeProject:async (ref:string)=>calls.push(['remove',ref])};
 const view=b.createProjectView(state,doc,{...ports,registry,selectProject:async (ref:string)=>calls.push(['select',ref]),setView:(which:string)=>calls.push(['view',which]),updateTicketUrl:(...args:unknown[])=>calls.push(['url',...args])});
 view.install();view.renderProjects();assert.equal(host.innerHTML,html);
 await anchor.handlers.click({button:0,preventDefault:()=>calls.push('prevent')});
 assert.deepEqual(json(calls),['prevent',['select',id],['view','overview'],['url',null,null,'push',{view:'overview'}]]);
 calls.length=0;await button.handlers.click({});assert.equal(button.dataset.armed,'1');assert.equal(calls.length,0);
 await button.handlers.click({});assert.deepEqual(json(calls),[['remove',id],'load']);
 calls.length=0;elements['project-add-open'].handlers.click();assert.equal(elements['project-add-path'].focused,true);
 elements['project-add-path'].value=' /new ';await elements['project-add-form'].handlers.submit({preventDefault(){}});
 assert.deepEqual(json(calls),[['add','/new'],'load']);assert.equal(elements['project-add-status'].textContent,'Added New (NEW).');
});
