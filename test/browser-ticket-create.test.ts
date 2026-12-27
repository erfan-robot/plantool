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
import { browserTicketCreateScript } from '../src/browser-ticket-create.ts';
import { ticketDetailDecoders } from '../src/browser-ticket-detail.ts';
import { initProject,openProject } from '../src/index.js';
import { serve } from '../src/server.ts';
class Element {
 declare events: Record<string,EventHandler>;
 declare queries: Map<string,Element[]>;
 declare innerHTML: string;
 declare textContent: string;
 declare value: string;
 declare hidden: boolean;
 declare disabled: boolean;
 declare focused: boolean;
 declare id: string;
 declare open: boolean;
 declare name:string;
 declare onReset: ()=>void;
constructor(fields:Partial<Element>={}){Object.assign(this,{events:{},queries:new Map(),innerHTML:'',hidden:false,value:'',disabled:false,open:false},fields);}querySelectorAll(s:string){return this.queries.get(s)||[];}querySelector(s:string){return this.querySelectorAll(s)[0]??null;}addEventListener(k:string,f:EventHandler){this.events[k]=f;}focus(){this.focused=true;}showModal(){this.open=true;}close(){this.open=false;this.events.close?.();}reset(){this.onReset?.();}}
function fixture(){
 const source=browserTicketCreateScript(),html=renderAppHtml('test');assert.ok(html.includes(source));assert.ok(html.replace(/\s/g,'').includes('=createTicketDialog(state,document'));
 const b=vm.createContext({URL,URLSearchParams,Headers,fetch,Element,HTMLInputElement:Element,HTMLSelectElement:Element,HTMLTextAreaElement:Element,HTMLFormElement:Element,HTMLDialogElement:Element});
 vm.runInContext(browserFoundationScript()+'\n'+source,b);const state=b.createBrowserState();state.projectId='a1b2c3d4e5f6';state.project={key:'P',name:'P'};
 const nodes=new Map<string,Element>(),node=(id:string)=>{if(!nodes.has(id))nodes.set(id,new Element());return present(nodes.get(id));},doc={getElementById:node},calls:unknown[]=[],storage=new Map<string,string>();let serial=0;
 const form=node('create-form');form.queries.set('[type="submit"]',[new Element()]);form.onReset=()=>{for(const id of ['new-title','new-kind','new-priority','new-description','new-labels','new-request-key'])node(id).value='';node('new-kind').value='task';node('new-priority').value='normal';};
 const make=(api:Api)=>b.createTicketDialog(state,doc,{api,storage:{getItem:(k:string)=>storage.get(k)??null,setItem:(k:string,v:string)=>storage.set(k,v),removeItem:(k:string)=>storage.delete(k)},uuid:()=>('request-key-0000000'+(++serial)),loadTree:async()=>calls.push('load'),openTicket:async(...a:unknown[])=>calls.push(JSON.parse(JSON.stringify(a))),ref:ticketDetailDecoders().ref},b.browserCreateDecoders());
 return {b,state,node,calls,make,storage};
}
test('emitted create dialog replays an uncertain scoped POST with identical payload and isolates parent draft',async t=>{
 const cwd=await fs.mkdtemp(path.join(os.tmpdir(),'plantool-ticket-create-'));t.after(()=>fs.rm(cwd,{recursive:true,force:true}));await initProject({cwd});
 const p=await openProject({cwd});const parent=await p.tickets.create({title:'Parent'});const app=await serve({cwd,port:0});t.after(()=>new Promise(r=>{app.server.close(r);app.server.closeAllConnections?.();}));
 const f=fixture();f.state.projectId=app.defaultProjectId;const raw=await(await fetch(app.url)).text(),csrf=present(/"csrf":"([a-f0-9]+)"/.exec(raw))[1];
 let lose=true;const attempted:Array<BodyInit|null|undefined>=[],api=f.b.createBrowserApi({csrf},()=>f.state.projectId,async(u:string,o:FetchOptions)=>{const headers=new Headers(o.headers);if(o.method&&o.method!=='GET')headers.set('origin',new URL(app.url).origin);const res=await fetch(app.url+u,{...o,headers});if(o.method==='POST'){attempted.push(o.body);if(lose){lose=false;await res.text();throw new Error('connection lost after write');}}return res;});
 const dialog=f.make(api);dialog.installCreate();dialog.openCreateDialog({id:parent.id,title:'Parent'});f.node('new-title').value='Child';f.node('new-description').value='Description';await dialog.submitCreate();assert.match(f.node('create-error').textContent,/connection lost/);assert.equal(f.storage.size,1);
 dialog.closeCreateDialog();dialog.openCreateDialog();assert.equal(f.node('new-title').value,'');assert.equal(f.state.createParentId,null);dialog.closeCreateDialog();dialog.openCreateDialog({id:parent.id,title:'Parent'});assert.equal(f.node('new-title').value,'Child');await dialog.submitCreate();
 assert.equal(attempted.length,2);assert.equal(attempted[0],attempted[1]);assert.equal((await p.tickets.list()).filter(x=>x.title==='Child'&&x.parentId===parent.id).length,1);assert.equal(f.storage.size,0);assert.equal(f.node('create-dialog').open,false);
});
test('late template and create callbacks never populate or navigate a new project',async()=>{
 const f=fixture();let resolveTemplate:((v:unknown)=>void)|undefined,resolvePost:((v:unknown)=>void)|undefined;const dialog=f.make((u:string,o?:RequestInit)=>o?.method==='POST'?new Promise(r=>{resolvePost=r;}):new Promise(r=>{resolveTemplate=r;}));dialog.installCreate();dialog.openCreateDialog();const old=f.state.projectId;f.node('new-title').value='Test';f.node('new-description').value='My draft';const pending=dialog.submitCreate();f.state.projectGeneration++;f.state.projectId='a1b2c3d4e5f7';present(resolveTemplate)({template:'Old template',expects:[]});present(resolvePost)({id:'ticket',title:'Test'});await pending;assert.equal(f.node('new-description').value,'My draft');assert.deepEqual(f.calls,[]);assert.ok([...f.storage.keys()].every(k=>k.includes(old)));
});
test('modifying a recovered attempt rotates its key; malformed session draft cannot select another parent',async()=>{
 const f=fixture();const key='plantool-create:'+f.state.projectId+':root';f.storage.set(key,JSON.stringify({title:'Wrong parent',kind:'task',priority:'normal',description:'',labels:[],requestKey:'request-key-00000001',parentId:'wrong'}));
 const dialog=f.make(async()=>({template:'',expects:[]}));dialog.installCreate();dialog.openCreateDialog();assert.equal(f.node('new-title').value,'');dialog.closeCreateDialog();
 const draft={title:'Recover',kind:'task',priority:'normal',description:'',labels:[],requestKey:'request-key-restored'};f.storage.set(key,JSON.stringify(draft));dialog.openCreateDialog();assert.equal(f.node('new-request-key').value,draft.requestKey);f.node('new-title').name='title';f.node('new-title').value='Edited';f.node('create-form').events.input({target:f.node('new-title')});assert.notEqual(f.node('new-request-key').value,draft.requestKey);
});
