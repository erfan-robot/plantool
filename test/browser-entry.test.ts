import { present } from './typed-fixtures.ts';
type Handler = (...args:unknown[])=>unknown;
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { startBrowserApp } from '../src/browser-entry.ts';
import { initProject,openProject } from '../src/index.ts';
import { serve } from '../src/server.ts';

// Lightweight DOM fixture: parses actual emitted element tags and dynamic panel
// IDs, records event listeners and history. Not a graphical browser emulator.
function fixture(markup:string, href:string, fetcher:(url:string,options:RequestInit)=>Promise<Response>) {
 const nodes=new Map<string,Element>(),all:Element[]=[],windowEvents=new Map<string,Handler>(),documentEvents=new Map<string,Handler>(),storage=new Map<string,string>();
 function readAttrs(s:string){const o:Record<string,string>={};for(const m of s.matchAll(/([\w:-]+)(?:="([^"]*)"|='([^']*)'|=([^\s>]+))?/g))o[m[1]]=m[2]??m[3]??m[4]??'';return o;}
 class Element {
  declare tag:string;declare attrs:Record<string,string>;declare id:string;declare dataset:Record<string,string>;declare value:string;declare checked:boolean;declare hidden:boolean;declare events:Map<string,Handler[]>;declare children:Element[];declare style:{setProperty(...args:string[]):void};declare classList:{add(...args:string[]):void;remove(...args:string[]):void;toggle(...args:unknown[]):void;contains(name:string):boolean};declare textContent:string;declare _html:string;declare scrollTop:number;declare isConnected:boolean;
  constructor(tag='div',attributes:Record<string,string>={}){this.tag=tag;this.attrs=attributes;this.id=attributes.id||'';this.dataset={};for(const [k,v] of Object.entries(attributes))if(k.startsWith('data-'))this.dataset[k.slice(5).replace(/-([a-z])/g,(_,x)=>x.toUpperCase())]=v;this.value=attributes.value||'';this.checked='checked'in attributes;this.hidden='hidden'in attributes;this.events=new Map();this.children=[];this.style={setProperty(){}};this.classList={add(){},remove(){},toggle(){},contains(){return false;}};this.textContent='';this._html='';this.scrollTop=0;this.isConnected=true;}
  set innerHTML(s:string){this._html=String(s);for(const n of this.children){n.isConnected=false;if(n.id&&nodes.get(n.id)===n)nodes.delete(n.id);}this.children=parse(this._html,false);}
  get innerHTML(){return this._html;}
  matches(selector:string){if(selector==='button')return this.tag==='button';const m=/^(?:[a-z]+)?\[([\w-]+)(?:="([^"]*)")?\]$/.exec(selector);return m?Object.hasOwn(this.attrs,m[1])&&(m[2]===undefined||this.attrs[m[1]]===m[2]):selector[0]==='#'?this.id===selector.slice(1):false;}
  querySelectorAll(s:string){return this.children.filter(n=>n.matches(s));}querySelector(s:string){return this.querySelectorAll(s)[0]||null;}
  addEventListener(k:string,f:Handler){const a=this.events.get(k)||[];a.push(f);this.events.set(k,a);}
  async fire(k:string,extra:Record<string,unknown>={}){for(const f of this.events.get(k)||[])await f({target:this,button:0,preventDefault(){},...extra});}
  setAttribute(k:string,v:string){this.attrs[k]=v;}removeAttribute(k:string){delete this.attrs[k];}getAttribute(k:string){return this.attrs[k]??null;}
  focus(){}scrollIntoView(){}contains(x:Element){return this===x||this.children.includes(x);}
 }
 class Input extends Element{} class Select extends Element{} class Textarea extends Element{} class Form extends Element{} class Dialog extends Element{} class Details extends Element{} class Button extends Element{}
 const elementClasses:Record<string,typeof Element>={input:Input,select:Select,textarea:Textarea,form:Form,dialog:Dialog,details:Details,button:Button};
 function parse(s:string,root:boolean){const result:Element[]=[];for(const m of s.matchAll(/<([a-z][a-z0-9-]*)(?=\s|>)([^>]*)>/gi)){
 const tag=m[1].toLowerCase(),attrs=readAttrs(m[2]),C=elementClasses[tag]||Element;const n=new C(tag,attrs);if(n.id)nodes.set(n.id,n);result.push(n);if(root)all.push(n);
 }return result;}
 parse(markup.split('<script>')[0],true);
 const body=all.find(n=>n.tag==='body')||new Element('body');
 const document={body,activeElement:body,visibilityState:'visible',title:'',getElementById:(id:string)=>nodes.get(id)||null,querySelectorAll:(s:string)=>all.filter(n=>s.split(',').some(v=>n.matches(v))),addEventListener:(k:string,f:Handler)=>documentEvents.set(k,f)};
 const location={href},history={pushState(state:unknown,title:string,u:string){location.href=new URL(u,location.href).href;},replaceState(state:unknown,title:string,u:string){location.href=new URL(u,location.href).href;}};
 const ctx=vm.createContext({document,window:{addEventListener:(k:string,f:Handler)=>windowEvents.set(k,f)},location,history,URL,URLSearchParams,Headers,fetch:fetcher,crypto,sessionStorage:{getItem:(k:string)=>storage.get(k)??null,setItem:(k:string,v:string)=>storage.set(k,v),removeItem:(k:string)=>storage.delete(k)},Element,HTMLElement:Element,HTMLInputElement:Input,HTMLSelectElement:Select,HTMLTextAreaElement:Textarea,HTMLFormElement:Form,HTMLDialogElement:Dialog,HTMLDetailsElement:Details,HTMLButtonElement:Button,CSS:{escape:String},setTimeout,clearTimeout,setInterval:()=>1,clearInterval(){},requestAnimationFrame:(f:()=>unknown)=>f(),console});
 return {ctx,document,nodes,all,location,windowEvents,node:(id:string)=>present(nodes.get(id))};
}
async function until(pred:()=>boolean,label:string){for(let i=0;i<100;i++){if(pred())return;await new Promise(r=>setTimeout(r,10));}assert.fail('Timed out: '+label);}
test('complete emitted TypeScript entry starts against real HTTP, navigates ticket and project views',async t=>{
 const cwd=await fs.mkdtemp(path.join(os.tmpdir(),'plantool-entry-ui-'));t.after(()=>fs.rm(cwd,{recursive:true,force:true}));await initProject({cwd});
 const p=await openProject({cwd});const ticket=await p.tickets.create({title:'Entry smoke ticket',description:'Actual scoped content'});await p.decisions.ask('Entry decision',{owner:'human',options:['Yes','No']});
 const app=await serve({cwd,port:0});t.after(()=>new Promise(r=>{app.server.close(r);app.server.closeAllConnections?.();}));
 const url=app.url+'/'+app.defaultProjectId+'/'+ticket.id;
 const html=await(await fetch(url)).text(),script=present(/<script>([\s\S]*?)<\/script>/.exec(html))[1];assert.ok(html.includes(startBrowserApp.toString()));
 const calls:string[]=[],f=fixture(html,url,(u:string,o:RequestInit)=>{calls.push(u);return fetch(new URL(u,app.url),o);});
 const state=await vm.runInContext(script,f.ctx);
 assert.equal(state.projectId,app.defaultProjectId);assert.equal(state.activeId,ticket.id);assert.equal(state.view,'tickets');
 assert.match(f.node('ticket-content').innerHTML,/Entry smoke ticket/);assert.doesNotMatch(f.node('ticket-content').innerHTML,/could not be loaded/i);
 await until(()=>f.node('ticket-plan')?.innerHTML.includes('Ready to start'),'ticket plan');
 assert.ok(calls.some(u=>u.includes('/tickets/'+ticket.id+'/versioned')));
 const nav=f.all.find(n=>n.tag==='button'&&n.dataset.view==='decisions');assert.ok(nav);await nav.fire('click');await until(()=>f.node('decision-list').innerHTML.includes('Entry decision'),'decision list');
 assert.equal(state.view,'decisions');assert.match(f.location.href,/\/decisions$/);
 await f.node('nav-projects').fire('click');await until(()=>f.document.body.dataset.mode==='projects'&&f.node('projects-table').innerHTML.includes(present(app.defaultProjectId)),'project registry');
 assert.equal(state.projectId,null);
});
