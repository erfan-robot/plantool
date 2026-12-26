import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { renderAppHtml } from '../src/ui.ts';
import { browserFoundationScript } from '../src/browser-foundation.ts';
import { browserTicketFieldsScript } from '../src/browser-ticket-fields.ts';
import { ticketDetailDecoders } from '../src/browser-ticket-detail.ts';
import { esc } from '../src/browser-projects.ts';
import { initProject,openProject } from '../src/index.js';
import { serve } from '../src/server.ts';
class Element{constructor(fields={}){Object.assign(this,{dataset:{},events:{},queries:new Map(),innerHTML:'',value:'',checked:false,disabled:false},fields);}querySelectorAll(s){return this.queries.get(s)||[];}addEventListener(k,f){this.events[k]=f;}}
function fixture(){
 const source=browserTicketFieldsScript(),html=renderAppHtml('test');assert.ok(html.includes(source));assert.ok(html.replace(/\s/g,'').includes('=createTicketFields(state,document'));
 const b=vm.createContext({URL,URLSearchParams,Headers,fetch,HTMLInputElement:Element,HTMLSelectElement:Element,HTMLTextAreaElement:Element});
 vm.runInContext(browserFoundationScript()+'\n'+source,b);const state=b.createBrowserState();state.projectId='a1b2c3d4e5f6';state.activeId='a';state.detailRequest=1;
 const nodes=new Map(),node=id=>{if(!nodes.has(id))nodes.set(id,new Element());return nodes.get(id);},doc={getElementById:node},calls=[];let dirty=false;
 const make=api=>b.createTicketFields(state,doc,{api,esc,flash:(...a)=>calls.push(a),openTicket:async id=>calls.push(['open',id]),editingTicket:()=>dirty,decodeVersion:ticketDetailDecoders().version},b.browserFieldDecoders());
 return {b,state,node,calls,make,dirty:v=>dirty=v};
}
const field=(name,type,value,extra={})=>({field:name,label:'<'+name+'>',type,value,hint:'Hint',optional:false,custom:false,expected:true,...extra});
const el=(field,type,value,extra={})=>new Element({dataset:{ef:field,et:type,...extra},value});
test('real scoped blueprint fields and revision-guarded checkbox mutation; stale checkbox conflict is not overwritten',async t=>{
 const cwd=await fs.mkdtemp(path.join(os.tmpdir(),'plantool-ticket-fields-'));t.after(()=>fs.rm(cwd,{recursive:true,force:true}));await initProject({cwd});
 const p=await openProject({cwd});await p.blueprints.expect('bug','constructor',{type:'text'});const seed=await p.tickets.create({title:'Bug',kind:'bug',description:'D',acceptance:[{text:'<Verify>',met:false}],properties:{constructor:'<Unsafe>'}});
 const app=await serve({cwd,port:0});t.after(()=>new Promise(r=>{app.server.close(r);app.server.closeAllConnections?.();}));
 const f=fixture();f.state.projectId=app.defaultProjectId;f.state.activeId=seed.id;const raw=await(await fetch(app.url)).text(),csrf=/"csrf":"([a-f0-9]+)"/.exec(raw)[1];
 const routes=[],api=f.b.createBrowserApi({csrf},()=>f.state.projectId,(u,o)=>{routes.push([u,o.method]);const headers=new Headers(o.headers);if(o.method&&o.method!=='GET')headers.set('origin',new URL(app.url).origin);return fetch(app.url+u,{...o,headers});});const fields=f.make(api);
 const box=new Element({dataset:{tkField:'acceptance',tkIndex:'0'},checked:true});f.node('ticket-fields').queries.set('input[data-tk-field]',[box]);await fields.loadTicketFields(seed.id,1);
 assert.match(f.node('ticket-fields').innerHTML,/&lt;Verify&gt;/);assert.match(f.node('edit-fields').innerHTML,/&lt;Unsafe&gt;/);
 await box.events.change();assert.equal((await p.tickets.get(seed.id)).acceptance[0].met,true);
 f.state.detailRequest=2;await fields.loadTicketFields(seed.id,2);await p.tickets.update(seed.id,{acceptance:[{text:'Different',met:false}]});box.checked=false;const count=routes.filter(([u,m])=>m==='PATCH').length;await box.events.change();assert.equal(routes.filter(([u,m])=>m==='PATCH').length,count);assert.equal(box.checked,true);assert.match(f.calls.at(-1)[0],/changed elsewhere/);
});
test('editable DTOs preserve check marks, custom own keys, numeric enum values and unmodified object fields',async()=>{
 const f=fixture(),editable=[field('acceptance','checklist',[{text:'a',met:true},{text:'b',met:false}]),field('constructor','text','old',{custom:true}),field('score','number',1,{custom:true}),field('level','enum',1,{custom:true,values:[1,2]}),field('enabled','bool',false,{custom:true}),field('repro','object',{steps:['old'],expected:'before',hidden:'keep'},{shape:{steps:'list',expected:'text'}})];
 const fields=f.make(async()=>({ticketId:'a',items:[],others:[],editable}));await fields.loadTicketFields('a',1);
 const form=new Element(),checks=el('acceptance','checklist','a\nc'),custom=el('constructor','text','new'),score=el('score','number','2.5'),level=el('level','enum','1'),enabled=el('enabled','bool',''),repro=el('repro','list','new',{ek:'steps'});form.queries.set('[data-ef]',[checks,custom,score,level,enabled,repro]);
 const result=fields.collectEditFields(form,{id:'a',properties:{constructor:'old',score:1,level:1,enabled:false,other:'keep'}});
 assert.deepEqual(JSON.parse(JSON.stringify(result)),{acceptance:[{text:'a',met:true},{text:'c',met:false}],repro:{steps:['new'],expected:'before',hidden:'keep'},properties:{constructor:'new',score:2.5,level:2,enabled:false,other:'keep'}});
 assert.match(fields.editFieldHtml(field('bad"key','text','<value>')),/bad&quot;key/);assert.doesNotMatch(fields.editFieldHtml(field('bad"key','text','<value>')),/id="ef-bad"key/);
});
test('late field fetch cannot update new detail; dirty editor blocks checkbox write',async()=>{
 const f=fixture();let resolve;const fields=f.make(()=>new Promise(r=>{resolve=r;}));const pending=fields.loadTicketFields('a',1);f.state.detailRequest++;f.state.activeId='b';f.node('ticket-fields').innerHTML='new';resolve({ticketId:'a',items:[],others:[],editable:[]});await pending;assert.equal(f.node('ticket-fields').innerHTML,'new');
 const requests=[],box=new Element({dataset:{tkField:'todos',tkIndex:'0'},checked:true});f.node('ticket-fields').queries.set('input[data-tk-field]',[box]);const next=f.make(async(u,o)=>{requests.push([u,o]);return {ticketId:'b',items:[field('todos','checklist',[{text:'x',met:false}])],others:[],editable:[]};});await next.loadTicketFields('b',2);f.dirty(true);await box.events.change();assert.equal(box.checked,false);assert.equal(requests.length,1);
});
