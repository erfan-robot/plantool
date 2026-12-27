import { present } from './typed-fixtures.ts';
import type { TestContext } from 'node:test';
type EventHandler = (...args: unknown[]) => unknown;
type Api = (route: string, options?: RequestInit) => Promise<unknown>;
type FetchOptions = RequestInit & {headers: Headers};
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { renderAppHtml,appPath } from '../src/ui.ts';
import { browserFoundationScript } from '../src/browser-foundation.ts';
import { browserChecklistScript } from '../src/browser-checklist.ts';
import { browserBlueprintEditorScript } from '../src/browser-blueprint-editor.ts';
import { esc } from '../src/browser-projects.ts';
import { initProject,openProject } from '../src/index.js';
import { serve } from '../src/server.ts';
class Element {
 declare dataset: Record<string,string>;
 declare events: Record<string,EventHandler>;
 declare queries: Map<string,Element[]>;
 declare innerHTML: string;
 declare textContent: string;
 declare value: string;
 declare checked: boolean;
 declare disabled: boolean;
 declare focused: boolean;
 declare blurred: boolean;
 declare id: string;
constructor(fields:Partial<Element>={}){Object.assign(this,{dataset:{},events:{},queries:new Map(),innerHTML:'',value:'',checked:false,disabled:false},fields);}querySelectorAll(s:string){return this.queries.get(s)||[];}querySelector(s:string){return this.querySelectorAll(s)[0]??null;}addEventListener(k:string,f:EventHandler){this.events[k]=f;}focus(){this.focused=true;}blur(){this.blurred=true;}dispatchEvent(e:{type:string}){this.events[e.type]?.(e);}}
function fixture(){
 const here=browserChecklistScript()+'\n'+browserBlueprintEditorScript(),html=renderAppHtml('test');assert.ok(html.includes(browserChecklistScript()));assert.ok(html.includes(browserBlueprintEditorScript()));
 const b=vm.createContext({URL,URLSearchParams,Headers,fetch,HTMLElement:Element,HTMLInputElement:Element,HTMLSelectElement:Element,HTMLTextAreaElement:Element,HTMLButtonElement:Element,Event:class{constructor(public type:string){}}});
 vm.runInContext(browserFoundationScript()+'\n'+here,b);const state=b.createBrowserState();state.projectId='a1b2c3d4e5f6';state.activeId='a';state.detailRequest=1;
 const nodes=new Map<string,Element>(),node=(id:string)=>{if(!nodes.has(id))nodes.set(id,new Element());return present(nodes.get(id));},doc={getElementById:node},calls:unknown[]=[];
 const make=(api:Api)=>({checklist:b.createChecklistPanel(state,doc,{api,esc,appPath,openTicket:async (id:string)=>calls.push(['open',id]),loadTree:async()=>calls.push('tree'),editingTicket:()=>true},b.checklistPanelDecoders()),blueprint:b.createBlueprintEditor(state,doc,{api,esc},b.blueprintPanelDecoders())});
 return {b,state,node,calls,make};
}
async function live(t:TestContext){
 const cwd=await fs.mkdtemp(path.join(os.tmpdir(),'plantool-method-panels-'));t.after(()=>fs.rm(cwd,{recursive:true,force:true}));await initProject({cwd});
 const p=await openProject({cwd}),app=await serve({cwd,port:0});t.after(()=>new Promise(r=>{app.server.close(r);app.server.closeAllConnections?.();}));
 const f=fixture();f.state.projectId=app.defaultProjectId;const raw=await(await fetch(app.url)).text(),csrf=present(/"csrf":"([a-f0-9]+)"/.exec(raw))[1];
 const routes:Array<[string,string|undefined]>=[],api=f.b.createBrowserApi({csrf},()=>f.state.projectId,(u:string,o:FetchOptions)=>{routes.push([u,o.method]);const headers=new Headers(o.headers);if(o.method&&o.method!=='GET')headers.set('origin',new URL(app.url).origin);return fetch(app.url+u,{...o,headers});});return {p,f,api,routes,views:f.make(api)};
}
test('emitted checklist coverage, tag selection, answer and create use actual scoped API and preserve editor',async t=>{
 const {p,f,api,views}=await live(t),seed=await p.tickets.create({title:'Feature',kind:'feature'});f.state.activeId=seed.id;
 const tag=new Element({dataset:{checklistTag:'feature'}});f.node('ticket-checklist').queries.set('[data-checklist-tag]',[tag]);f.node('edit-labels').value='keep';await views.checklist.loadChecklist(seed.id,1);tag.events.click();assert.equal(f.node('edit-labels').value,'keep, checklist:feature');
 await p.checklists.apply(seed.id,'feature',{only:[]});const before=await p.checklists.coverage(seed.id),item=before.items[0].id;
 const check=new Element({dataset:{bpCheck:item},checked:true});f.node('ticket-checklist').queries.set('[data-bp-check]',[check]);await views.checklist.loadChecklist(seed.id,1);assert.match(f.node('ticket-checklist').innerHTML,/Checklist ·/);await check.events.change();assert.equal((await p.checklists.coverage(seed.id)).items.find(x=>x.id===item)?.state,'answered');
 await p.checklists.answer(seed.id,item,null);const create=new Element({dataset:{bpCreate:item}});f.node('ticket-checklist').queries.set('[data-bp-create]',[create]);await views.checklist.loadChecklist(seed.id,1);await create.events.click();assert.ok((await p.checklists.coverage(seed.id)).items.find(x=>x.id===item)?.ticket);assert.deepEqual(f.calls,['tree']);assert.ok((await api('/api/tickets/'+seed.id+'/checklist')).coverage.checklist);
});
test('late checklist response or detached panel event never changes another ticket',async()=>{
 const f=fixture();let resolve:((value:unknown)=>void)|undefined;const view=f.make(()=>new Promise(r=>{resolve=r;})).checklist,wait=view.loadChecklist('a',1);f.state.activeId='b';f.state.detailRequest=2;f.node('ticket-checklist').innerHTML='new';present(resolve)({coverage:{ticketId:'a',checklist:null,items:[],missing:[],undecided:[]},checklists:[]});await wait;assert.equal(f.node('ticket-checklist').innerHTML,'new');
});
test('emitted blueprint editor loads and saves actual scoped configuration; preflight conflict does not PUT',async t=>{
 const {p,f,routes,views}=await live(t);f.state.view='blueprints';await views.blueprint.loadBlueprints('task');
 assert.match(f.node('blueprint-editor').innerHTML,/Description template/);assert.match(f.node('blueprint-kinds').innerHTML,/data-bp-kind="task"/);
 f.node('bp-template').value='A typed blueprint';await f.node('bp-save').events.click();assert.equal((await p.blueprints.describe('task')).template,'A typed blueprint');
 await p.blueprints.save('task',{template:'Another edit'});f.node('bp-template').value='Conflicting edit';const n=routes.filter(([u,m])=>m==='PUT').length;await f.node('bp-save').events.click();assert.equal(routes.filter(([u,m])=>m==='PUT').length,n);assert.match(f.node('bp-edit-status').textContent,/changed elsewhere/);
 await views.blueprint.loadBlueprints('task');await f.node('bp-reset').events.click();assert.equal((await p.blueprints.describe('task')).source,'built-in');
});
test('blueprint save re-check does not send stale mutation after project switch',async()=>{
 const f=fixture();f.state.view='blueprints';const blueprint={kind:'task',title:'Task',source:'built-in',description:'D',template:'T',expects:[],available:[],fieldTypes:['text']};let resolve:((value:unknown)=>void)|undefined;const routes:Array<[string,string|undefined]>=[];
 const view=f.make(async(u:string,o?:RequestInit)=>{routes.push([u,o?.method]);if(u==='/api/blueprints')return [{kind:'task',title:'Task',source:'built-in'}];if(routes.length===2)return blueprint;return new Promise(r=>{resolve=r;});}).blueprint;
 await view.loadBlueprints('task');f.node('bp-template').value='changed';const wait=f.node('bp-save').events.click();f.state.projectGeneration++;f.state.projectId='a1b2c3d4e5f7';present(resolve)(blueprint);await wait;assert.ok(routes.every(([,method])=>method!=='PUT'));
});
