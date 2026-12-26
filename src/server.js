import http from 'node:http';
import { openBrowser } from './browser-platform.ts';
import { ServerProjects } from './server-context.ts';
import { dispatchReadRoute } from './http-read-routes.ts';
import { dispatchSearchRoute } from './http-search-routes.ts';
import { dispatchRecordRoute } from './http-record-routes.ts';
import { dispatchDecisionRoute } from './http-decision-routes.ts';
import { dispatchMethodRoute } from './http-method-routes.ts';
import { parseAppRoute, renderAppHtml } from './ui.js';
import { body, csrfToken, errorResponse, guardRequest, listenLoopback, send, sendHtml, validatePort } from './http-transport.ts';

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

      if(await dispatchReadRoute({method:req.method,pathname,url,context:ctx,res}))return;
      if(await dispatchSearchRoute({method:req.method,pathname,url,context:ctx,res}))return;
      if(await dispatchDecisionRoute({method:req.method,pathname,url,context:ctx,res,req}))return;
      if(await dispatchRecordRoute({method:req.method,pathname,url,context:ctx,res,req}))return;
      if(await dispatchMethodRoute({method:req.method,pathname,url,context:ctx,res,req}))return;
      let m=/^\/api\/tickets\/([A-Za-z0-9-]+)\/plan$/.exec(pathname);
      if(m&&req.method==='GET'){const ctx=await project.context(m[1],{budget:1e9});const check=await project.check();const mine=x=>x.ticketId===m[1]||(x.tickets??[]).includes(m[1])||(x.consumers??[]).includes(m[1]);return send(res,200,{readiness:ctx.readiness,codePlan:ctx.codePlan,errors:check.errors.filter(mine),warnings:check.warnings.filter(mine)});}
      if(pathname==='/api/design'&&req.method==='GET'){const [components,types,contracts,check]=await Promise.all([project.components.list(),project.types.list(),project.contracts.list(),project.check()]);const {qualifiedNames}=await import('./design.js');const names=qualifiedNames(components);const tickets=await project.tickets.list({limit:Infinity});const usage=new Map();for(const t of tickets)for(const [key,list] of Object.entries(t.codePlan??{}))for(const e of list??[]){if(!usage.has(e.component))usage.set(e.component,[]);usage.get(e.component).push({ticketId:t.id,title:t.title,status:t.status,relation:key,requires:e.requires});}
        return send(res,200,{components:components.map(c=>({...c,qualifiedName:names.get(c.id),contract:contracts.find(k=>k.componentId===c.id)?{version:contracts.find(k=>k.componentId===c.id).version,input:contracts.find(k=>k.componentId===c.id).input,output:contracts.find(k=>k.componentId===c.id).output}:null,tickets:usage.get(c.id)??[]})).sort((a,b)=>a.qualifiedName.localeCompare(b.qualifiedName)),types:types.map(x=>({name:x.name,version:x.version??1,schema:x.schema,description:x.description})),check});}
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
