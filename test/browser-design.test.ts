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
import { browserDesignScript } from '../src/browser-design.ts';
import { esc } from '../src/browser-projects.ts';
import { statusLabel } from '../src/browser-workspace.ts';
import { initProject,openProject } from '../src/index.ts';
import { serve } from '../src/server.ts';
class Element {
 declare dataset: Record<string,string>;
 declare events: Record<string,EventHandler>;
 declare queries: Map<string,Element[]>;
 declare innerHTML: string;
 declare id: string;
constructor(fields:Partial<Element>={}){Object.assign(this,{dataset:{},events:{},queries:new Map(),innerHTML:''},fields);}querySelectorAll(s:string){return this.queries.get(s)||[];}addEventListener(k:string,f:EventHandler){this.events[k]=f;}}
function fixture(){
 const source=browserDesignScript(),html=renderAppHtml('test');assert.ok(html.includes(source));assert.ok(html.replace(/\s/g,'').includes('=createDesignPanels(state,document'));
 const b=vm.createContext({URL,URLSearchParams,Headers,fetch});vm.runInContext(browserFoundationScript()+'\n'+source,b);const state=b.createBrowserState();state.projectId='a1b2c3d4e5f6';state.view='design';
 const nodes=new Map<string,Element>(),node=(id:string)=>{if(!nodes.has(id))nodes.set(id,new Element());return present(nodes.get(id));},doc={getElementById:node},calls:unknown[][]=[];
 const make=(api:Api)=>b.createDesignPanels(state,doc,{api,esc,statusLabel,appPath,findTicket:(id:string)=>state.items.find((t:Entity)=>t.id===id),openTicket:(...a:unknown[])=>calls.push(a)},b.designPanelDecoders());
 return {b,state,node,make,calls};
}
test('emitted design, code-plan and context panels render real scoped API data',async t=>{
 const cwd=await fs.mkdtemp(path.join(os.tmpdir(),'plantool-design-ui-'));t.after(()=>fs.rm(cwd,{recursive:true,force:true}));await initProject({cwd});
 const p=await openProject({cwd});await p.saveConfig({...p.config,checks:{quick:'deno test --changed',full:'echo <unsafe-check>'}});await p.types.set('User',{email:'string'});await p.components.create({kind:'service',name:'Service'});await p.components.create({kind:'method',name:'getUser',parentId:'Service'});await p.contracts.set('getUser',{input:{userId:'string'},output:'User'});
 const a=await p.tickets.create({title:'<Provider>'}),b=await p.tickets.create({title:'Consumer',description:'Raw <unsafe>'});await p.codePlan.add(a.id,'implements','Service');await p.codePlan.add(b.id,'consumes','getUser',{requires:['userId']});
 const app=await serve({cwd,port:0});t.after(()=>new Promise(r=>{app.server.close(r);app.server.closeAllConnections?.();}));
 const f=fixture();f.state.projectId=app.defaultProjectId;f.state.items=[a,b];const raw=await(await fetch(app.url)).text(),csrf=present(/"csrf":"([a-f0-9]+)"/.exec(raw))[1];
 const api=f.b.createBrowserApi({csrf},()=>f.state.projectId,(u:string,o:FetchOptions)=>fetch(app.url+u,o)),panel=f.make(api);
 const link=new Element({dataset:{ticketId:a.id}});f.node('design-content').queries.set('[data-ticket-id]',[link]);
 await panel.loadDesign();assert.match(f.node('design-content').innerHTML,/Service.getUser/);assert.match(f.node('design-content').innerHTML,/&lt;Provider&gt;/);assert.match(f.node('design-content').innerHTML,/userId: string/);link.events.click({button:0,preventDefault(){}});assert.equal(f.calls[0][0],a.id);
 f.state.view='tickets';f.state.activeId=b.id;f.state.detailRequest=1;
 await panel.loadTicketPlan(b.id,1);assert.match(f.node('ticket-plan').innerHTML,/Consumes/);assert.match(f.node('ticket-plan').innerHTML,/Service.getUser/);assert.match(f.node('ticket-plan').innerHTML,/userId/);
 await panel.loadContextPacket(b.id,1);assert.match(f.node('context-body').innerHTML,/Complete within/);assert.match(f.node('context-body').innerHTML,/Raw &lt;unsafe&gt;/);assert.match(f.node('context-body').innerHTML,/Raw JSON/);assert.match(f.node('context-body').innerHTML,/Project verification commands/);assert.match(f.node('context-body').innerHTML,/deno test --changed/);assert.match(f.node('context-body').innerHTML,/echo &lt;unsafe-check&gt;/);assert.ok(!f.node('context-body').innerHTML.includes('<unsafe-check>'));
});
test('late panel responses cannot repaint another project or ticket; malformed response is visible',async()=>{
 const f=fixture(),pending:Array<(value:unknown)=>void>=[];const panel=f.make(()=>new Promise(r=>pending.push(r)));
 const old=panel.loadDesign();f.state.projectGeneration++;f.state.projectId='a1b2c3d4e5f7';f.node('design-content').innerHTML='New';present(pending.shift())({});await old;assert.equal(f.node('design-content').innerHTML,'New');
 f.state.view='tickets';f.state.activeId='a';f.state.detailRequest=1;const ticket=panel.loadTicketPlan('a',1),context=panel.loadContextPacket('a',1);f.state.activeId='b';f.state.detailRequest++;f.node('ticket-plan').innerHTML='Current';f.node('context-body').innerHTML='Current context';present(pending.shift())({});present(pending.shift())({});await Promise.all([ticket,context]);assert.equal(f.node('ticket-plan').innerHTML,'Current');assert.equal(f.node('context-body').innerHTML,'Current context');
 const malformed=panel.loadTicketPlan('b',2);present(pending.shift())({});await malformed;assert.match(f.node('ticket-plan').innerHTML,/Could not load the plan/);
});
test('schema rendering has bounded nesting and rejects malformed decoded design values',()=>{
 const f=fixture(),panel=f.make(async()=>({}));let s:{type:string;items?:unknown}={type:'string'};for(let i=0;i<80;i++)s={type:'array',items:s};assert.match(panel.schemaText(s),/…/);
 assert.equal(panel.schemaText({type:'object',properties:{x:{type:'string'}},required:['x']}),'{ x: string }');
 assert.throws(()=>f.b.designPanelDecoders().ticketPlan({readiness:{ready:true,reasons:[]},codePlan:{consumes:[{name:'bad',kind:null,contract:{version:'bad'}}]},errors:[],warnings:[]}),/Invalid design/);
});
