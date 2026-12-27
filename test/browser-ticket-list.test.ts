import { present } from './typed-fixtures.ts';
type EventHandler = (...args: unknown[]) => unknown;
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { renderAppHtml,appPath } from '../src/ui.ts';
import { browserFoundationScript } from '../src/browser-foundation.ts';
import { browserSharedUiScript } from '../src/browser-shared-ui.ts';
import { browserTicketListScript } from '../src/browser-ticket-list.ts';
import { browserTicketTreeScript } from '../src/browser-ticket-tree.ts';
import { esc,avatarColor } from '../src/browser-projects.ts';
import { statusLabel,priorityLabel } from '../src/browser-workspace.ts';
class Element {
 declare dataset: Record<string,string>;
 declare events: Record<string,EventHandler>;
 declare queries: Map<string,Element[]>;
 declare attrs: Record<string,string>;
 declare innerHTML: string;
 declare textContent: string;
 declare value: string;
 declare hidden: boolean;
 declare focused: boolean;
 declare matches: string[];
 declare id: string;
 declare tabIndex: number;
 declare parentElement:Element;

 constructor(fields:Partial<Element>={}){Object.assign(this,{dataset:{},attrs:{},events:{},queries:new Map(),value:'',hidden:false,innerHTML:'',textContent:'',tabIndex:0},fields);}
 querySelectorAll(s:string){return this.queries.get(s)||[];}querySelector(s:string){return this.querySelectorAll(s)[0]??null;}
 addEventListener(k:string,f:EventHandler){this.events[k]=f;}focus(){this.focused=true;}getAttribute(k:string){return this.attrs[k]??null;}setAttribute(k:string,v:string){this.attrs[k]=v;}
 closest(s:string){return this.matches?.includes(s)?this:null;}
}
const evt=(fields={})=>({button:0,prevented:false,preventDefault(){this.prevented=true;},...fields});
function fixture(){
 const source=[browserFoundationScript(),browserSharedUiScript(),browserTicketTreeScript(),browserTicketListScript()].join('\n'),html=renderAppHtml('test');assert.ok(html.includes(browserTicketListScript()));assert.ok(html.includes(browserSharedUiScript()));assert.ok(html.replace(/\s/g,'').includes('=createTicketList(state,document'));
 const b=vm.createContext({URL,URLSearchParams,Element,HTMLInputElement:Element,HTMLSelectElement:Element,CSS:{escape:(x:string)=>x},setTimeout:(f:()=>unknown)=>{f();return 0;},clearTimeout:()=>{}});
 vm.runInContext(source,b);const state=b.createBrowserState();state.projectId='a1b2c3d4e5f6';state.project={key:'P',name:'P'};
 const nodes=new Map<string,Element>(),node=(id:string)=>{if(!nodes.has(id))nodes.set(id,new Element());return present(nodes.get(id));},doc={getElementById:node,activeElement:null},calls:unknown[]=[];
 const ui=b.createSharedUi(state,doc,{esc,avatarColor,statusLabel,priorityLabel,appPath});
 type ListPort=ReturnType<typeof import("../src/browser-ticket-list.ts").createTicketList>;
 let list:Omit<ListPort,"treeKeydown">&{treeKeydown(event:ReturnType<typeof evt>):void};
 const tree=b.createTicketTree(state,{statuses:['todo','done']},doc,{esc,statusLabel,priorityLabel,renderTree:()=>list.renderTree(),renderSummary(){},renderBoard(){}},b.decodeTreePage);
 let href='http://localhost/'+state.projectId+'/list';
 list=b.createTicketList(state,doc,{esc,statusLabel,priorityLabel,keyOf:tree.keyOf,treeIndex:tree.treeIndex,ancestorsOf:tree.ancestorsOf,ui,href:()=>href,setView:(view:string)=>{state.view=view;calls.push(['view',view]);},updateTicketUrl:(...a:unknown[])=>calls.push(JSON.parse(JSON.stringify(a))),openTicket:async(...a:unknown[])=>calls.push(JSON.parse(JSON.stringify(a))),loadTree:async()=>calls.push('load')});
 return {b,state,node,doc,calls,ui,list,tree,href:(v:string)=>href=v};
}
const row=(id:string,more={})=>({id,key:'P-'+id,title:'Ticket '+id,number:null,depth:0,kind:'task',status:'todo',priority:'normal',parentId:null,childCount:0,labels:[],assignee:null,rollup:'ready',updatedAt:new Date().toISOString(),...more});

test('emitted shared UI escapes names and rejects unsafe icon and CSS class keys',()=>{
 const f=fixture();assert.match(f.ui.avatarHtml('<unsafe>'),/&lt;unsafe&gt;/);assert.doesNotMatch(f.ui.avatarHtml('<unsafe>'),/<unsafe>/);
 assert.match(f.ui.typeIcon('evil" onclick="bad'),/type-task/);assert.doesNotMatch(f.ui.typeIcon('evil" onclick="bad'),/onclick/);
 assert.match(f.ui.priorityIcon('constructor'),/priority-normal/);assert.doesNotMatch(f.ui.uiIcon('constructor'),/function Object/);assert.match(f.ui.lozenge('<new>'),/&lt;new&gt;/);
 assert.equal(f.ui.ticketHref({id:'a b'}),'/'+f.state.projectId+'/list/a%20b');
});
test('list render preserves hierarchy, branch/filter limits, escaped chips and accessible row navigation',()=>{
 const f=fixture(),host=f.node('tree'),a=new Element({dataset:{ticketId:'a'},attrs:{'aria-current':'true'},matches:['.ticket-row']}),b=new Element({dataset:{ticketId:'b'},matches:['.ticket-row']});
 const parent=new Element(),toggle=new Element({dataset:{toggleId:'a'},attrs:{'aria-expanded':'true'}});parent.queries.set('.tree-toggle',[toggle]);a.parentElement=parent;b.parentElement=new Element();
 host.queries.set('.ticket-row',[a,b]);host.queries.set('[data-ticket-id]',[a,b]);host.queries.set('[data-toggle-id]',[toggle]);host.queries.set('.tree-toggle',[toggle]);host.queries.set('.ticket-row[data-ticket-id="a"]',[a]);host.queries.set('[data-toggle-id="a"]',[toggle]);
 f.state.items=[row('a',{title:'<Parent>',childCount:1}),row('b',{title:'<Child>',depth:1,parentId:'a',rollup:'blocked',labels:['<unsafe>']})];f.state.expanded.add('a');f.state.activeId='a';
 f.list.renderTree();assert.match(host.innerHTML,/&lt;Parent&gt;/);assert.match(host.innerHTML,/&lt;Child&gt;/);assert.match(host.innerHTML,/Waiting on a blocker/);assert.equal(a.tabIndex,0);assert.equal(b.tabIndex,-1);
 f.list.treeKeydown(evt({target:a,key:'ArrowDown'}));assert.equal(b.focused,true);assert.equal(f.state.treeFocusId,'b');
 f.list.treeKeydown(evt({target:b,key:'ArrowLeft'}));assert.equal(a.focused,true);assert.equal(f.state.treeFocusId,'a');
 b.events.click(evt({ctrlKey:true}));assert.deepEqual(f.calls,[]);b.events.click(evt());assert.deepEqual(f.calls,[['b',{push:true,keepFocus:true}]]);
 toggle.events.click();assert.equal(f.state.expanded.has('a'),false);assert.doesNotMatch(host.innerHTML,/data-ticket-id="b"/);
 f.state.items=Array.from({length:205},(_,i)=>row(String(i),{title:'Matching '+i}));f.state.activeId=null;f.list.renderTree();assert.match(host.innerHTML,/Show 5 more of 5 remaining/);
 f.node('tree-filter').value='Matching';f.list.renderTree();assert.match(host.innerHTML,/remaining matches/);assert.match(f.node('filter-chips').innerHTML,/Remove filter Text/);assert.equal(f.state.matchCount,205); f.node('tree-filter').value='P-204';f.list.renderTree();assert.equal(f.state.matchCount,1);assert.match(host.innerHTML,/data-ticket-id="204"/);f.node('tree-filter').value='204';f.list.renderTree();assert.equal(f.state.matchCount,1);
 const all=new Element({dataset:{clear:'all'}});f.node('filter-chips').queries.set('[data-clear]',[all]);f.node('label-filter').value='<unsafe>';f.list.renderTree();assert.match(f.node('filter-chips').innerHTML,/&lt;unsafe&gt;/);all.events.click();assert.equal(f.node('tree-filter').value,'');assert.equal(f.node('label-filter').value,'');
});
test('list back action retains roadmap deep link and clears mobile detail; stale row clicks ignored',()=>{
 const f=fixture();f.state.activeId='a';f.state.items=[row('a')];f.href('http://localhost/'+f.state.projectId+'/a?view=roadmap&mode=deps');
 f.list.showTicketList();assert.equal(f.state.recentId,'a');assert.equal(f.state.activeId,null);assert.equal(f.node('app-shell').dataset.mobileDetail,'false');assert.deepEqual(f.calls,[['view','roadmap'],[null,null,'push',{view:'roadmap'}]]);
 f.list.showTicketList({forceList:true});assert.equal(f.state.view,'tickets');
 const link=new Element({dataset:{ticketId:'a'}});f.node('tree').queries.set('[data-ticket-id]',[link]);f.list.renderTree();f.state.projectGeneration++;link.events.click(evt());assert.equal(f.calls.length,4);
});
