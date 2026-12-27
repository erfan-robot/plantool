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
import { esc,avatarColor } from '../src/browser-projects.ts';
import { statusLabel,priorityLabel } from '../src/browser-workspace.ts';
import { initProject,openProject } from '../src/index.js';
import { serve } from '../src/server.ts';
class Element {
 declare dataset: Record<string,string>;
 declare events: Record<string,EventHandler>;
 declare queries: Map<string,Element[]>;
 declare attrs: Record<string,string>;
 declare innerHTML: string;
 declare value: string;
 declare hidden: boolean;
 declare focused: boolean;
 declare matches: string;
 declare id: string;
 declare retry: Element;
constructor(fields:Partial<Element>={}){Object.assign(this,{dataset:{},attrs:{},events:{},queries:new Map(),innerHTML:'',hidden:true,value:''},fields);}querySelectorAll(s:string){return this.queries.get(s)||[];}addEventListener(k:string,f:EventHandler){this.events[k]=f;}setAttribute(k:string,v:string){this.attrs[k]=v;}removeAttribute(k:string){delete this.attrs[k];}focus(){this.focused=true;}closest(s:string){return this.matches?.includes(s)?this:null;}}
function fixture(){
 const source=browserSearchScript(),html=renderAppHtml('test');assert.ok(html.includes(source));assert.ok(html.replace(/\s/g,'').includes('=createBrowserSearch(state,document'));
 const b=vm.createContext({URL,URLSearchParams,Headers,fetch,Element,HTMLInputElement:Element,setTimeout,clearTimeout});
 vm.runInContext(browserFoundationScript()+'\n'+browserSharedUiScript()+'\n'+source,b);const state=b.createBrowserState();state.projectId='a1b2c3d4e5f6';
 const nodes=new Map<string,Element>(),node=(id:string)=>{if(!nodes.has(id))nodes.set(id,new Element());return present(nodes.get(id));},events:Record<string,EventHandler>={},doc={getElementById:node,addEventListener:(k:string,f:EventHandler)=>events[k]=f};
 const calls:unknown[]=[],ui=b.createSharedUi(state,doc,{esc,avatarColor,statusLabel,priorityLabel,appPath});
 const make=(api:Api)=>b.createBrowserSearch(state,doc,{api,esc,ui,openTicket:async(...a:unknown[])=>calls.push(JSON.parse(JSON.stringify(a))),loadDocuments:async()=>calls.push('docs'),showDocument:async(...a:unknown[])=>calls.push(JSON.parse(JSON.stringify(a))),setView:(v:string)=>calls.push(v),updateTicketUrl:(...a:unknown[])=>calls.push(a),loadSimilar:()=>{},confirmLeaveDraft:()=>true},b.browserSearchDecoders());
 return {b,state,node,events,calls,make};
}
const page=(query:string,items:unknown[],offset=0,nextOffset:number|null=null,total=items.length)=>({query,items,offset,limit:20,total,nextOffset,snapshot:'snap',mode:'keyword'});
const hit=(id:string,type='ticket',more={})=>({id,type,title:'<Needle>',snippet:'Needle <unsafe>',...more});
test('emitted search matches real scoped HTTP ticket/comment results and optional index status without opting in',async t=>{
 const cwd=await fs.mkdtemp(path.join(os.tmpdir(),'plantool-browser-search-'));t.after(()=>fs.rm(cwd,{recursive:true,force:true}));await initProject({cwd});
 const p=await openProject({cwd});const seed=await p.tickets.create({title:'Needle <unsafe>'});await p.comments.add(seed.id,{body:'Needle comment'});
 const app=await serve({cwd,port:0});t.after(()=>new Promise(r=>{app.server.close(r);app.server.closeAllConnections?.();}));
 const f=fixture();f.state.projectId=app.defaultProjectId;const raw=await(await fetch(app.url)).text(),csrf=present(/"csrf":"([a-f0-9]+)"/.exec(raw))[1];
 const routes:string[]=[],api=f.b.createBrowserApi({csrf},()=>f.state.projectId,(u:string,o:FetchOptions)=>{routes.push(u);return fetch(app.url+u,o);});const search=f.make(api);
 const st=await search.loadSemanticStatus();assert.equal(st.available,false);await search.runSearch('Needle');
 assert.ok(f.state.search.items.some((h:{type:string})=>h.type==='ticket'));assert.ok(f.state.search.items.some((h:{type:string})=>h.type==='comment'));assert.match(f.node('search-results').innerHTML,/<mark>Needle<\/mark>/);assert.match(f.node('search-results').innerHTML,/&lt;unsafe&gt;/);assert.match(f.node('search-results').innerHTML,/Enable semantic search/);assert.ok(routes.every(u=>!u.includes('/index/update')));
 assert.throws(()=>f.b.browserSearchDecoders().page(page('Needle',[{id:'bad'}])),/Invalid search page/);
});
test('search pagination, stale retry bounded once, escaped markup and ticket/comment/document navigation',async()=>{
 const f=fixture(),requests:string[]=[];let stale=0;
 const ticket=hit('a'),comment=hit('b','comment',{ticketId:'a'}),document=hit('c','goal');
 const s=f.make(async (u:string)=>{requests.push(u);const q=new URL('http://localhost'+u).searchParams;if(stale>0){stale--;throw Object.assign(new Error('stale'),{code:'STALE_SEARCH'});}const offset=Number(q.get('offset'));return offset?page('Needle',[comment,document],offset,null,3):page('Needle',[ticket],0,1,3);});
 const box=f.node('search-results'),link=new Element({dataset:{hitType:'ticket',hitId:'a'}}),commentLink=new Element({dataset:{hitType:'comment',hitId:'b'}}),docLink=new Element({dataset:{hitType:'goal',hitId:'c'}});box.queries.set('[data-hit-id]',[link,commentLink,docLink]);
 await s.runSearch('Needle');await s.loadSearchPage();assert.match(present(requests.at(-1)),/offset=1&snapshot=snap/);assert.equal(f.state.search.items.length,3);assert.match(box.innerHTML,/&lt;unsafe&gt;/);
 commentLink.events.click();await Promise.resolve();assert.deepEqual(f.calls,[['a',{push:true,commentId:'b'}]]);
 await s.runSearch('Needle');await s.loadSearchPage();docLink.events.click();await new Promise(r=>setTimeout(r,0));assert.deepEqual(f.calls.slice(-3),['docs','documents',['c',{push:true}]]);
 stale=1;await s.runSearch('Needle');assert.equal(f.state.search.notice,'Results were updated');const n=requests.length;stale=2;await s.runSearch('Needle');assert.equal(requests.length,n+2);assert.match(box.innerHTML,/Search failed/);
});
test('late search and semantic responses cannot overwrite another project or dismissed query',async()=>{
 const f=fixture();let resolve:((value:unknown)=>void)|undefined;const s=f.make(()=>new Promise(r=>{resolve=r;}));s.installSearch();const pending=s.runSearch('Needle');f.events.click({target:new Element()});present(resolve)(page('Needle',[hit('a')]));await pending;assert.equal(f.node('search-results').hidden,true);assert.equal(f.state.search.items.length,0);
 const wait=s.loadSemanticStatus();f.state.projectGeneration++;f.state.projectId='a1b2c3d4e5f7';present(resolve)({available:true,mode:'hybrid',generation:2});assert.equal(await wait,null);assert.equal(f.state.semantic,null);
});
