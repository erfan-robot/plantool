import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { startBrowserApp } from '../src/browser-entry.ts';
import { initProject,openProject } from '../src/index.js';
import { serve } from '../src/server.ts';

// Lightweight DOM fixture: parses actual emitted element tags and dynamic panel
// IDs, records event listeners and history. Not a graphical browser emulator.
function fixture(markup, href, fetcher) {
 const nodes=new Map(),all=[],windowEvents=new Map(),documentEvents=new Map(),storage=new Map();
 function readAttrs(s){const o={};for(const m of s.matchAll(/([\w:-]+)(?:="([^"]*)"|='([^']*)'|=([^\s>]+))?/g))o[m[1]]=m[2]??m[3]??m[4]??'';return o;}
 class Element {
  constructor(tag='div',attributes={}){this.tag=tag;this.attrs=attributes;this.id=attributes.id||'';this.dataset={};for(const [k,v] of Object.entries(attributes))if(k.startsWith('data-'))this.dataset[k.slice(5).replace(/-([a-z])/g,(_,x)=>x.toUpperCase())]=v;this.value=attributes.value||'';this.checked='checked'in attributes;this.hidden='hidden'in attributes;this.events=new Map();this.children=[];this.style={setProperty(){}};this.classList={add(){},remove(){},toggle(){},contains(){return false;}};this.textContent='';this._html='';this.scrollTop=0;this.isConnected=true;}
  set innerHTML(s){this._html=String(s);for(const n of this.children){n.isConnected=false;if(n.id&&nodes.get(n.id)===n)nodes.delete(n.id);}this.children=parse(this._html,false);}
  get innerHTML(){return this._html;}
  matches(selector){if(selector==='button')return this.tag==='button';const m=/^(?:[a-z]+)?\[([\w-]+)(?:="([^"]*)")?\]$/.exec(selector);return m?Object.hasOwn(this.attrs,m[1])&&(m[2]===undefined||this.attrs[m[1]]===m[2]):selector[0]==='#'?this.id===selector.slice(1):false;}
  querySelectorAll(s){return this.children.filter(n=>n.matches(s));}querySelector(s){return this.querySelectorAll(s)[0]||null;}
  addEventListener(k,f){const a=this.events.get(k)||[];a.push(f);this.events.set(k,a);}
  async fire(k,extra={}){for(const f of this.events.get(k)||[])await f({target:this,button:0,preventDefault(){},...extra});}
  setAttribute(k,v){this.attrs[k]=v;}removeAttribute(k){delete this.attrs[k];}getAttribute(k){return this.attrs[k]??null;}
  focus(){}scrollIntoView(){}contains(x){return this===x||this.children.includes(x);}
 }
 class Input extends Element{} class Select extends Element{} class Textarea extends Element{} class Form extends Element{} class Dialog extends Element{} class Details extends Element{} class Button extends Element{}
 function parse(s,root){const result=[];for(const m of s.matchAll(/<([a-z][a-z0-9-]*)(?=\s|>)([^>]*)>/gi)){
 const tag=m[1].toLowerCase(),attrs=readAttrs(m[2]),C={input:Input,select:Select,textarea:Textarea,form:Form,dialog:Dialog,details:Details,button:Button}[tag]||Element;const n=new C(tag,attrs);if(n.id)nodes.set(n.id,n);result.push(n);if(root)all.push(n);
 }return result;}
 parse(markup.split('<script>')[0],true);
 const body=all.find(n=>n.tag==='body')||new Element('body');
 const document={body,activeElement:body,visibilityState:'visible',title:'',getElementById:id=>nodes.get(id)||null,querySelectorAll:s=>all.filter(n=>s.split(',').some(v=>n.matches(v))),addEventListener:(k,f)=>documentEvents.set(k,f)};
 const location={href},history={pushState(state,title,u){location.href=new URL(u,location.href).href;},replaceState(state,title,u){location.href=new URL(u,location.href).href;}};
 const ctx=vm.createContext({document,window:{addEventListener:(k,f)=>windowEvents.set(k,f)},location,history,URL,URLSearchParams,Headers,fetch:fetcher,crypto,sessionStorage:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)},Element,HTMLElement:Element,HTMLInputElement:Input,HTMLSelectElement:Select,HTMLTextAreaElement:Textarea,HTMLFormElement:Form,HTMLDialogElement:Dialog,HTMLDetailsElement:Details,HTMLButtonElement:Button,CSS:{escape:String},setTimeout,clearTimeout,setInterval:()=>1,clearInterval(){},requestAnimationFrame:f=>f(),console});
 return {ctx,document,nodes,all,location,windowEvents,node:id=>nodes.get(id)};
}
async function until(pred,label){for(let i=0;i<100;i++){if(pred())return;await new Promise(r=>setTimeout(r,10));}assert.fail('Timed out: '+label);}
test('complete emitted TypeScript entry starts against real HTTP, navigates ticket and project views',async t=>{
 const cwd=await fs.mkdtemp(path.join(os.tmpdir(),'plantool-entry-ui-'));t.after(()=>fs.rm(cwd,{recursive:true,force:true}));await initProject({cwd});
 const p=await openProject({cwd});const ticket=await p.tickets.create({title:'Entry smoke ticket',description:'Actual scoped content'});await p.decisions.ask('Entry decision',{owner:'human',options:['Yes','No']});
 const app=await serve({cwd,port:0});t.after(()=>new Promise(r=>{app.server.close(r);app.server.closeAllConnections?.();}));
 const url=app.url+'/'+app.defaultProjectId+'/'+ticket.id;
 const html=await(await fetch(url)).text(),script=/<script>([\s\S]*?)<\/script>/.exec(html)[1];assert.ok(html.includes(startBrowserApp.toString()));
 const calls=[],f=fixture(html,url,(u,o)=>{calls.push(u);return fetch(new URL(u,app.url),o);});
 const state=await vm.runInContext(script,f.ctx);
 assert.equal(state.projectId,app.defaultProjectId);assert.equal(state.activeId,ticket.id);assert.equal(state.view,'tickets');
 assert.match(f.node('ticket-content').innerHTML,/Entry smoke ticket/);assert.doesNotMatch(f.node('ticket-content').innerHTML,/could not be loaded/i);
 await until(()=>f.node('ticket-plan')?.innerHTML.includes('Ready to start'),'ticket plan');
 assert.ok(calls.some(u=>u.includes('/tickets/'+ticket.id+'/versioned')));
 const nav=f.all.find(n=>n.tag==='button'&&n.dataset.view==='decisions');assert.ok(nav);await nav.fire('click');await until(()=>f.node('decision-list').innerHTML.includes('Entry decision'),'decision list');
 assert.equal(state.view,'decisions');assert.match(f.location.href,/\/decisions$/);
 await f.node('nav-projects').fire('click');await until(()=>f.document.body.dataset.mode==='projects'&&f.node('projects-table').innerHTML.includes(app.defaultProjectId),'project registry');
 assert.equal(state.projectId,null);
});
