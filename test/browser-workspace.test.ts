import { present } from './typed-fixtures.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { renderAppHtml } from '../src/ui.ts';
import { browserFoundationScript } from '../src/browser-foundation.ts';
import { browserWorkspaceScript } from '../src/browser-workspace.ts';

class Element {
 declare dataset: Record<string,string>;
 declare textContent: string;
 declare value: string;
 declare hidden: boolean;
 declare checked: boolean;
 declare disabled: boolean;
 declare id: string;
 declare style: Record<string,unknown>;
 declare attributes: Record<string,string>;

 constructor(values:Partial<Element>={}){Object.assign(this,{dataset:{},hidden:false,style:{},value:'',checked:false,disabled:false,attributes:{}},values);}
 matches(sel:string){return sel==='button';}
 setAttribute(key:string,v:string){this.attributes[key]=v;}
 removeAttribute(key:string){delete this.attributes[key];}
}
test('emitted workspace transitions use strict typed controls, invalidate old requests and protect unsaved drafts',async()=>{
 const source=browserWorkspaceScript(),html=renderAppHtml('test');assert.ok(html.includes(source));assert.ok(html.replace(/\s/g,'').includes('const{selectProject,showProjects,setView}=workspace'));
 const browser=vm.createContext({HTMLInputElement:Element,HTMLSelectElement:Element});vm.runInContext(browserFoundationScript()+'\n'+source,browser);
 const state=browser.createBrowserState(),boot={csrf:'token',defaultProjectId:null,statuses:[],projectName:'',folder:''};
 state.projects=[{id:'a1b2c3d4e5f6',name:'First',key:'A',root:'/one',available:true,statuses:['todo']},{id:'a1b2c3d4e5f7',name:'Second',key:'B',root:'C:\\work\\two',available:true}];
 const nodes=new Map<string,Element>(),node=(id:string)=>{if(!nodes.has(id))nodes.set(id,new Element());return present(nodes.get(id));},nav=['overview','tickets','roadmap','design'].map(view=>new Element({dataset:{view}}));
 const doc={body:new Element(),title:'',getElementById:node,querySelectorAll:()=>nav};
 const calls:unknown[]=[];let leave=true,resolveFirst:(()=>void)|undefined;const ports={avatarColor:()=> '#fff',history:{pushState:(...x:unknown[])=>calls.push(['push',...x]),replaceState:(...x:unknown[])=>calls.push(['replace',...x])},confirmLeaveDraft:()=>leave,loadProjects:async()=>calls.push('projects'),renderProjects:()=>calls.push('renderProjects'),loadSemanticStatus:async()=>calls.push('semantic'),loadTree:async()=>{calls.push(['tree',state.projectId]);if(state.projectId===state.projects[0].id)await new Promise<void>(r=>{resolveFirst=r;});},pollVersion:async()=>calls.push(['poll',state.projectId]),renderRoadmapMode:()=>calls.push('mode'),loadRoadmap:()=>calls.push('roadmap'),loadDecisions:()=>calls.push('decisions'),loadBlueprints:()=>calls.push('blueprints'),loadDocuments:()=>calls.push('documents'),loadDesign:()=>calls.push('design'),renderBoard:()=>calls.push('board'),renderSummary:()=>calls.push('summary')};
 const ws=browser.createWorkspace(state,boot,doc,ports);
 state.items=[{id:'old'}];state.documents=[{id:'old-doc'}];state.roadmapDeps.data={nodes:[]};state.roadmapCollapsed.add('old');state.searchRequest=4;
 const first=ws.selectProject(state.projects[0].id);assert.equal(state.items.length,0);assert.equal(state.searchRequest,5);assert.equal(state.roadmapDeps.data,null);assert.equal(state.roadmapCollapsed.size,0);
 await ws.selectProject(state.projects[1].id);present(resolveFirst)();await first;
 assert.equal(state.projectId,state.projects[1].id);assert.equal(doc.title,'Second · plantool');assert.equal(node('project-context').textContent,'Folder: two');assert.equal(state.searchRequest,6);assert.deepEqual(calls.filter(x=>Array.isArray(x)&&x[0]==='poll'),[['poll',state.projects[1].id]]);
 ws.setView('roadmap');assert.equal(node('roadmap-page').hidden,false);assert.equal(nav[2].attributes['aria-current'],'page');assert.ok(calls.includes('roadmap'));
 ws.setView('list');assert.equal(state.view,'tickets');assert.equal(node('ticket-page').hidden,false);assert.equal(nav[1].attributes['aria-current'],'page');
 ws.setView('constructor');assert.equal(state.view,'overview');assert.equal(browser.statusLabel('in_planning'),'In planning');assert.equal(browser.statusLabel('constructor'),'constructor');
 leave=false;await ws.showProjects({push:true});assert.equal(state.projectId,state.projects[1].id);
 leave=true;await ws.showProjects({push:true});assert.equal(state.projectId,null);assert.equal(doc.body.dataset.mode,'projects');assert.equal(node('workspace').hidden,true);assert.ok(calls.includes('renderProjects'));assert.equal(state.searchRequest,7);
});
