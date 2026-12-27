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
import { browserSearchScript } from '../src/browser-search.ts';
import { browserTicketPanelsScript } from '../src/browser-ticket-panels.ts';
import { esc,avatarColor } from '../src/browser-projects.ts';
import { statusLabel,priorityLabel } from '../src/browser-workspace.ts';
import { initProject,openProject } from '../src/index.ts';
import { serve } from '../src/server.ts';
class Element {
 declare dataset: Record<string,string>;
 declare events: Record<string,EventHandler>;
 declare queries: Map<string,Element[]>;
 declare attrs: Record<string,string>;
 declare innerHTML: string;
 declare value: string;
 declare hidden: boolean;
 declare disabled: boolean;
 declare focused: boolean;
 declare id: string;
 declare scrollTop: number;
 declare parentElement:Element;
 declare open: boolean;
 declare removed: boolean;
constructor(fields:Partial<Element>={}){Object.assign(this,{dataset:{},attrs:{},events:{},queries:new Map(),innerHTML:'',hidden:false,value:'',disabled:false,scrollTop:0},fields);}querySelectorAll(s:string){return this.queries.get(s)||[];}querySelector(s:string){return this.querySelectorAll(s)[0]??null;}addEventListener(k:string,f:EventHandler){this.events[k]=f;}setAttribute(k:string,v:string){this.attrs[k]=v;}focus(){this.focused=true;}remove(){this.removed=true;}insertAdjacentHTML(where:string,html:string){this.innerHTML=where==='afterbegin'?html+this.innerHTML:this.innerHTML+html;}}
function fixture(){
 const source=browserTicketPanelsScript(),html=renderAppHtml('test');assert.ok(html.includes(source));assert.ok(html.replace(/\s/g,'').includes('=createTicketPanels(state,document'));assert.ok(/wireCommentForm\(id,\s*sequence\)/.test(html));
 const b=vm.createContext({URL,URLSearchParams,Headers,fetch,HTMLInputElement:Element,HTMLSelectElement:Element,HTMLButtonElement:Element,HTMLTextAreaElement:Element,setTimeout,clearTimeout});
 vm.runInContext(browserFoundationScript()+'\n'+browserSharedUiScript()+'\n'+browserSearchScript()+'\n'+source,b);const state=b.createBrowserState();state.projectId='a1b2c3d4e5f6';state.activeId='a';state.detailRequest=1;
 const nodes=new Map<string,Element>(),node=(id:string)=>{if(!nodes.has(id))nodes.set(id,new Element());return present(nodes.get(id));},doc={getElementById:node},calls:unknown[]=[],ui=b.createSharedUi(state,doc,{esc,avatarColor,statusLabel,priorityLabel,appPath});
 const make=(api:Api)=>b.createTicketPanels(state,doc,{api,esc,statusLabel,appPath,ui,openTicket:async(...a:unknown[])=>calls.push(JSON.parse(JSON.stringify(a))),loadTicketPlan:(...a:unknown[])=>calls.push(['plan',...a]),enableSemantic:()=>calls.push('enable')},b.ticketPanelDecoders(),b.browserSearchDecoders());
 return {b,state,node,calls,make};
}
const event=()=>({preventDefault(){}});
test('emitted comments and relationship panels consume actual scoped pages, post and confirmed removal',async t=>{
 const cwd=await fs.mkdtemp(path.join(os.tmpdir(),'plantool-ticket-panels-'));t.after(()=>fs.rm(cwd,{recursive:true,force:true}));await initProject({cwd});
 const p=await openProject({cwd});const seed=await p.tickets.create({title:'First'}),other=await p.tickets.create({title:'<Other>'});const rel=await p.relations.add(other.id,seed.id,'blocks');
 for(let i=0;i<21;i++)await p.comments.add(seed.id,{body:'<Comment '+i+'>',author:'person'});
 const app=await serve({cwd,port:0});t.after(()=>new Promise(r=>{app.server.close(r);app.server.closeAllConnections?.();}));
 const f=fixture();f.state.projectId=app.defaultProjectId;f.state.activeId=seed.id;const raw=await(await fetch(app.url)).text(),csrf=present(/"csrf":"([a-f0-9]+)"/.exec(raw))[1];
 const routes:Array<[string,string|undefined]>=[],api=f.b.createBrowserApi({csrf},()=>f.state.projectId,(u:string,o:FetchOptions)=>{routes.push([u,o.method]);const headers=new Headers(o.headers);if(o.method&&o.method!=='GET')headers.set('origin',new URL(app.url).origin);return fetch(app.url+u,{...o,headers});});const panels=f.make(api);
 const page=f.b.ticketPanelDecoders().comments(await api('/api/tickets/'+seed.id+'/comments?limit=20'));assert.equal(page.offset,1);assert.match(panels.commentsHtml(page),/Show earlier comments \(1\)/);assert.match(panels.commentsHtml(page),/&lt;Comment/);
 const earlier=(await api('/api/tickets/'+seed.id+'/comments?limit=1&offset=0')).items[0];assert.ok(earlier);assert.notEqual(earlier.id,page.items[0].id);panels.wireCommentPaging(seed.id,1,page);await f.node('comments-earlier').events.click();assert.ok(f.node('comment-list').innerHTML.includes('id="comment-'+earlier.id+'"'));assert.ok(f.node('comment-list').innerHTML.includes(esc(earlier.body)));assert.equal(f.node('comments-earlier').removed,true);
 panels.wireCommentForm(seed.id,1);f.node('comment-body').value='New comment';await f.node('comment-form').events.submit(event());assert.equal((await p.comments.list(seed.id)).length,22);
 const button=new Element({dataset:{removeRelation:rel.id}}),actions=new Element(),confirm=new Element(),cancel=new Element();actions.queries.set('[data-confirm]',[confirm]);actions.queries.set('[data-cancel]',[cancel]);button.parentElement=actions;f.node('ticket-relations').queries.set('[data-remove-relation]',[button]);await panels.loadTicketRelations(seed.id,1);assert.match(f.node('ticket-relations').innerHTML,/Blocked by/);assert.match(f.node('ticket-relations').innerHTML,/&lt;Other&gt;/);button.events.click();assert.match(actions.innerHTML,/Remove\?/);await confirm.events.click();assert.equal((await p.relations.list(seed.id)).length,0);
 await panels.loadSimilar(seed.id,1);assert.match(f.node('ticket-similar').innerHTML,/Semantic search is off/);assert.ok(routes.every(([u])=>!u.includes('/index/update')));
});
test('relationship search chooses direction safely and does not post after project or detail changes',async()=>{
 const f=fixture(),requests:Array<[string,RequestInit|undefined]>=[];
 const panels=f.make(async(u:string,o?:RequestInit)=>{requests.push([u,o]);if(u.includes('/search?'))return {query:'other',items:[{id:'b',type:'ticket',title:'<Other>',key:'P-2'}],total:1,offset:0,limit:8,nextOffset:null,snapshot:'s',mode:'keyword'};if(u.endsWith('/similar'))return {available:false,items:[]};return [];});
 await panels.loadTicketRelations('a',1);f.node('relation-add-open').events.click();f.node('relation-type').value='1';const option=new Element({dataset:{id:'b'}});f.node('relation-options').queries.set('[data-id]',[option]);f.node('relation-target').value='other';f.node('relation-target').events.input();await new Promise(r=>setTimeout(r,220));assert.match(f.node('relation-options').innerHTML,/&lt;Other&gt;/);option.events.click();assert.equal(f.node('relation-submit').disabled,false);
 await f.node('relation-form').events.submit(event());const post=requests.find(([u,o])=>u==='/api/relations'&&o?.method==='POST');assert.deepEqual(JSON.parse(String(present(post)[1]?.body)),{sourceId:'b',targetId:'a',type:'blocks'});
 const n=requests.length;f.state.projectGeneration++;f.state.projectId='a1b2c3d4e5f7';await f.node('relation-form').events.submit(event());assert.equal(requests.length,n);
});
test('old comment submit and late relationships response do not mutate a new active ticket',async()=>{
 const f=fixture();let resolve:((value:unknown)=>void)|undefined;const requests:Array<[string,RequestInit|undefined]>=[];const panels=f.make(async(u:string,o?:RequestInit)=>{requests.push([u,o]);return await new Promise(r=>{resolve=r;});});panels.wireCommentForm('a',1);f.node('comment-body').value='note';const pending=panels.loadTicketRelations('a',1);f.state.detailRequest=2;f.state.activeId='b';f.node('ticket-relations').innerHTML='new ticket';present(resolve)([]);await pending;await f.node('comment-form').events.submit(event());assert.equal(f.node('ticket-relations').innerHTML,'new ticket');assert.equal(requests.length,1);
});
