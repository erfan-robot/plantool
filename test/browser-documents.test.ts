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
import { browserDocumentsScript } from '../src/browser-documents.ts';
import { renderMarkdown } from '../src/markdown.ts';
import { esc } from '../src/browser-projects.ts';
import { statusLabel } from '../src/browser-workspace.ts';
import { initProject,openProject } from '../src/index.js';
import { serve } from '../src/server.ts';
class Element {
 declare dataset: Record<string,string>;
 declare events: Record<string,EventHandler>;
 declare queries: Map<string,Element[]>;
 declare attrs: Record<string,string>;
 declare innerHTML: string;
 declare hidden: boolean;
 declare id: string;
constructor(fields:Partial<Element>={}){Object.assign(this,{dataset:{},events:{},queries:new Map(),attrs:{},innerHTML:'',hidden:false},fields);}querySelectorAll(s:string){return this.queries.get(s)||[];}addEventListener(k:string,f:EventHandler){this.events[k]=f;}setAttribute(k:string,v:string){this.attrs[k]=v;}removeAttribute(k:string){delete this.attrs[k];}}
function fixture(){
 const source=browserDocumentsScript(),html=renderAppHtml('test');assert.ok(html.includes(source));assert.ok(html.replace(/\s/g,'').includes('=createDocumentReader(state,document'));
 const b=vm.createContext({URL,URLSearchParams,Headers,fetch});vm.runInContext(browserFoundationScript()+'\n'+source,b);const state=b.createBrowserState();state.projectId='a1b2c3d4e5f6';state.view='documents';
 const nodes=new Map<string,Element>(),node=(id:string)=>{if(!nodes.has(id))nodes.set(id,new Element());return present(nodes.get(id));},doc={getElementById:node},calls:unknown[]=[];
 const make=(api:Api)=>b.createDocumentReader(state,doc,{api,esc,statusLabel,appPath,history:{pushState:(...a:unknown[])=>calls.push(a),replaceState:(...a:unknown[])=>calls.push(a)},renderMarkdown,findTicket:(id:string)=>state.items.find((t:Entity)=>t.id===id),openTicket:async(...a:unknown[])=>calls.push(a),confirmLeaveDraft:()=>true,openDocumentEditor:(options:unknown)=>calls.push(options),setView:(v:string)=>{state.view=v;}},b.browserDocumentDecoders());
 return {b,state,node,calls,make};
}
const meta=(id:string,title='Doc')=>({schemaVersion:1,id,title,status:'todo',createdAt:'2026-01-01',updatedAt:'2026-01-01',links:[]});
const page=(items:unknown[],offset=0,total=items.length)=>({items,offset,total,limit:500});
test('emitted document list and reader use real scoped metadata, body revision, Markdown escaping and related links',async t=>{
 const cwd=await fs.mkdtemp(path.join(os.tmpdir(),'plantool-doc-reader-'));t.after(()=>fs.rm(cwd,{recursive:true,force:true}));await initProject({cwd});
 const p=await openProject({cwd});const seed=await p.tickets.create({title:'<Ticket>'});const goal=await p.documents.create('goals',{title:'<Goal>',body:'# Heading\n\n<script>unsafe</script>\n\n[Ticket]('+seed.id+')',links:[seed.id]});const app=await serve({cwd,port:0});t.after(()=>new Promise(r=>{app.server.close(r);app.server.closeAllConnections?.();}));
 const f=fixture();f.state.projectId=app.defaultProjectId;f.state.items=[seed];const raw=await(await fetch(app.url)).text(),csrf=present(/"csrf":"([a-f0-9]+)"/.exec(raw))[1];
 const routes:string[]=[],api=f.b.createBrowserApi({csrf},()=>f.state.projectId,(u:string,o:FetchOptions)=>{routes.push(u);return fetch(app.url+u,o);}),reader=f.make(api);
 assert.equal(await reader.loadDocuments(),true);assert.equal(f.state.documents[0].kind,'goals');assert.match(f.node('doc-list').innerHTML,/&lt;Goal&gt;/);
 const link=new Element({dataset:{internalId:seed.id,internalType:'ticket'}});f.node('doc-reader').queries.set('a[data-internal-id]',[link]);
 await reader.showDocument(goal.id,{push:true});assert.match(f.node('doc-reader').innerHTML,/&lt;script&gt;/);assert.match(f.node('doc-reader').innerHTML,/Linked tickets and documents/);assert.match(f.node('doc-reader').innerHTML,/&lt;Ticket&gt;/);
 assert.ok(f.state.documentCache.get(goal.id).revision);f.node('doc-edit').events.click();assert.equal((present(f.calls.at(-1)) as {document:{id:string}}).document.id,goal.id);link.events.click({button:0,preventDefault(){}});assert.equal((present(f.calls.at(-1)) as unknown[])[0],seed.id);
 const n=routes.length;await reader.showDocument(goal.id);assert.equal(routes.length,n,'same metadata uses cached body');
});
test('document pagination coalesces, validates duplicates and refuses a late page after switch',async()=>{
 const f=fixture(),requests:string[]=[];let resolve:((value:unknown)=>void)|undefined;const {promise:pageStarted,resolve:started}=Promise.withResolvers<void>();const reader=f.make(async (u:string)=>{requests.push(u);const q=new URL('http://localhost'+u).searchParams;if(q.get('kind')!=='goals')return page([]);if(q.get('offset')==='0')return page([meta('a')],0,2);return await new Promise(r=>{resolve=r;started();});});
 const first=reader.loadDocuments(),second=reader.loadDocuments();assert.equal(first,second);await pageStarted;f.state.projectGeneration++;f.state.projectId='a1b2c3d4e5f7';f.state.documents=[{...meta('new'),kind:'goals'}];present(resolve)(page([meta('b')],1,2));assert.equal(await first,false);assert.equal(f.state.documents[0].id,'new');assert.equal(requests.length,4);
 const duplicate=f.make(async (u:string)=>{const q=new URL('http://localhost'+u).searchParams;if(q.get('kind')!=='goals')return page([]);return page([meta('a')],Number(q.get('offset')),2);});assert.equal(await duplicate.loadDocuments({force:true}),false);assert.match(f.node('doc-list').innerHTML,/changed while loading/);
});
test('late document body never overwrites cached/new selection or open draft',async()=>{
 const f=fixture();f.state.documents=[{...meta('a'),kind:'goals'},{...meta('b'),kind:'plans'}];let resolve:((value:unknown)=>void)|undefined;const reader=f.make(()=>new Promise(r=>{resolve=r;}));const pending=reader.showDocument('a');f.state.documentCache.set('b',{...meta('b'),body:'Current',revision:'r'});await reader.showDocument('b');present(resolve)({...meta('a'),body:'Old',revision:'r'});await pending;assert.match(f.node('doc-reader').innerHTML,/Current/);assert.doesNotMatch(f.node('doc-reader').innerHTML,/Old/);
});
