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
import { browserDecisionScript } from '../src/browser-decisions.ts';
import { esc } from '../src/browser-projects.ts';
import { initProject,openProject } from '../src/index.js';
import { serve } from '../src/server.ts';
class Element {
 declare dataset: Record<string,string>;
 declare events: Record<string,EventHandler>;
 declare innerHTML: string;
 declare textContent: string;
 declare value: string;
 declare checked: boolean;
 declare matches: string;
 declare id: string;
constructor(fields:Partial<Element>={}){Object.assign(this,{dataset:{},events:{},innerHTML:'',textContent:'',value:'',checked:false},fields);}addEventListener(k:string,f:EventHandler){this.events[k]=f;}closest(s:string){return this.matches===s?this:null;}}
function fixture(){
 const source=browserDecisionScript(),html=renderAppHtml('test');assert.ok(html.includes(source));assert.ok(html.replace(/\s/g,'').includes('=createDecisionPanel(state,document'));
 const b=vm.createContext({URL,URLSearchParams,Headers,fetch,Element});vm.runInContext(browserFoundationScript()+'\n'+source,b);const state=b.createBrowserState();state.projectId='a1b2c3d4e5f6';state.view='decisions';
 const nodes=new Map<string,Element>(),node=(id:string)=>{if(!nodes.has(id))nodes.set(id,new Element());return present(nodes.get(id));},doc={getElementById:node};
 const make=(api:Api)=>{const panel=b.createDecisionPanel(state,doc,{api,esc},b.decisionPanelDecoders());panel.install();return panel;};
 return {b,state,node,make};
}
const row=(id:string,owner='human')=>({id,key:'P-'+id,question:'Question '+id,owner,status:'open'});
const detail=(id:string)=>({...row(id),chosen:null,rationale:'',decidedBy:null,suggested:null,options:[{id:'choice',title:'Option',status:'todo',why:'',score:null}]});
test('emitted decisions panel filters, records real scoped human choice with rationale and reopens',async t=>{
 const cwd=await fs.mkdtemp(path.join(os.tmpdir(),'plantool-decisions-ui-'));t.after(()=>fs.rm(cwd,{recursive:true,force:true}));await initProject({cwd});
 const p=await openProject({cwd});const h=await p.decisions.ask('<Human>',{owner:'human',options:['<Option>','Alternative']});await p.decisions.ask('Agent question',{owner:'agent',options:['A','B']});
 const app=await serve({cwd,port:0});t.after(()=>new Promise(r=>{app.server.close(r);app.server.closeAllConnections?.();}));
 const f=fixture();f.state.projectId=app.defaultProjectId;const raw=await(await fetch(app.url)).text(),csrf=present(/"csrf":"([a-f0-9]+)"/.exec(raw))[1];
 let writes=0;const api=f.b.createBrowserApi({csrf},()=>f.state.projectId,(u:string,o:FetchOptions)=>{if(o?.method==='POST'){writes++;o.headers.set('Origin',new URL(app.url).origin);}return fetch(app.url+u,o);}),panel=f.make(api);
 assert.equal(await panel.loadDecisions(),true);assert.match(f.node('decision-list').innerHTML,/Agent question/);
 f.node('decision-needs-person').checked=true;f.node('decision-needs-person').events.change();assert.doesNotMatch(f.node('decision-list').innerHTML,/Agent question/);assert.match(f.node('decision-list').innerHTML,/&lt;Human&gt;/);
 const id=h.decision.id,opt=h.options[0].id;await panel.showDecision(id);assert.match(f.node('decision-reader').innerHTML,/&lt;Option&gt;/);
 await panel.action(id,opt);assert.match(f.node('decision-status').textContent,/reason first/);assert.equal(writes,0);
 f.node('decision-reason').value='  Because <safe>  ';await panel.action(id,'foreign');assert.equal(writes,0);
 await f.node('decision-reader').events.click({target:new Element({matches:'[data-decide-option]',dataset:{decideOf:id,decideOption:opt}})});
 assert.equal(writes,1);const decided=await p.decisions.evaluate(id);assert.equal(decided.chosen,opt);assert.equal(decided.decidedBy,'human');assert.equal(decided.rationale,'Because <safe>');assert.match(f.node('decision-reader').innerHTML,/Because &lt;safe&gt;/);assert.match(f.node('decision-list').innerHTML,/Nothing needs a person/);
 await f.node('decision-reader').events.click({target:new Element({matches:'[data-reopen-decision]',dataset:{reopenDecision:id}})});assert.equal(writes,2);assert.equal((await p.decisions.evaluate(id)).chosen,null);assert.match(f.node('decision-reader').innerHTML,/Choose this/);
});
test('emitted decision list and selection reject stale data, foreign options and old project actions',async()=>{
 const f=fixture(),pending=new Map<string,(value:unknown)=>void>(),calls:unknown[]=[];const panel=f.make(async(u:string,o?:RequestInit)=>{calls.push([u,o]);if(u.endsWith('?all=1'))return [row('a'),row('b')];return await new Promise(r=>pending.set(u,r));});
 await panel.loadDecisions();const a=panel.showDecision('a'),b=panel.showDecision('b');present(pending.get('/api/decisions/b'))(detail('b'));await b;present(pending.get('/api/decisions/a'))(detail('a'));await a;assert.match(f.node('decision-reader').innerHTML,/Question b/);assert.doesNotMatch(f.node('decision-reader').innerHTML,/Question a/);
 f.node('decision-reason').value='why';await panel.action('a','choice');await panel.action('b','wrong');assert.equal(calls.length,3);
 f.state.projectGeneration++;f.state.projectId='a1b2c3d4e5f7';await panel.action('b','choice');assert.equal(calls.length,3);
});
test('decision mutation completing after switch does not fetch list or repaint new project',async()=>{
 const f=fixture();let complete:((value:unknown)=>void)|undefined;const requests:string[]=[];const panel=f.make(async(u:string,o?:RequestInit)=>{requests.push(u);if(o?.method==='POST')return await new Promise(r=>complete=r);if(u.endsWith('?all=1'))return [row('a')];return detail('a');});await panel.loadDecisions();await panel.showDecision('a');f.node('decision-reason').value='reason';const pending=panel.action('a','choice');f.state.projectGeneration++;f.state.projectId='a1b2c3d4e5f7';f.node('decision-reader').innerHTML='New project';present(complete)({});await pending;assert.equal(requests.length,3);assert.equal(f.node('decision-reader').innerHTML,'New project');
});
