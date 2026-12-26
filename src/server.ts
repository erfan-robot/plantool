import http, { type Server } from "node:http";
import type { Project } from "./project-api-types.ts";
import { openBrowser } from "./browser-platform.ts";
import { ServerProjects } from "./server-context.ts";
import { dispatchReadRoute } from "./http-read-routes.ts";
import { dispatchSearchRoute } from "./http-search-routes.ts";
import { dispatchRecordRoute } from "./http-record-routes.ts";
import { dispatchDecisionRoute } from "./http-decision-routes.ts";
import { dispatchMethodRoute } from "./http-method-routes.ts";
import { dispatchDesignRoute } from "./http-design-routes.ts";
import { parseAppRoute, renderAppHtml } from "./ui.ts";
import {
  body,
  csrfToken,
  errorResponse,
  guardRequest,
  listenLoopback,
  send,
  sendHtml,
  validatePort,
} from "./http-transport.ts";

export interface ServeOptions {
  cwd?: string;
  port?: number;
  open?: boolean;
  register?: boolean;
}
export interface RunningServer {
  server: Server;
  url: string;
  project: Project | null;
  defaultProjectId: string | null;
}
export async function serve(
  { cwd = process.cwd(), port = 4000, open = false, register = false }:
    ServeOptions = {},
): Promise<RunningServer> {
  validatePort(port);
  const projects = await ServerProjects.open(cwd, register);
  const defaultId = projects.defaultId;
  const token = csrfToken();
  let boundPort: number | undefined;
  const server = http.createServer(async (req, res) => {
    try {
      const guard = guardRequest(req, boundPort, token);
      if (!guard.ok) return send(res, guard.status, { error: guard.error });
      const { url } = guard;
      if (req.method === "GET" && parseAppRoute(url.pathname)) {
        return sendHtml(
          res,
          renderAppHtml(token, { defaultProjectId: defaultId }),
        );
      }
      const pathname0 = url.pathname;
      if (pathname0 === "/api/projects" && req.method === "GET") {
        return send(res, 200, await projects.overview());
      }
      if (pathname0 === "/api/projects" && req.method === "POST") {
        return send(res, 201, await projects.add(await body(req)));
      }
      const pm = /^\/api\/projects\/([0-9a-f]{12})$/.exec(pathname0);
      if (pm && req.method === "DELETE") {
        return send(res, 200, await projects.remove(pm[1]));
      }
      const scope = await projects.scope(pathname0);
      if (!scope.ok) {
        return send(res, 404, { error: scope.error, code: scope.code });
      }
      const { context: ctx, pathname } = scope;

      if (
        await dispatchReadRoute({
          method: req.method,
          pathname,
          url,
          context: ctx,
          res,
        })
      ) return;
      if (
        await dispatchSearchRoute({
          method: req.method,
          pathname,
          url,
          context: ctx,
          res,
        })
      ) return;
      if (
        await dispatchDecisionRoute({
          method: req.method,
          pathname,
          url,
          context: ctx,
          res,
          req,
        })
      ) return;
      if (
        await dispatchRecordRoute({
          method: req.method,
          pathname,
          url,
          context: ctx,
          res,
          req,
        })
      ) return;
      if (
        await dispatchMethodRoute({
          method: req.method,
          pathname,
          url,
          context: ctx,
          res,
          req,
        })
      ) return;
      if (
        await dispatchDesignRoute({
          method: req.method,
          pathname,
          url,
          context: ctx,
          res,
        })
      ) return;
      return send(res, 404, { error: "Not found" });
    } catch (e) {
      const result = errorResponse(e, projects.roots());
      return send(res, result.status, result.value);
    }
  });
  try {
    boundPort = await listenLoopback(server, port);
  } catch (error) {
    projects.dispose();
    throw error;
  }
  server.on("close", () => {
    projects.dispose();
  });
  const url = `http://127.0.0.1:${boundPort}`;
  if (open) openBrowser(url);
  return {
    server,
    url,
    project: projects.defaultContext?.project ?? null,
    defaultProjectId: defaultId,
  };
}
