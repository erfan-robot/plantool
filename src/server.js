import http from 'node:http';
import { createHash } from 'node:crypto';
import { openBrowser } from './browser-platform.ts';
import { ValidationError } from './index.js';
import { ServerProjects } from './server-context.ts';
import { parseAppRoute, renderAppHtml } from './ui.js';
import { body, boolParam, csrfToken, decodeSegment, errorResponse, guardRequest, intParam, listenLoopback, send, sendHtml, validatePort } from './http-transport.ts';

export async function serve({ cwd = process.cwd(), port = 4000, open = false, register = false } = {}) {
  validatePort(port);
  const projects = await ServerProjects.open(cwd, register);
  const defaultId = projects.defaultId;
  const token = csrfToken();
  let boundPort;
  const server = http.createServer(async (req, res) => {
    try {
      const guard = guardRequest(req, boundPort, token);
      if (!guard.ok) return send(res, guard.status, { error: guard.error });
      const { url } = guard;
      if (req.method === 'GET' && parseAppRoute(url.pathname)) return sendHtml(res, renderAppHtml(token, { defaultProjectId: defaultId }));
      const pathname0=url.pathname;
      if (pathname0==='/api/projects'&&req.method==='GET') return send(res,200,await projects.overview());
      if (pathname0==='/api/projects'&&req.method==='POST') return send(res,201,await projects.add(await body(req)));
      const pm=/^\/api\/projects\/([0-9a-f]{12})$/.exec(pathname0);
      if(pm&&req.method==='DELETE')return send(res,200,await projects.remove(pm[1]));
      const scope=await projects.scope(pathname0);
      if(!scope.ok)return send(res,404,{error:scope.error,code:scope.code});
      const {context:ctx,pathname}=scope;
      const project=ctx.project;

      if (req.method==='GET'&&pathname==='/api/version')return send(res,200,await ctx.version());
      if (req.method==='GET'&&pathname==='/api/roadmap/deps')return send(res,200,await project.deps({root:url.searchParams.get('root')??undefined,includeFinished:boolParam(url,'includeFinished'),limit:intParam(url,'limit',200,1,200),snapshot:url.searchParams.get('snapshot')??undefined}));
      if (req.method==='GET'&&pathname==='/api/roadmap/graph')return send(res,200,await project.relationGraph({root:url.searchParams.get('root')??undefined,limit:intParam(url,'limit',200,1,200)}));
      if (req.method==='GET'&&pathname==='/api/roadmap/timeline')return send(res,200,await project.timeline({since:url.searchParams.get('since')??undefined,until:url.searchParams.get('until')??undefined,kind:url.searchParams.get('kind')??undefined,status:url.searchParams.get('status')??undefined,order:url.searchParams.get('order')??'asc',limit:intParam(url,'limit',50,1,200),offset:intParam(url,'offset',0,0),snapshot:url.searchParams.get('snapshot')??undefined}));
      if (req.method==='GET'&&pathname==='/api/roadmap/structure')return send(res,200,await project.roadmap.structure(url.searchParams.get('root')||null,{fields:url.searchParams.get('fields')??'plan',status:url.searchParams.get('status')??undefined,hide:url.searchParams.get('hide')??undefined,kind:url.searchParams.get('kind')??undefined,query:url.searchParams.get('q')??undefined,ready:boolParam(url,'ready'),blocked:boolParam(url,'blocked'),maxDepth:intParam(url,'maxDepth',Infinity,0),limit:intParam(url,'limit',50,1,200),offset:intParam(url,'offset',0,0),snapshot:url.searchParams.get('snapshot')??undefined}));
      if (req.method==='GET'&&pathname==='/api/tree'){const offset=intParam(url,'offset',0,0),limit=intParam(url,'limit',5000,1,5000);const {items,total}=await project.tree(null,{limit,offset,fields:'row',withTotal:true});return send(res,200,{items,total,offset,limit});}
      if (req.method==='GET'&&pathname==='/api/search/status')return send(res,200,{...await project.semantic.status(),indexing:ctx.indexing||undefined});
      if (req.method==='POST'&&pathname==='/api/index/update'){ctx.enableIndex();return send(res,202,{started:true});}
      // Decisions. Requests from the web view act for the person, so `by` defaults to human.
      if (pathname==='/api/decisions'&&req.method==='GET') return send(res,200,await project.decisions.list({all:url.searchParams.get('all')==='1'}));
      if (pathname==='/api/decisions'&&req.method==='POST'){const i=await body(req);return send(res,201,await project.decisions.ask(String(i.question??''),{parentId:i.parentId,options:i.options??[],criteria:i.criteria??[],owner:i.owner,reversible:i.reversible,why:i.why,blocks:i.blocks??[],createdBy:'web'}));}
      const dm=/^\/api\/decisions\/([^/]+)(\/[a-z]+)?$/.exec(pathname);
      if (dm) {
        const ref=decodeSegment(dm[1]), action=dm[2]??'';
        if (req.method==='GET'&&action==='') return send(res,200,await project.decisions.evaluate(ref));
        if (req.method==='POST'&&action==='/options'){const i=await body(req);return send(res,201,await project.decisions.addOption(ref,i));}
        if (req.method==='POST'&&action==='/criteria'){const i=await body(req);return send(res,200,await project.decisions.setCriteria(ref,i.criteria??''));}
        if (req.method==='POST'&&action==='/recommend'){const i=await body(req);return send(res,200,await project.decisions.recommend(ref,i.option,{why:i.why,by:i.by??'human'}));}
        if (req.method==='POST'&&action==='/decide'){const i=await body(req);return send(res,200,await project.decisions.decide(ref,i.option,{why:i.why,by:i.by??'human'}));}
        if (req.method==='POST'&&action==='/reopen'){const i=await body(req);return send(res,200,await project.decisions.reopen(ref,{by:i.by??'human'}));}
      }
      const sm=/^\/api\/options\/([^/]+)\/score$/.exec(pathname);
      if (sm&&req.method==='POST'){const i=await body(req);return send(res,200,await project.decisions.score(decodeSegment(sm[1]),i.scores??{}));}
      if (req.method==='GET'&&pathname==='/api/search'&&['hybrid','semantic'].includes(url.searchParams.get('mode'))){const types=(url.searchParams.get('types')||'').split(',').map(x=>x.trim()).filter(Boolean);const q=String(url.searchParams.get('q')??'').trim();if(!q)throw new ValidationError('Search query is required');const mode=url.searchParams.get('mode');const r=mode==='semantic'?await project.semantic.search(q,{types,limit:200}).then(x=>({mode:'semantic',...x})).catch(e=>({mode:'keyword',fallbackReason:e.message,hits:null})):await project.semantic.hybrid(q,{types});const hits=r.hits??(await project.search(q,{types}));const snapshot=createHash('sha256').update(`${r.mode}|${r.generation}|${hits.map(h=>h.type+':'+h.id).join(',')}`).digest('hex').slice(0,16);const want=url.searchParams.get('snapshot');if(want&&want!==snapshot)return send(res,409,{error:'Search results changed since the first page; restart from the first page',code:'STALE_SEARCH'});const offset=intParam(url,'offset',0,0),limit=intParam(url,'limit',20,1,100);const items=await enrichHits(project,hits.slice(offset,offset+limit).map(h=>({...h,score:undefined})));return send(res,200,{query:q,mode:r.mode,fallbackReason:r.fallbackReason,items,total:hits.length,offset,limit,nextOffset:offset+items.length<hits.length?offset+items.length:null,snapshot});}
      if (req.method==='GET'&&pathname==='/api/search'){const types=(url.searchParams.get('types')||'').split(',').map(x=>x.trim()).filter(Boolean);const page=await project.searchPage(url.searchParams.get('q'),{offset:intParam(url,'offset',0,0),limit:intParam(url,'limit',20,1,100),types,snapshot:url.searchParams.get('snapshot')||undefined});return send(res,200,{...page,mode:'keyword',items:await enrichHits(project,page.items)});}
      let m=/^\/api\/tickets\/([A-Za-z0-9-]+)$/.exec(pathname);
      if(m&&req.method==='GET')return send(res,200,await project.tickets.get(m[1]));
      m=/^\/api\/tickets\/([A-Za-z0-9-]+)\/versioned$/.exec(pathname);
      if(m&&req.method==='GET')return send(res,200,await project.tickets.getVersioned(m[1]));
      m=/^\/api\/tickets\/([A-Za-z0-9-]+)$/.exec(pathname);
      if(m&&req.method==='PATCH'){const input=await body(req);const {expectedRevision,...patch}=input;return send(res,200,await project.tickets.update(m[1],patch,{expectedRevision}));}
      if(pathname==='/api/tickets'&&req.method==='POST')return send(res,201,await project.tickets.create(await body(req)));
      m=/^\/api\/tickets\/([A-Za-z0-9-]+)\/comments$/.exec(pathname);
      if(m&&req.method==='GET'){await project.tickets.get(m[1]);const all=await project.comments.list(m[1]),limit=intParam(url,'limit',20,1,200),around=url.searchParams.get('around');let offset;let found=null;if(around){const i=all.findIndex(c=>c.id===around);found=i>=0;offset=i>=0?Math.max(0,Math.min(i-Math.floor(limit/2),all.length-limit)):Math.max(0,all.length-limit);}else offset=url.searchParams.has('offset')?intParam(url,'offset',0,0):Math.max(0,all.length-limit);return send(res,200,{items:all.slice(offset,offset+limit),total:all.length,offset,limit,...(around?{found}:{})});}
      if(m&&req.method==='POST')return send(res,201,await project.comments.add(m[1],await body(req)));
      if(pathname==='/api/documents'&&req.method==='GET'){const kind=url.searchParams.get('kind'),offset=intParam(url,'offset',0,0),limit=intParam(url,'limit',200,1,1000);const all=await project.documents.list(kind,{body:false});return send(res,200,{items:all.slice(offset,offset+limit),total:all.length,offset,limit});}
      m=/^\/api\/documents\/([a-z]+)\/([A-Za-z0-9-]+)$/.exec(pathname);
      if(m&&req.method==='GET'){const r=await project.documents.getVersioned(m[1],m[2]);return send(res,200,{...r.document,revision:r.revision});}
      if(m&&req.method==='PATCH'){const {expectedRevision,...patch}=await body(req);if(!expectedRevision)throw new ValidationError('expectedRevision is required');const r=await project.documents.update(m[1],m[2],patch,{expectedRevision});return send(res,200,{...r.document,revision:r.revision,changed:r.changed});}
      m=/^\/api\/documents\/([a-z]+)$/.exec(pathname);
      if(m&&req.method==='POST'){const input=await body(req);const d=await project.documents.create(m[1],{title:input.title,body:input.body,status:input.status,links:input.links});const r=await project.documents.getVersioned(m[1],d.id);return send(res,201,{...r.document,kind:m[1],revision:r.revision});}
      m=/^\/api\/tickets\/([A-Za-z0-9-]+)\/relations$/.exec(pathname);
      if(m&&req.method==='GET'){await project.tickets.get(m[1]);const tid=await project.resolveTicket(m[1]);const rels=await project.relations.list(tid);const tickets=new Map((await project.tickets.list({limit:Infinity})).map(x=>[x.id,x]));return send(res,200,rels.map(r=>{const outgoing=r.sourceId===tid,other=tickets.get(outgoing?r.targetId:r.sourceId);return {id:r.id,type:r.type,direction:outgoing?'outgoing':'incoming',ticket:other?{id:other.id,key:project.ticketKey(other),title:other.title,status:other.status}:{id:outgoing?r.targetId:r.sourceId,missing:true}};}));}
      m=/^\/api\/tickets\/([A-Za-z0-9-]+)\/blueprint$/.exec(pathname);
      if(m&&req.method==='GET')return send(res,200,await project.blueprints.expected(m[1]));
      if(pathname==='/api/blueprints'&&req.method==='GET')return send(res,200,await project.blueprints.list());
      m=/^\/api\/blueprints\/([a-z]+)(\/expect)?$/.exec(pathname);
      if(m&&!m[2]&&req.method==='GET')return send(res,200,await project.blueprints.describe(m[1]));
      if(m&&!m[2]&&req.method==='PUT'){const input=await body(req);return send(res,200,await project.blueprints.save(m[1],{expects:input.expects,template:input.template}));}
      if(m&&!m[2]&&req.method==='DELETE')return send(res,200,await project.blueprints.reset(m[1]));
      if(m&&m[2]&&req.method==='POST'){const input=await body(req);return send(res,200,await project.blueprints.expect(m[1],input.field,{hint:input.hint,optional:input.optional,leaf:input.leaf,before:input.before,type:input.type,values:input.values,label:input.label}));}
      if(pathname==='/api/checklists'&&req.method==='GET')return send(res,200,await project.checklists.list());
      m=/^\/api\/tickets\/([A-Za-z0-9-]+)\/checklist(\/skip)?$/.exec(pathname);
      if(m&&!m[2]&&req.method==='GET'){const coverage=await project.checklists.coverage(m[1]);return send(res,200,{coverage,suggestions:coverage.checklist?[]:await project.checklists.suggest(m[1]),checklists:coverage.checklist?[]:await project.checklists.list()});}
      if(m&&!m[2]&&req.method==='POST'){const input=await body(req);const r=await project.checklists.apply(m[1],input.name,{only:Array.isArray(input.only)?input.only:undefined,includeOptional:!!input.includeOptional,dryRun:!!input.dryRun});return send(res,input.dryRun?200:201,r);}
      if(m&&!m[2]&&req.method==='DELETE'){await project.checklists.detach(m[1]);return send(res,200,{detached:true});}
      if(m&&m[2]&&req.method==='POST'){const input=await body(req);return send(res,200,await project.checklists.skip(m[1],input.item,input.reason===undefined?'':input.reason));}
      m=/^\/api\/tickets\/([A-Za-z0-9-]+)\/checklist\/answer$/.exec(pathname);
      if(m&&req.method==='POST'){const input=await body(req);return send(res,200,await project.checklists.answer(m[1],input.item,input.note===undefined?'':input.note));}
      m=/^\/api\/tickets\/([A-Za-z0-9-]+)\/similar$/.exec(pathname);
      if(m&&req.method==='GET'){try{return send(res,200,{available:true,items:await project.semantic.similar(m[1],{limit:intParam(url,'limit',5,1,20)})});}catch(e){if(['SEMANTIC_UNAVAILABLE','NOT_INDEXED'].includes(e.code)||/not been built|not indexed/i.test(e.message))return send(res,200,{available:false,reason:e.message,items:[]});throw e;}}
      m=/^\/api\/relations\/([0-9a-f-]{36})$/.exec(pathname);
      if(m&&req.method==='DELETE'){await project.relations.remove(m[1]);return send(res,200,{removed:m[1]});}
      if(pathname==='/api/relations'&&req.method==='POST'){const input=await body(req);return send(res,201,await project.relations.add(input.sourceId,input.targetId,input.type));}
      m=/^\/api\/tickets\/([A-Za-z0-9-]+)\/plan$/.exec(pathname);
      if(m&&req.method==='GET'){const ctx=await project.context(m[1],{budget:1e9});const check=await project.check();const mine=x=>x.ticketId===m[1]||(x.tickets??[]).includes(m[1])||(x.consumers??[]).includes(m[1]);return send(res,200,{readiness:ctx.readiness,codePlan:ctx.codePlan,errors:check.errors.filter(mine),warnings:check.warnings.filter(mine)});}
      if(pathname==='/api/design'&&req.method==='GET'){const [components,types,contracts,check]=await Promise.all([project.components.list(),project.types.list(),project.contracts.list(),project.check()]);const {qualifiedNames}=await import('./design.js');const names=qualifiedNames(components);const tickets=await project.tickets.list({limit:Infinity});const usage=new Map();for(const t of tickets)for(const [key,list] of Object.entries(t.codePlan??{}))for(const e of list??[]){if(!usage.has(e.component))usage.set(e.component,[]);usage.get(e.component).push({ticketId:t.id,title:t.title,status:t.status,relation:key,requires:e.requires});}
        return send(res,200,{components:components.map(c=>({...c,qualifiedName:names.get(c.id),contract:contracts.find(k=>k.componentId===c.id)?{version:contracts.find(k=>k.componentId===c.id).version,input:contracts.find(k=>k.componentId===c.id).input,output:contracts.find(k=>k.componentId===c.id).output}:null,tickets:usage.get(c.id)??[]})).sort((a,b)=>a.qualifiedName.localeCompare(b.qualifiedName)),types:types.map(x=>({name:x.name,version:x.version??1,schema:x.schema,description:x.description})),check});}
      m=/^\/api\/context\/([A-Za-z0-9-]+)$/.exec(pathname);if(m&&req.method==='GET')return send(res,200,await project.context(m[1]));
      if(pathname==='/api/next'&&req.method==='GET')return send(res,200,await project.next({limit:intParam(url,'limit',5,1,50)}));
      if(pathname==='/api/validate'&&req.method==='GET')return send(res,200,await project.validate());
      return send(res,404,{error:'Not found'});
    } catch(e) { const result=errorResponse(e,projects.roots());return send(res,result.status,result.value); }
  });
  try { boundPort = await listenLoopback(server, port); }
  catch (error) { projects.dispose(); throw error; }
  server.on('close',()=>{projects.dispose();});
  const url=`http://127.0.0.1:${boundPort}`;
  if(open) openBrowser(url);
  return { server, url, project: projects.defaultContext?.project ?? null, defaultProjectId: defaultId };
}
/** Per-project state: the opened project and its cheap change fingerprint (size+mtime, cached 2 s). */
/** Keeps the semantic index fresh for projects where it was enabled (an index already exists or the UI asked for it). */
/** Adds what a result row needs (key, status, parent, owning ticket) and drops internal file paths. */
async function enrichHits(project,hits){if(!hits.length)return hits;const byId=new Map((await project.tickets.list({limit:Infinity})).map(t=>[t.id,t]));return hits.map(({path:_p,rank:_r,...h})=>{if(h.type==='ticket'){const t=byId.get(h.id),parent=t?.parentId&&byId.get(t.parentId);return {...h,key:h.key??project.ticketKey(t),status:t?.status,kind:t?.kind,parent:parent?{id:parent.id,key:project.ticketKey(parent),title:parent.title}:null};}if(h.type==='comment'){const t=byId.get(h.ticketId);return {...h,ticket:t?{id:t.id,key:project.ticketKey(t),title:t.title,status:t.status}:null};}return h;});}
