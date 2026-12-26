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
import { initProject, openProject } from '../src/index.js';
import { serve } from '../src/server.ts';
class Element {
 constructor(){Object.assign(this,{value:'',checked:false,hidden:false,scrollTop:25,innerHTML:'',attrs:{},events:{},children:new Map()});}
 setAttribute(k,v){this.attrs[k]=v;}
 insertAdjacentHTML(_,s){this.innerHTML=s+this.innerHTML;}
 querySelectorAll(){return [];}
 querySelector(k){if(!this.children.has(k))this.children.set(k,new Element());return this.children.get(k);}
 addEventListener(k,f){this.events[k]=f;}
}
function fixture(){
 const html=renderAppHtml('test'),source=browserRoadmapScript(),refresh=browserRefreshScript();assert.ok(html.includes(source));assert.ok(html.includes(refresh));
 const b=vm.createContext({URLSearchParams,URL,Headers,fetch,HTMLInputElement:Element,HTMLSelectElement:Element,clearTimeout:()=>{},setTimeout:()=>0});vm.runInContext(browserFoundationScript()+'\n'+source+'\n'+refresh,b);
 const state=b.createBrowserState();state.projectId='a1b2c3d4e5f6';state.view='roadmap';
 const nodes=new Map(),node=id=>{if(!nodes.has(id))nodes.set(id,new Element());return nodes.get(id);};
 const doc={getElementById:node,visibilityState:'visible'};node('roadmap-range').value='all';const calls=[];
 const make=api=>b.createRoadmapLoader(state,doc,{api,esc:String,renderRoadmapStructure:v=>calls.push(['structure',v]),renderRoadmapTimeline:v=>calls.push(['timeline',v]),renderRoadmapDeps:v=>calls.push(['deps',v]),renderRoadmapGraph:v=>calls.push(['graph',v])},b.roadmapDecoders());
 return {b,state,node,doc,calls,make};
}
test('emitted roadmap decoders and loaders accept all four actual scoped HTTP projections',async t=>{
 const cwd=await fs.mkdtemp(path.join(os.tmpdir(),'plantool-browser-roadmap-'));t.after(()=>fs.rm(cwd,{recursive:true,force:true}));await initProject({cwd});
 const p=await openProject({cwd});const a=await p.tickets.create({title:'First',status:'done'}),b=await p.tickets.create({title:'Second'});await p.relations.add(a.id,b.id,'blocks');
 const app=await serve({cwd,port:0});t.after(()=>new Promise(r=>{app.server.close(r);app.server.closeAllConnections?.();}));
 const f=fixture();f.state.projectId=app.defaultProjectId;const raw=await(await fetch(app.url)).text(),csrf=/"csrf":"([a-f0-9]+)"/.exec(raw)[1];
 const api=f.b.createBrowserApi({csrf},()=>f.state.projectId,(u,o)=>fetch(app.url+u,o));const loader=f.make(api);
 for(const mode of ['structure','timeline','deps','graph']){f.state.roadmapMode=mode;await loader.loadRoadmap();assert.equal(f.calls.at(-1)?.[0],mode);assert.ok(f.calls.at(-1)[1]);}
 assert.equal(f.state.roadmapStructure.total,2);assert.equal(f.state.roadmapTimeline.total,1);
 assert.equal(f.b.decodeProjectVersion(await api('/api/version')).version.length>0,true);
 assert.throws(()=>f.b.roadmapDecoders().structure({items:[{id:'bad'}],offset:0,total:1,limit:100,nextOffset:null,snapshot:'x'}),/Invalid roadmap page/);
});
test('roadmap pagination retains filters and snapshot; one stale retry and late responses cannot leak into another view',async()=>{
 const f=fixture(),requests=[];let stale=false,resolve;
 const page={items:[],total:250,offset:100,limit:100,nextOffset:200,snapshot:'snapshot'};
 const loader=f.make(async u=>{requests.push(u);if(stale){stale=false;throw Object.assign(new Error('stale'),{code:'STALE_ROADMAP'});}if(resolve===true)return await new Promise(r=>{resolve=r;});return page;});
 f.state.roadmapStructure.snapshot='old';f.node('roadmap-search').value=' xyz ';await loader.loadRoadmapPage('structure',100);assert.match(requests[0],/offset=100&snapshot=old&q=xyz/);assert.equal(f.state.roadmapStructure.offset,100);
 stale=true;await loader.loadRoadmapPage('structure',200);assert.match(requests.at(-2),/offset=200&snapshot=snapshot/);assert.match(requests.at(-1),/offset=0&q=xyz/);assert.match(f.node('roadmap-tree').innerHTML,/restarted/);
 resolve=true;const pending=loader.loadRoadmapPage('structure',200);f.state.roadmapMode='timeline';resolve(page);await pending;assert.equal(f.calls.length,2);
});
test('manual and disk refresh await visible roadmap, retain offsets, and reject late project responses',async()=>{
 for(const mode of ['structure','timeline','deps','graph']){
 const f=fixture(),calls=[],parts={tree:'old',documents:'same',comments:'same',config:'same'};f.state.versionParts=parts;f.state.roadmapMode=mode;f.state.roadmapStructure.offset=100;f.state.roadmapTimeline.offset=200;
 let wait=null;const r=f.b.createBrowserRefresh(f.state,f.doc,{api:async()=>({version:'new',parts}),loadTree:async()=>{calls.push('tree');if(wait===true)await new Promise(r=>{wait=r;});},loadRoadmap:async()=>{await Promise.resolve();calls.push([mode,mode==='structure'?f.state.roadmapStructure.offset:mode==='timeline'?f.state.roadmapTimeline.offset:0]);}},f.b.decodeProjectVersion);
 assert.equal(await r.refreshProject({manual:true}),true);assert.deepEqual(calls,['tree',[mode,mode==='structure'?100:mode==='timeline'?200:0]]);
 calls.length=0;await r.refreshProject({parts:{...parts,tree:'new'}});assert.equal(calls.length,2);
 calls.length=0;await r.refreshProject({parts});assert.equal(calls.length,0);
 wait=true;const pending=r.refreshProject({manual:true});f.state.projectGeneration++;f.state.refreshing=false;f.state.projectId='a1b2c3d4e5f7';wait();assert.equal(await pending,false);assert.deepEqual(calls,['tree']);
 }
});
