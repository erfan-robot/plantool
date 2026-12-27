import { present } from './typed-fixtures.ts';
type EventHandler = (...args: unknown[]) => unknown;
type Api = (route: string, options?: RequestInit) => Promise<unknown>;
type FetchOptions = RequestInit & {headers: Headers};
type Entity = {id:string;title:string};
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { renderAppHtml,appPath } from '../src/ui.ts';
import { browserFoundationScript } from '../src/browser-foundation.ts';
import { browserTicketViewsScript } from '../src/browser-ticket-views.ts';
import { esc } from '../src/browser-projects.ts';
import { statusLabel,priorityLabel } from '../src/browser-workspace.ts';
import { initProject,openProject } from '../src/index.ts';
import { serve } from '../src/server.ts';
class Element {
 declare dataset: Record<string,string>;
 declare events: Record<string,EventHandler>;
 declare queries: Map<string,Element[]>;
 declare innerHTML: string;
 declare value: string;
 declare hidden: boolean;
 declare checked: boolean;
 declare focused: boolean;
 declare id: string;
 declare classList: {add(...names:string[]):void;remove(...names:string[]):void};
 declare style: Record<string,unknown>;
 declare open: boolean;

 constructor(fields:Partial<Element>={}){Object.assign(this,{dataset:{},events:{},queries:new Map(),innerHTML:'',hidden:false,value:'',checked:false,style:{setProperty(){}},classList:{add(){},remove(){}}},fields);}
 querySelectorAll(s:string){return this.queries.get(s)||[];}querySelector(s:string){return this.querySelectorAll(s)[0]??null;}
 addEventListener(k:string,f:EventHandler){this.events[k]=f;}focus(){this.focused=true;}
}
function fixture(){
 const source=browserTicketViewsScript(),html=renderAppHtml('test');assert.ok(html.includes(source));assert.ok(html.replace(/\s/g,'').includes('=createTicketViews(state,boot,document'));
 const b=vm.createContext({URL,URLSearchParams,Headers,fetch,HTMLInputElement:Element,HTMLSelectElement:Element,CSS:{escape:(x:string)=>x}});
 vm.runInContext(browserFoundationScript()+'\n'+source,b);const state=b.createBrowserState();
 state.projectId='a1b2c3d4e5f6';state.project={id:state.projectId,name:'<Project>',key:'P',available:true};state.view='overview';
 const nodes=new Map<string,Element>(),node=(id:string)=>{if(!nodes.has(id))nodes.set(id,new Element());return present(nodes.get(id));},doc={getElementById:node},calls:unknown[]=[];
 const boot={statuses:['todo','in_planning','in_progress','done']};
 const make=(api:Api,loadTree:()=>Promise<unknown>=async()=>calls.push('load'))=>b.createTicketViews(state,boot,doc,{api,esc,statusLabel,priorityLabel,typeIcon:esc,priorityIcon:esc,lozenge:esc,avatarHtml:esc,appPath,ticketHref:(t:Entity)=>appPath(state.projectId,'list-ticket',t.id),keyOf:(t:{key?:string})=>t.key||'',findTicket:(id:string)=>state.items.find((t:Entity)=>t.id===id),ancestorsOf:(id:string)=>{const out:Entity[]=[];let t=state.items.find((t:Entity)=>t.id===id);while(t?.parentId){t=state.items.find((p:Entity)=>p.id===t.parentId);if(!t)break;out.push(t);}return out;},flash:(...a:unknown[])=>calls.push(a),loadTree,openTicket:async(id:string)=>calls.push(['open',id])},b.decodeNextTickets);
 return {b,state,node,calls,make};
}
const row=(id:string,more={})=>({id,key:'P-'+id,title:'Ticket '+id,kind:'task',status:'todo',priority:'normal',parentId:null,childCount:0,labels:[],updatedAt:new Date().toISOString(),...more});

test('emitted overview and board consume real scoped Next and revision-guarded status API',async t=>{
 const cwd=await fs.mkdtemp(path.join(os.tmpdir(),'plantool-ticket-views-'));t.after(()=>fs.rm(cwd,{recursive:true,force:true}));await initProject({cwd});
 const p=await openProject({cwd});const seed=await p.tickets.create({title:'<Ready>'});const app=await serve({cwd,port:0});t.after(()=>new Promise(r=>{app.server.close(r);app.server.closeAllConnections?.();}));
 const f=fixture();f.state.projectId=app.defaultProjectId;const raw=await(await fetch(app.url)).text(),csrf=present(/"csrf":"([a-f0-9]+)"/.exec(raw))[1];
 const api=f.b.createBrowserApi({csrf},()=>f.state.projectId,(u:string,o:FetchOptions)=>{const headers=new Headers(o.headers);if(o.method&&o.method!=='GET')headers.set('origin',new URL(app.url).origin);return fetch(app.url+u,{...o,headers});});f.state.items=(await api('/api/tree')).items;
 const views=f.make(api,async()=>{f.state.items=(await api('/api/tree')).items;});await views.renderSummary();
 assert.match(f.node('summary-grid').innerHTML,/Ready to start/);assert.match(f.node('summary-next').innerHTML,/&lt;Ready&gt;/);assert.match(f.node('summary-next').innerHTML,/next-why/);
 const n=f.b.decodeNextTickets(await api('/api/next'));assert.equal(n[0].id,seed.id);assert.throws(()=>f.b.decodeNextTickets([{id:'bad'}]),/Invalid Next/);
 f.state.view='board';views.renderBoard();assert.match(f.node('board').innerHTML,/&lt;Ready&gt;/);assert.equal(await views.moveCard(seed.id,'in_progress'),true,JSON.stringify(f.calls));assert.equal((await p.tickets.get(seed.id)).status,'in_progress');
 assert.equal(await views.moveCard(seed.id,'not-a-status'),false);assert.equal((await p.tickets.get(seed.id)).status,'in_progress');
});

test('board filters, configured columns, keyboard move and late project switch prevention',async()=>{
 const f=fixture();f.state.view='board';f.state.items=[row('a',{childCount:1,title:'<Parent>'}),row('b',{parentId:'a',title:'Child',labels:['<unsafe>']}),row('c',{kind:'bug',status:'in_progress'})];
 const requests:Array<[string,RequestInit|undefined]>=[];let pending=false,resolve:(()=>void)|undefined;const views=f.make(async(u:string,o?:RequestInit)=>{requests.push([u,o]);if(pending){await new Promise<void>(r=>{resolve=r;});return {revision:'rev'};}return u.endsWith('/versioned')?{revision:'rev'}:{};});
 views.installBoard();f.node('board-parent').value='a';f.node('board-leaves').checked=true;assert.deepEqual(Array.from(views.boardItems(),(x:unknown)=>(x as Entity).id),['b']);
 f.node('board-search').value='missing';assert.equal(views.boardItems().length,0);f.node('board-search').value='';f.node('board-parent').value='';
 const card=new Element({dataset:{cardId:'b',status:'todo'}});f.node('board').queries.set('.card',[card]);f.node('board').queries.set('[data-card-id="b"]',[card]);views.renderBoard();assert.match(f.node('board').innerHTML,/&lt;unsafe&gt;/);assert.match(f.node('board').innerHTML,/data-col-status="in_planning"/);
 card.events.keydown({key:'ArrowRight',altKey:true,preventDefault(){}});await new Promise(r=>setTimeout(r,0));assert.equal(JSON.parse(String(present(requests.at(-1))[1]?.body)).status,'in_planning');assert.equal(card.focused,true);
 requests.length=0;pending=true;const moving=views.moveCard('b','done');f.state.projectGeneration++;f.state.projectId='a1b2c3d4e5f7';present(resolve)();assert.equal(await moving,false);assert.equal(requests.length,1,'no PATCH may cross a project switch');
});

test('late Next response is ignored after another project or view is selected',async()=>{
 const f=fixture();f.state.items=[row('a')];let resolve:((value:unknown)=>void)|undefined;const views=f.make(()=>new Promise(r=>{resolve=r;}));const pending=views.renderSummary();f.state.projectGeneration++;f.state.projectId='a1b2c3d4e5f7';f.node('summary-next').innerHTML='new project';present(resolve)([{id:'bad'}]);await pending;assert.equal(f.node('summary-next').innerHTML,'new project');
});

test('Next refresh follows changed readiness without using mutation routes; stale responses cannot undo fresh queue',async t=>{
 const cwd=await fs.mkdtemp(path.join(os.tmpdir(),'plantool-next-refresh-'));t.after(()=>fs.rm(cwd,{recursive:true,force:true}));await initProject({cwd});
 const p=await openProject({cwd});const parent=await p.tickets.create({title:'<Urgent parent>',priority:'urgent'});const child=await p.tickets.create({title:'Child ready',parentId:parent.id});
 const other=await p.tickets.create({title:'Other ready'});const app=await serve({cwd,port:0});t.after(()=>new Promise(r=>{app.server.close(r);app.server.closeAllConnections?.();}));
 const f=fixture();f.state.projectId=app.defaultProjectId;const raw=await(await fetch(app.url)).text(),csrf=present(/"csrf":"([a-f0-9]+)"/.exec(raw))[1];
 const api=f.b.createBrowserApi({csrf},()=>f.state.projectId,(u:string,o:FetchOptions)=>fetch(app.url+u,o));f.state.items=(await api('/api/tree')).items;
 const views=f.make(api);await views.renderSummary();
 let markup=f.node('summary-next').innerHTML;
 assert.match(markup,/Urgent \(inherited\)/);assert.match(markup,/&lt;Urgent parent&gt;/);assert.ok(markup.indexOf('Child ready')<markup.indexOf('Other ready'));
 assert.match(f.node('summary-grid').innerHTML,/Reservations and verified completion use the CLI or agent MCP/);
 await p.tickets.update(child.id,{status:'in_progress'});
 await views.refreshNext();markup=f.node('summary-next').innerHTML;assert.ok(!markup.includes('Child ready'));assert.match(markup,/Other ready/);
 assert.equal((await p.tickets.get(other.id)).status,'todo');
 // Two overlapping reads in the same scope: the older result cannot repaint.
 const n=await api('/api/next');let resolve:((value:unknown)=>void)|undefined;let calls=0;
 const race=f.make(async()=>{if(++calls===1)return new Promise(r=>{resolve=r});return n});
 const old=race.refreshNext();await race.refreshNext();const fresh=f.node('summary-next').innerHTML;present(resolve)([]);await old;assert.equal(f.node('summary-next').innerHTML,fresh);
});
test('overview polls Next even when the version hash is unchanged (lease expiry)',async()=>{
 const {browserRefreshScript}=await import('../src/browser-refresh.ts');
 const f=fixture();vm.runInContext(browserRefreshScript(),f.b);const parts={tree:'tree',documents:'docs',comments:'comments',config:'config'};
 // Use the canonical version decoder with the actual expected shape.
 const version={version:'same',parts:{...parts}};
 f.state.version='same';f.state.versionParts=version.parts;let next=0,tree=0;
 const ref=f.b.createBrowserRefresh(f.state,{visibilityState:'visible',getElementById:f.node},{api:async()=>version,loadTree:async()=>{tree++},refreshNext:async()=>{next++}},f.b.decodeProjectVersion);
 await ref.pollVersion();assert.equal(next,1);assert.equal(tree,0);await ref.pollVersion();assert.equal(next,1,'unchanged queue poll is throttled');
});
