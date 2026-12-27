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
import { renderAppHtml,appPath } from '../src/ui.ts';
import { browserFoundationScript } from '../src/browser-foundation.ts';
import { browserSharedUiScript } from '../src/browser-shared-ui.ts';
import { browserTicketDetailScript } from '../src/browser-ticket-detail.ts';
import { ticketPanelDecoders } from '../src/browser-ticket-panels.ts';
import { esc,avatarColor,relTime } from '../src/browser-projects.ts';
import { statusLabel,priorityLabel } from '../src/browser-workspace.ts';
import { initProject,openProject } from '../src/index.js';
import { serve } from '../src/server.ts';
class Element {
 declare dataset: Record<string,string>;
 declare events: Record<string,EventHandler>;
 declare queries: Map<string,Element[]>;
 declare innerHTML: string;
 declare value: string;
 declare hidden: boolean;
 declare disabled: boolean;
 declare focused: boolean;
 declare id: string;
 declare scrollTop: number;
 declare isConnected: boolean;
 declare scrolled: boolean;
 declare data:Record<string,unknown>;
constructor(fields:Partial<Element>={}){Object.assign(this,{dataset:{},events:{},queries:new Map(),innerHTML:'',hidden:false,value:'',disabled:false,scrollTop:0,isConnected:true},fields);}querySelectorAll(s:string){return this.queries.get(s)||[];}querySelector(s:string){return this.querySelectorAll(s)[0]??null;}addEventListener(k:string,f:EventHandler){this.events[k]=f;}focus(){this.focused=true;}scrollIntoView(){this.scrolled=true;}matches(){return true;}insertAdjacentHTML(_:string,s:string){this.innerHTML+=s;}requestSubmit(){return this.events.submit?.({preventDefault(){}});}}
function fixture(){
 const source=browserTicketDetailScript(),html=renderAppHtml('test');assert.ok(html.includes(source));assert.ok(html.replace(/\s/g,'').includes('=createTicketDetail(state,boot,document'));
 const b=vm.createContext({URL,URLSearchParams,Headers,fetch,Element,HTMLFormElement:Element,HTMLDetailsElement:Element,FormData:class{constructor(form:Element){return Object.entries(form.data||{});}},setTimeout,clearTimeout,requestAnimationFrame:(f:()=>unknown)=>f(),CSS:{escape:(x:string)=>x}});
 vm.runInContext(browserFoundationScript()+'\n'+browserSharedUiScript()+'\n'+source,b);const state=b.createBrowserState();state.projectId='a1b2c3d4e5f6';state.view='tickets';state.project={key:'P',name:'P'};
 const nodes=new Map<string,Element>(),node=(id:string)=>{if(!nodes.has(id))nodes.set(id,new Element());return present(nodes.get(id));},doc={getElementById:node,activeElement:null,body:new Element()},calls:unknown[]=[],ui=b.createSharedUi(state,doc,{esc,avatarColor,statusLabel,priorityLabel,appPath});
 const make=(api:Api)=>b.createTicketDetail(state,{statuses:['todo','in_progress','done']},doc,{api,esc,statusLabel,priorityLabel,relTime,appPath,ui,history:{state:{},replaceState:(...a:unknown[])=>calls.push(a)},listState:()=>({filter:'',status:'',priority:'',kind:'',label:'',scroll:0}),updateTicketUrl:(...a:unknown[])=>calls.push(a),setView:(v:string)=>state.view=v,restoreListState(){},renderTree(){},expandTo(){},ancestorsOf:()=>[],keyOf:(t:{key?:string})=>t.key||'',panels:{commentsHtml:()=>'<p>No comments yet.</p>',wireCommentForm(){},wireCommentPaging(){},loadSimilar(){},loadTicketRelations(){}},panelDecoders:ticketPanelDecoders(),collectEditFields:()=>({}),loadTree:async()=>{},loadTicketFields(){},loadTicketPlan(){},loadChecklist(){},loadContextPacket(){},showTicketList(){},openCreateDialog(){}},b.ticketDetailDecoders(),b.saveTicketEdit);
 return {b,state,node,calls,make};
}
const submit=(t:{title:string;status:string;priority:string;kind?:string;description:string;labels:string[]},extra:Record<string,unknown>={})=>({title:t.title,status:t.status,priority:t.priority,kind:t.kind||'task',description:t.description,labels:t.labels,...extra});
test('emitted ticket detail reads real scoped version, renders editor, saves per-field revision and preserves hidden properties',async t=>{
 const cwd=await fs.mkdtemp(path.join(os.tmpdir(),'plantool-ticket-detail-'));t.after(()=>fs.rm(cwd,{recursive:true,force:true}));await initProject({cwd});
 const p=await openProject({cwd});const seed=await p.tickets.create({title:'<Initial>',description:'Text'});const app=await serve({cwd,port:0});t.after(()=>new Promise(r=>{app.server.close(r);app.server.closeAllConnections?.();}));
 const f=fixture();f.state.projectId=app.defaultProjectId;const raw=await(await fetch(app.url)).text(),csrf=present(/"csrf":"([a-f0-9]+)"/.exec(raw))[1];
 const routes:Array<[string,string|undefined]>=[],api=f.b.createBrowserApi({csrf},()=>f.state.projectId,(u:string,o:FetchOptions)=>{routes.push([u,o.method]);const headers=new Headers(o.headers);if(o.method&&o.method!=='GET')headers.set('origin',new URL(app.url).origin);return fetch(app.url+u,{...o,headers});});
 const detail=f.make(api);await detail.openTicket(seed.id,{push:true});assert.match(f.node('ticket-content').innerHTML,/&lt;Initial&gt;/);assert.match(f.node('ticket-content').innerHTML,/id="edit-ticket-form"/);assert.equal(f.node('app-shell').dataset.mobileDetail,'true');
 const before=f.b.ticketDetailDecoders().version(await api('/api/tickets/'+seed.id+'/versioned')).ticket;
 await p.tickets.update(seed.id,{description:'Other edit'});const save=f.b.saveTicketEdit,ports={api,valid:()=>true,decode:f.b.ticketDetailDecoders()};
 assert.equal(await save(seed.id,before,submit(before,{title:'Changed'}),ports),true);assert.equal((await p.tickets.get(seed.id)).title,'Changed');assert.equal((await p.tickets.get(seed.id)).description,'Other edit');
 await assert.rejects(save(seed.id,before,submit(before,{title:'Conflicting'}),ports),(e:unknown)=>typeof e==='object'&&e!==null&&'code' in e&&e.code==='CONFLICT');
 const current=(await p.tickets.get(seed.id));f.node('edit-ticket-form').data={title:'Via form',status:current.status,priority:current.priority,kind:current.kind||'task',description:current.description,labels:''};await detail.openTicket(seed.id);await f.node('edit-ticket-form').requestSubmit();assert.equal((await p.tickets.get(seed.id)).title,'Via form');
 assert.ok(routes.some(([u,m])=>u.endsWith('/'+seed.id)&&m==='PATCH'));
});
const fake=(extra={})=>({schemaVersion:1,id:'a',title:'A',description:'D',status:'todo',priority:'normal',kind:'task',labels:[],properties:{untouched:'x',change:'before'},parentId:null,createdAt:'2026-01-01',updatedAt:'2026-01-01',...extra});
test('edit guard merges only explicitly edited property keys and never writes when a project changes',async()=>{
 const f=fixture(),before=fake(),current=fake({properties:{untouched:'new',change:'before',foreign:'kept'}}),requests:Array<[string,RequestInit|undefined]>=[];
 const decode=f.b.ticketDetailDecoders();const save=f.b.saveTicketEdit;
 const api=async(u:string,o?:RequestInit)=>{requests.push([u,o]);return o?.method==='PATCH'?current:{ticket:current,revision:'r'};};
 assert.equal(await save('a',before,submit(before,{title:'B'}),{api,valid:()=>true,decode}),true);assert.deepEqual(JSON.parse(String(present(requests.at(-1))[1]?.body)),{title:'B',expectedRevision:'r'});
 requests.length=0;assert.equal(await save('a',before,submit(before,{properties:{untouched:'x',change:'after'}}),{api,valid:()=>true,decode}),true);assert.deepEqual(JSON.parse(String(present(requests.at(-1))[1]?.body)).properties,{untouched:'new',change:'after',foreign:'kept'});
 let valid=true;requests.length=0;assert.equal(await save('a',before,submit(before,{title:'B'}),{api:async(u:string,o?:RequestInit)=>{requests.push([u,o]);valid=false;return {ticket:current,revision:'r'};},valid:()=>valid,decode}),false);assert.equal(requests.length,1);
});
test('late key resolution and late version cannot replace the selected project ticket',async()=>{
 const f=fixture();let resolve:((value:unknown)=>void)|undefined;const detail=f.make(()=>new Promise(r=>{resolve=r;}));const pending=detail.openTicket('P-1',{push:true});f.state.projectGeneration++;f.state.projectId='a1b2c3d4e5f7';f.node('ticket-content').innerHTML='new project';present(resolve)({id:'a',title:'A'});await pending;assert.equal(f.node('ticket-content').innerHTML,'new project');assert.equal(f.calls.length,0);
});
