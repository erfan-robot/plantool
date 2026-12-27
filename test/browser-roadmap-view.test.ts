import { present } from './typed-fixtures.ts';
type EventHandler = (...args: unknown[]) => unknown;
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { renderAppHtml, appPath } from '../src/ui.ts';
import { browserFoundationScript } from '../src/browser-foundation.ts';
import { browserRoadmapViewScript } from '../src/browser-roadmap-view.ts';
import { esc } from '../src/browser-projects.ts';
import { statusLabel } from '../src/browser-workspace.ts';

class Mouse {
 declare button:number;declare prevented:boolean;declare target?:Element;declare key?:string;declare ctrlKey?:boolean;
 constructor(fields:Partial<Mouse>={}){Object.assign(this,{button:0,prevented:false},fields);}
 preventDefault(){this.prevented=true;}
}
class Element {
 declare dataset: Record<string,string>;
 declare events: Record<string,EventHandler>;
 declare queries: Map<string,Element[]>;
 declare attrs: Record<string,string>;
 declare innerHTML: string;
 declare value: string;
 declare hidden: boolean;
 declare checked: boolean;
 declare focused: boolean;
 declare matches: string[];
 declare id: string;
 declare onkeydown: EventHandler;

 constructor(fields:Partial<Element>={}){Object.assign(this,{dataset:{},attrs:{},events:{},queries:new Map(),innerHTML:'',hidden:false},fields);}
 querySelectorAll(s:string){return this.queries.get(s)||[];}
 querySelector(s:string){return this.querySelectorAll(s)[0]||null;}
 getAttribute(k:string){return this.attrs[k]??null;}
 setAttribute(k:string,v:string){this.attrs[k]=v;}
 addEventListener(k:string,f:EventHandler){this.events[k]=f;}
 click(e=new Mouse()){this.events.click?.(e);}
 focus(){this.focused=true;}
 closest(s:string){return this.matches?.includes(s)?this:null;}
}
function fixture(){
 const source=browserRoadmapViewScript(),html=renderAppHtml('test');assert.ok(html.includes(source));assert.ok(html.replace(/\s/g,'').includes('=createRoadmapView(state,boot,document'));assert.ok(html.replace(/\s/g,'').includes('installRoadmapControls(state,document'));
 const b=vm.createContext({URL,URLSearchParams,Element,MouseEvent:Mouse,HTMLInputElement:Element,HTMLSelectElement:Element,CSS:{escape:(x:string)=>x}});
 vm.runInContext(browserFoundationScript()+'\n'+source,b);
 const state=b.createBrowserState();state.projectId='a1b2c3d4e5f6';state.view='roadmap';
 const nodes=new Map<string,Element>(),node=(id:string)=>{if(!nodes.has(id))nodes.set(id,new Element({value:'',checked:false}));return present(nodes.get(id));};
 const tabs=['structure','timeline','deps','graph','invalid'].map(roadmapMode=>new Element({dataset:{roadmapMode}}));
 const doc={getElementById:node,querySelectorAll:(s:string)=>s==='[data-roadmap-mode]'?tabs:[]};
 const calls:unknown[]=[],view=b.createRoadmapView(state,{statuses:['todo','custom <unsafe>']},doc,{esc,statusLabel,appPath,openTicket:async(...a:unknown[])=>calls.push(JSON.parse(JSON.stringify(a)))});
 return {b,state,node,tabs,doc,calls,view};
}
const row=(id:string,depth:number,title:string,more:Record<string,unknown>={})=>({id,key:'P-'+id,title,depth,childCount:0,kind:'task',status:'todo',rollup:'ready',blockedBy:[],...more});
const page=(items:unknown[])=>({items,offset:0,limit:100,total:items.length,nextOffset:null,snapshot:'s'});

test('emitted roadmap tree renders escaped hierarchy, keyboard focus, collapse and modifier-safe links',()=>{
 const f=fixture(),host=f.node('roadmap-tree'),root=new Element({dataset:{roadmapId:'a',depth:'0'},matches:['.roadmap-row']}),child=new Element({dataset:{roadmapId:'b',depth:'1'},matches:['.roadmap-row']}),link=new Element({attrs:{'data-roadmap-ticket':'b'}});
 const toggle=new Element({dataset:{roadmapToggle:'a'},attrs:{'aria-expanded':'true'}});host.queries.set('[data-roadmap-toggle]',[toggle]);host.queries.set('[data-roadmap-ticket]',[link]);host.queries.set('.roadmap-row:not([hidden])',[root,child]);host.queries.set('[data-roadmap-id="a"]',[root]);root.queries.set('[data-roadmap-toggle]',[toggle]);child.queries.set('[data-roadmap-ticket]',[link]);
 const data=page([row('a',0,'<Parent>',{childCount:1}),row('b',1,'Child',{blockedBy:[{title:'<Blocker>',key:'P-C',via:'provider'}]})]);
 f.view.renderRoadmapStructure(data);
 assert.match(host.innerHTML,/&lt;Parent&gt;/);assert.match(host.innerHTML,/aria-level="2"/);assert.match(host.innerHTML,/Provider P-C/);assert.match(host.innerHTML,/title="&lt;Blocker&gt;"/);assert.equal(f.state.roadmapFocusId,'a');
 const arrow=new Mouse({target:root,key:'ArrowDown'});host.onkeydown(arrow);assert.equal(arrow.prevented,true);assert.equal(child.focused,true);assert.equal(f.state.roadmapFocusId,'b');
 host.onkeydown(new Mouse({target:child,key:'Enter'}));assert.deepEqual(f.calls,[['b',{push:true,roadmap:true}]]);
 const modified=new Mouse({ctrlKey:true});link.click(modified);assert.equal(modified.prevented,false);assert.equal(f.calls.length,1);
 toggle.click();assert.equal(f.state.roadmapCollapsed.has('a'),true);assert.match(host.innerHTML,/data-roadmap-id="b" data-depth="1" hidden tabindex="-1"/);assert.equal(f.state.roadmapFocusId,'a');assert.equal(root.focused,true);
 f.view.renderRoadmapStructure(page([row('b',0,'Filtered')]));assert.equal(f.state.roadmapFocusId,'b');assert.match(host.innerHTML,/tabindex="0"/);
 f.view.renderRoadmapStructure(page([]));assert.equal(host.onkeydown,null);
});

test('emitted roadmap timeline, dependency table and SVG graph retain evidence and safe deep links',()=>{
 const f=fixture();f.state.roadmapMode='timeline';
 f.view.renderRoadmapTimeline(page([{...row('a',0,'<Done>'),completedAt:'2026-12-25T10:00:00Z',completionSource:'updatedAt',parentTitle:'<Parent>',outcome:{summary:'<Summary>',changedFiles:['a.ts','b.ts','c.ts','d.ts','e.ts']}}]));
 const timeline=f.node('roadmap-events').innerHTML;assert.match(timeline,/estimated/);assert.match(timeline,/&lt;Summary&gt;/);assert.match(timeline,/a.ts, b.ts, c.ts, d.ts/);assert.doesNotMatch(timeline,/e.ts/);assert.match(timeline,/mode=timeline/);
 f.state.roadmapDeps.root='P-1 &x';f.state.roadmapDeps.includeFinished=true;
 f.view.renderRoadmapDeps({nodes:[row('a',0,'<Source>',{contextOnly:true}),row('b',0,'Blocked')],edges:[{sourceId:'a',targetId:'b',via:'provider',inherited:true,components:[{name:'<API>',stage:'mock'}]}],totalEdges:2,truncated:true,omittedEdges:1});
 const deps=f.node('roadmap-deps-table').innerHTML;assert.match(deps,/&lt;API&gt; \(mock\)/);assert.match(deps,/Inherited/);assert.match(deps,/Context/);assert.match(deps,/1 relationships omitted/);assert.match(deps,/root=P-1%20%26x&includeFinished=true/);
 f.state.roadmapGraph.root='P-2';f.view.renderRoadmapGraph({nodes:[{...row('a',0,'<Source>',{status:'constructor'}),layer:0,row:0},{...row('b',0,'Target'),layer:1,row:0}],edges:[{sourceId:'a',targetId:'b',type:'blocks'}],layers:2,totalNodes:2,hidden:1,truncated:false});
 const graph=f.node('roadmap-graph-canvas').innerHTML;assert.match(graph,/marker-end="url\(#roadmap-graph-arrow\)"/);assert.match(graph,/mode=graph&root=P-2/);assert.match(graph,/&lt;Source&gt;/);assert.match(graph,/fill="#ffffff" stroke="#8590a2"/);assert.doesNotMatch(graph,/undefined/);
});

test('emitted roadmap controls preserve filters, reset cache and use each mode’s own URL state',()=>{
 const f=fixture(),calls:unknown[]=[],history:string[]=[];let href='http://localhost/'+f.state.projectId+'/roadmap?root=old&includeFinished=true';
 f.b.installRoadmapControls(f.state,f.doc,{href:()=>href,history:{pushState:(_s:unknown,_t:string,url:string)=>{history.push(url);href='http://localhost/'+f.state.projectId+'/roadmap'+url;}},renderRoadmapMode:f.view.renderRoadmapMode,loadRoadmap:()=>calls.push(f.state.roadmapMode),loadRoadmapPage:(...a:unknown[])=>calls.push(a),loadRoadmapDeps:()=>calls.push('deps'),loadRoadmapGraph:()=>calls.push('graph')});
 f.state.roadmapStructure.offset=100;f.state.roadmapStructure.snapshot='old';f.node('roadmap-search').events.input();assert.equal(f.state.roadmapStructure.snapshot,null);assert.equal(f.state.roadmapStructure.offset,0);assert.deepEqual(calls.at(-1),['structure',0]);
 f.state.roadmapTimeline.since='old';f.state.roadmapTimeline.offset=100;f.node('roadmap-range').events.change();assert.equal(f.state.roadmapTimeline.since,null);assert.equal(f.state.roadmapTimeline.offset,0);
 f.tabs[2].click();assert.equal(f.state.roadmapMode,'deps');assert.equal(f.tabs[2].attrs['aria-selected'],'true');assert.equal(f.node('roadmap-structure').hidden,true);assert.doesNotMatch(present(history.at(-1)),/root=|includeFinished/);assert.match(f.node('roadmap-status').innerHTML,/custom &lt;unsafe&gt;/);
 f.node('roadmap-deps-root').value=' P-3 ';f.node('roadmap-deps-finished').checked=true;f.node('roadmap-deps-form').events.submit(new Mouse());assert.match(present(history.at(-1)),/mode=deps&root=P-3&includeFinished=true/);
 f.tabs[3].click();assert.equal(f.node('roadmap-graph').hidden,false);assert.doesNotMatch(present(history.at(-1)),/root=|includeFinished/);f.node('roadmap-graph-root').value='P-4';f.node('roadmap-graph-form').events.submit(new Mouse());assert.match(present(history.at(-1)),/mode=graph&root=P-4/);
 const n=history.length;f.tabs[4].click();assert.equal(history.length,n);assert.equal(f.state.roadmapMode,'graph');
});
