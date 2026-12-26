// Temporary CLI-facing declaration for the legacy local HTTP implementation.
// PLAN-148 migrates the actual server; no other unchecked server surface is exposed here.
import type { Server } from "node:http";
import type { Project } from "./project-api-types.ts";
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
export function serve(options?: ServeOptions): Promise<RunningServer>;
