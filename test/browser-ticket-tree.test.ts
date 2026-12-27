import { present } from './typed-fixtures.ts';
type Api = (route: string, options?: RequestInit) => Promise<unknown>;
type FetchOptions = RequestInit & {headers: Headers};
type Entity = {id:string;title:string};
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { renderAppHtml } from '../src/ui.ts';
import { browserFoundationScript } from '../src/browser-foundation.ts';
import { browserTicketTreeScript } from '../src/browser-ticket-tree.ts';
import { esc } from '../src/browser-projects.ts';
import { statusLabel,priorityLabel } from '../src/browser-workspace.ts';
import { initProject,openProject } from '../src/index.js';
import { serve } from '../src/server.ts';
class Element {
 declare attrs: Record<string,string>;
 declare innerHTML: string;
 declare textContent: string;
 declare value: string;
 declare hidden: boolean;
 declare id: string;
 declare scrollTop: number;
constructor(){Object.assign(this,{value:'',hidden:false,scrollTop:0,innerHTML:'',attrs:{}});}setAttribute(k:string,v:string){this.attrs[k]=v;}}
function fixture(){
 const source=browserTicketTreeScript(),html=renderAppHtml('test');assert.ok(html.includes(source));assert.ok(html.replace(/\s/g,'').includes('=createTicketTree(state,boot,document'));
 const b=vm.createContext({URL,URLSearchParams,Headers,fetch,HTMLInputElement:Element,HTMLSelectElement:Element});
 vm.runInContext(browserFoundationScript()+'\n'+source,b);const state=b.createBrowserState();state.projectId='a1b2c3d4e5f6';state.project={key:'P',name:'P'};
 const nodes=new Map<string,Element>(),node=(id:string)=>{if(!nodes.has(id))nodes.set(id,new Element());return present(nodes.get(id));},doc={getElementById:node},calls:unknown[]=[];
 const make=(api:Api)=>b.createTicketTree(state,{statuses:['todo','custom <unsafe>']},doc,{api,esc,statusLabel,priorityLabel,renderTree:()=>calls.push('tree'),renderSummary:()=>calls.push('summary'),renderBoard:()=>calls.push('board')},b.decodeTreePage);
 return {b,state,node,calls,make};
}
const row=(id:string,more={})=>({id,key:'P-'+id,title:'Ticket '+id,number:null,depth:0,kind:'task',status:'todo',priority:'normal',parentId:null,childCount:0,labels:[],assignee:null,rollup:'ready',updatedAt:new Date().toISOString(),...more});

test('emitted tree data pipeline uses canonical real scoped HTTP shapes and restores list state',async t=>{
 const cwd=await fs.mkdtemp(path.join(os.tmpdir(),'plantool-ticket-tree-'));t.after(()=>fs.rm(cwd,{recursive:true,force:true}));await initProject({cwd});
 const p=await openProject({cwd});const parent=await p.tickets.create({title:'Parent'}),child=await p.tickets.create({title:'Child',parentId:parent.id,labels:['<unsafe>']});
 const app=await serve({cwd,port:0});t.after(()=>new Promise(r=>{app.server.close(r);app.server.closeAllConnections?.();}));
 const f=fixture();f.state.projectId=app.defaultProjectId;const raw=await(await fetch(app.url)).text(),csrf=present(/"csrf":"([a-f0-9]+)"/.exec(raw))[1];
 const api=f.b.createBrowserApi({csrf},()=>f.state.projectId,(u:string,o:FetchOptions)=>fetch(app.url+u,o));const tree=f.make(api);
 assert.equal(await tree.loadTree(),true);assert.equal(f.state.items.length,2);assert.equal(tree.treeIndex().byId.get(child.id).parentId,parent.id);assert.equal(tree.ancestorsOf(child.id)[0].id,parent.id);assert.equal(f.state.expanded.has(parent.id),true);assert.match(f.node('label-filter').innerHTML,/&lt;unsafe&gt;/);assert.match(f.node('status-filter').innerHTML,/custom &lt;unsafe&gt;/);assert.equal(f.calls.at(-1),'summary');
 tree.restoreListState({filter:'Child',status:'todo',priority:'normal',kind:'task',label:'<unsafe>',scope:parent.id,scroll:18});assert.deepEqual(JSON.parse(JSON.stringify(tree.listState())),{filter:'Child',status:'todo',priority:'normal',kind:'task',label:'<unsafe>',scope:parent.id,scroll:18});
 await tree.loadTree();assert.equal(f.node('status-filter').value,'todo');assert.equal(f.node('priority-filter').value,'normal');
 assert.throws(()=>f.b.decodeTreePage({items:[{id:'bad'}],total:1}),/Invalid ticket tree page/);
});
test('tree pagination invalidates stale index, detects duplicate pages and bounds cyclic ancestry',async()=>{
 const f=fixture(),calls:string[]=[];let repeat=false;const tree=f.make(async (u:string)=>{calls.push(u);return {items:u.endsWith('offset=0')?[row('a',{childCount:1})]:repeat?[row('a')]:[row('b',{parentId:'a',depth:1})],total:2};});
 assert.equal(await tree.loadTree(),true);assert.deepEqual(calls,['/api/tree?limit=2000&offset=0','/api/tree?limit=2000&offset=1']);assert.equal(tree.treeIndex().byId.size,2);
 f.state.items=[row('a',{parentId:'b'}),row('b',{parentId:'a'})];assert.equal(tree.treeIndex().byId.get('a').parentId,'b');assert.deepEqual(Array.from(tree.ancestorsOf('a'),(t:unknown)=>(t as Entity).id),['b']);
 repeat=true;assert.equal(await tree.loadTree(),false);assert.match(f.node('tree-error').textContent,/changed while loading/);assert.equal(f.node('tree-more').hidden,false);assert.equal(f.state.treeLoaded,false);
});
test('late tree page cannot mutate a newly selected project',async()=>{
 const f=fixture();let resolve:((value:unknown)=>void)|undefined;const {promise:pageStarted,resolve:started}=Promise.withResolvers<void>();const tree=f.make(async (u:string)=>u.endsWith('offset=0')?{items:[row('a')],total:2}:await new Promise(r=>{resolve=r;started();}));
 const pending=tree.loadTree();await pageStarted;f.state.projectGeneration++;f.state.projectId='a1b2c3d4e5f7';f.state.items=[row('new')];present(resolve)({items:[row('b')],total:2});assert.equal(await pending,false);assert.equal(f.state.items[0].id,'new');assert.equal(f.state.items.length,1);
});
