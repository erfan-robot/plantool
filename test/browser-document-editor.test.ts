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
import { renderAppHtml } from '../src/ui.ts';
import { browserFoundationScript } from '../src/browser-foundation.ts';
import { browserDocumentEditorScript } from '../src/browser-document-editor.ts';
import { browserDocumentDecoders } from '../src/browser-documents.ts';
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
 declare textContent: string;
 declare value: string;
 declare hidden: boolean;
 declare disabled: boolean;
 declare focused: boolean;
 declare id: string;
constructor(fields:Partial<Element>={}){Object.assign(this,{dataset:{},events:{},queries:new Map(),attrs:{},innerHTML:'',value:'',disabled:false,hidden:false},fields);}querySelectorAll(s:string){return this.queries.get(s)||[];}querySelector(s:string){return this.querySelectorAll(s)[0]??null;}addEventListener(k:string,f:EventHandler){this.events[k]=f;}setAttribute(k:string,v:string){this.attrs[k]=v;}focus(){this.focused=true;}insertAdjacentHTML(_:string,s:string){this.innerHTML+=s;}}
function fixture(){
 const source=browserDocumentEditorScript(),html=renderAppHtml('test');assert.ok(html.includes(source));assert.ok(html.replace(/\s/g,'').includes('=createDocumentEditor(state,boot,document'));
 const b=vm.createContext({URL,URLSearchParams,Headers,fetch,HTMLInputElement:Element,HTMLSelectElement:Element,HTMLTextAreaElement:Element});
 vm.runInContext(browserFoundationScript()+'\n'+source,b);const state=b.createBrowserState();state.projectId='a1b2c3d4e5f6';state.view='documents';
 const nodes=new Map<string,Element>(),node=(id:string)=>{if(!nodes.has(id))nodes.set(id,new Element({id}));return present(nodes.get(id));},doc={getElementById:node},calls:unknown[]=[];
 const make=(api:Api)=>b.createDocumentEditor(state,{statuses:['todo','done']},doc,{api,esc,statusLabel,renderMarkdown,loadDocuments:async()=>true,renderDocumentList:()=>calls.push('list'),showDocument:async(id:string,options?:{push?:boolean})=>{state.currentDocumentId=id;calls.push(['show',id,options?.push||false]);},updateDocumentUrl:(...a:unknown[])=>calls.push(a),resolveEntity:(id:string)=>{const t=state.items.find((t:Entity)=>t.id===id)||state.documents.find((d:Entity)=>d.id===id);return t?{href:"/"+id,label:t.title,type:"ticket"}:null;},docKindLabel:(k:string)=>k},browserDocumentDecoders());
 const fields=()=>{const form=node('doc-form'),fields=['doc-form-title','doc-form-state','doc-form-body','doc-form-kind','doc-form-link-input'].map(node);form.queries.set('input,textarea,select',fields);form.queries.set('input,textarea,select,button',[...fields,node('doc-form-save')]);return form;};
 return {b,state,node,calls,make,fields};
}
const submit=()=>({preventDefault(){}});
test('actual emitted document editor creates, links and saves against real scoped HTTP revisions; conflict retains draft',async t=>{
 const cwd=await fs.mkdtemp(path.join(os.tmpdir(),'plantool-doc-editor-'));t.after(()=>fs.rm(cwd,{recursive:true,force:true}));await initProject({cwd});
 const p=await openProject({cwd});const seed=await p.tickets.create({title:'Ticket'});const app=await serve({cwd,port:0});t.after(()=>new Promise(r=>{app.server.close(r);app.server.closeAllConnections?.();}));
 const f=fixture();f.state.projectId=app.defaultProjectId;f.state.items=[seed];const raw=await(await fetch(app.url)).text(),csrf=present(/"csrf":"([a-f0-9]+)"/.exec(raw))[1];
 const routes:Array<[string,string|undefined]>=[],api=f.b.createBrowserApi({csrf},()=>f.state.projectId,(u:string,o:FetchOptions)=>{routes.push([u,o.method]);const headers=new Headers(o.headers);if(o.method&&o.method!=='GET')headers.set('origin',new URL(app.url).origin);return fetch(app.url+u,{...o,headers});});const editor=f.make(api),form=f.fields();
 editor.openDocumentEditor({mode:'create',kind:'goals'});f.node('doc-form-title').value='New goal';f.node('doc-form-kind').value='goals';f.node('doc-form-state').value='todo';f.node('doc-form-body').value='**Goal** <script>';f.node('doc-form-link-input').value=seed.id;f.node('doc-form-link-add').events.click();assert.deepEqual(Array.from(f.state.docDraft.links),[seed.id]);f.node('doc-form-preview').events.click();assert.match(f.node('doc-form-preview-box').innerHTML,/<strong>Goal<\/strong>/);assert.match(f.node('doc-form-preview-box').innerHTML,/&lt;script&gt;/);
 await form.events.submit(submit());assert.equal(f.state.docDraft,null);const goal=(await p.documents.list('goals'))[0];assert.equal(goal.title,'New goal');assert.deepEqual(goal.links,[seed.id]);
 const d=await api('/api/documents/goals/'+goal.id);editor.openDocumentEditor({mode:'edit',kind:'goals',document:d});f.node('doc-form-title').value='Updated';f.node('doc-form-body').value='Body';await form.events.submit(submit());assert.equal((await p.documents.get('goals',goal.id)).title,'Updated');
 const rev=await api('/api/documents/goals/'+goal.id);editor.openDocumentEditor({mode:'edit',kind:'goals',document:rev});f.node('doc-form-title').value='My draft';await p.documents.update('goals',goal.id,{title:'Other edit'});await form.events.submit(submit());assert.equal(f.state.docDraft.dirty,true);assert.match(f.node('doc-form-status').innerHTML,/draft is kept/);assert.equal(f.node('doc-form-title').value,'My draft');assert.equal((await p.documents.get('goals',goal.id)).title,'Other edit');
});
test('dirty document needs explicit second discard; ambiguous and duplicate links not added',()=>{
 const f=fixture();f.state.items=[{id:'a',title:'Same'},{id:'b',title:'Same'}];const editor=f.make(async()=>{});f.fields();editor.openDocumentEditor({mode:'create'});f.node('doc-form-link-input').value='Same';f.node('doc-form-link-add').events.click();assert.equal(f.state.docDraft.links.length,0);assert.match(f.node('doc-form-status').textContent,/More than one/);
 f.node('doc-form-link-input').value='a';f.node('doc-form-link-add').events.click();f.node('doc-form-link-input').value='a';f.node('doc-form-link-add').events.click();assert.deepEqual(Array.from(f.state.docDraft.links),['a']);assert.equal(editor.confirmLeaveDraft(),false);assert.equal(editor.confirmLeaveDraft(),true);assert.equal(f.state.docDraft,null);
});
test('late document save cannot alter another project or its draft',async()=>{
 const f=fixture();let resolve:((value:unknown)=>void)|undefined;const editor=f.make(()=>new Promise(r=>{resolve=r;})),form=f.fields();editor.openDocumentEditor({mode:'create'});f.node('doc-form-title').value='Old project goal';f.node('doc-form-kind').value='goals';f.node('doc-form-state').value='todo';const pending=form.events.submit(submit());assert.equal(editor.confirmLeaveDraft(),false);
 f.state.projectGeneration++;f.state.projectId='a1b2c3d4e5f7';const newer={dirty:true};f.state.docDraft=newer;present(resolve)({schemaVersion:1,id:'old',title:'Old',body:'',status:'todo',createdAt:'x',updatedAt:'x',revision:'r'});await pending;assert.equal(f.state.docDraft,newer);assert.equal(f.state.documents.length,0);assert.deepEqual(f.calls,[]);
});
