import { present } from './typed-fixtures.ts';
type EventHandler = (...args: unknown[]) => unknown;
type Api = (route: string, options?: RequestInit) => Promise<unknown>;
type FetchOptions = RequestInit & {headers: Headers};
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { renderAppHtml } from '../src/ui.ts';
import { browserFoundationScript } from '../src/browser-foundation.ts';
import { browserRoadmapScript } from '../src/browser-roadmap.ts';
import { browserRefreshScript } from '../src/browser-refresh.ts';
import { initProject, openProject } from '../src/index.ts';
import { serve } from '../src/server.ts';
class Element {
 declare events: Record<string,EventHandler>;
 declare children: Map<string,Element>;
 declare attrs: Record<string,string>;
 declare innerHTML: string;
 declare value: string;
 declare hidden: boolean;
 declare checked: boolean;
 declare id: string;
 declare retry: Element;
 declare scrollTop: number;

 constructor(){Object.assign(this,{value:'',checked:false,hidden:false,scrollTop:25,innerHTML:'',attrs:{},events:{},children:new Map()});}
 setAttribute(k:string,v:string){this.attrs[k]=v;}
 insertAdjacentHTML(_:string,s:string){this.innerHTML=s+this.innerHTML;}
 querySelectorAll(){return [];}
 querySelector(k:string){if(!this.children.has(k))this.children.set(k,new Element());return present(this.children.get(k));}
 addEventListener(k:string,f:EventHandler){this.events[k]=f;}
}
function fixture(){
 const html=renderAppHtml('test'),source=browserRoadmapScript(),refresh=browserRefreshScript();assert.ok(html.includes(source));assert.ok(html.includes(refresh));
 const b=vm.createContext({URLSearchParams,URL,Headers,fetch,HTMLInputElement:Element,HTMLSelectElement:Element,clearTimeout:()=>{},setTimeout:()=>0});vm.runInContext(browserFoundationScript()+'\n'+source+'\n'+refresh,b);
 const state=b.createBrowserState();state.projectId='a1b2c3d4e5f6';state.view='roadmap';
 const nodes=new Map<string,Element>(),node=(id:string)=>{if(!nodes.has(id))nodes.set(id,new Element());return present(nodes.get(id));};
 const doc={getElementById:node,visibilityState:'visible'};node('roadmap-range').value='all';const calls:unknown[][]=[];
 const make=(api:Api)=>b.createRoadmapLoader(state,doc,{api,esc:String,renderRoadmapStructure:(v:unknown)=>calls.push(['structure',v]),renderRoadmapTimeline:(v:unknown)=>calls.push(['timeline',v]),renderRoadmapDeps:(v:unknown)=>calls.push(['deps',v]),renderRoadmapGraph:(v:unknown)=>calls.push(['graph',v])},b.roadmapDecoders());
 return {b,state,node,doc,calls,make};
}
test('emitted roadmap decoders and loaders accept all four actual scoped HTTP projections',async t=>{
 const cwd=await fs.mkdtemp(path.join(os.tmpdir(),'plantool-browser-roadmap-'));t.after(()=>fs.rm(cwd,{recursive:true,force:true}));await initProject({cwd});
 const p=await openProject({cwd});const a=await p.tickets.create({title:'First',status:'done'}),b=await p.tickets.create({title:'Second'});await p.relations.add(a.id,b.id,'blocks');
 const app=await serve({cwd,port:0});t.after(()=>new Promise(r=>{app.server.close(r);app.server.closeAllConnections?.();}));
 const f=fixture();f.state.projectId=app.defaultProjectId;const raw=await(await fetch(app.url)).text(),csrf=present(/"csrf":"([a-f0-9]+)"/.exec(raw))[1];
 const api=f.b.createBrowserApi({csrf},()=>f.state.projectId,(u:string,o:FetchOptions)=>fetch(app.url+u,o));const loader=f.make(api);
 for(const mode of ['structure','timeline','deps','graph']){f.state.roadmapMode=mode;await loader.loadRoadmap();assert.equal(f.calls.at(-1)?.[0],mode);assert.ok(present(f.calls.at(-1))[1]);}
 assert.equal(f.state.roadmapStructure.total,2);assert.equal(f.state.roadmapTimeline.total,1);
 assert.equal(f.b.decodeProjectVersion(await api('/api/version')).version.length>0,true);
 assert.throws(()=>f.b.roadmapDecoders().structure({items:[{id:'bad'}],offset:0,total:1,limit:100,nextOffset:null,snapshot:'x'}),/Invalid roadmap page/);
});
test('roadmap pagination retains filters and snapshot; one stale retry and late responses cannot leak into another view',async()=>{
 const f=fixture(),requests:string[]=[];let stale=false,hold=false;const deferred=Promise.withResolvers<unknown>();
 const page={items:[],total:250,offset:100,limit:100,nextOffset:200,snapshot:'snapshot'};
 const loader=f.make(async (u:string)=>{requests.push(u);if(stale){stale=false;throw Object.assign(new Error('stale'),{code:'STALE_ROADMAP'});}if(hold)return await deferred.promise;return page;});
 f.state.roadmapStructure.snapshot='old';f.node('roadmap-search').value=' xyz ';await loader.loadRoadmapPage('structure',100);assert.match(requests[0],/offset=100&snapshot=old&q=xyz/);assert.equal(f.state.roadmapStructure.offset,100);
 stale=true;await loader.loadRoadmapPage('structure',200);assert.match(present(requests.at(-2)),/offset=200&snapshot=snapshot/);assert.match(present(requests.at(-1)),/offset=0&q=xyz/);assert.match(f.node('roadmap-tree').innerHTML,/restarted/);
 hold=true;const pending=loader.loadRoadmapPage('structure',200);f.state.roadmapMode='timeline';deferred.resolve(page);await pending;assert.equal(f.calls.length,2);
});
test('manual and disk refresh await visible roadmap, retain offsets, and reject late project responses',async()=>{
 for(const mode of ['structure','timeline','deps','graph']){
 const f=fixture(),calls:unknown[]=[],parts={tree:'old',documents:'same',comments:'same',config:'same'};f.state.versionParts=parts;f.state.roadmapMode=mode;f.state.roadmapStructure.offset=100;f.state.roadmapTimeline.offset=200;
 let hold=false;const deferred=Promise.withResolvers<void>();const r=f.b.createBrowserRefresh(f.state,f.doc,{api:async()=>({version:'new',parts}),loadTree:async()=>{calls.push('tree');if(hold)await deferred.promise;},loadRoadmap:async()=>{await Promise.resolve();calls.push([mode,mode==='structure'?f.state.roadmapStructure.offset:mode==='timeline'?f.state.roadmapTimeline.offset:0]);}},f.b.decodeProjectVersion);
 assert.equal(await r.refreshProject({manual:true}),true);assert.deepEqual(calls,['tree',[mode,mode==='structure'?100:mode==='timeline'?200:0]]);
 calls.length=0;await r.refreshProject({parts:{...parts,tree:'new'}});assert.equal(calls.length,2);
 calls.length=0;await r.refreshProject({parts});assert.equal(calls.length,0);
 hold=true;const pending=r.refreshProject({manual:true});f.state.projectGeneration++;f.state.refreshing=false;f.state.projectId='a1b2c3d4e5f7';deferred.resolve();assert.equal(await pending,false);assert.deepEqual(calls,['tree']);
 }
});
