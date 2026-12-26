import fs from "node:fs";
import { createInterface } from "node:readline";
// @deno-types="./index.d.ts"
import { openProject } from "./index.js";
import { PlanError } from "./errors.ts";
import {
  type NextTicket,
  RELATION_TYPES,
  type Ticket,
  type TicketPatch,
} from "./planning-types.ts";
import type { Project } from "./index.d.ts";
import { GUIDE, guide } from "./guide.ts";

export const MCP_PROTOCOL = "2024-11-05";
export const SERVER_INSTRUCTIONS = [
  "Plan keeps this project's plan (tickets, decisions, comments) in the repository.",
  "Work loop: plantool_next, plantool_claim, plantool_context, work, plantool_done. Search with plantool_search before you create a ticket.",
  "A decision a person owns is read-only for you: report it, do not decide it. Plan text is English; talk to the person in their language.",
  "Call plantool_guide for the full briefing.",
].join(" ");

const isRecord = (x: unknown): x is Record<string, unknown> =>
  typeof x === "object" && x !== null && !Array.isArray(x);
const pkg: unknown = JSON.parse(
  fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"),
);
if (!isRecord(pkg) || typeof pkg.version !== "string") {
  throw new Error("Missing package version");
}
const version = pkg.version;
const KINDS = ["task", "feature", "bug"] as const;
const RELATIONS = RELATION_TYPES;
const str = (description: string) => ({ type: "string", description } as const);
const num = (
  description: string,
) => ({ type: "integer", minimum: 1, description } as const);
const strs = (
  description: string,
) => ({ type: "array", items: { type: "string" }, description } as const);
const bool = (
  description: string,
) => ({ type: "boolean", description } as const);
const oneOf = <const V extends readonly string[]>(
  values: V,
  description: string,
) => ({ type: "string", enum: values, description } as const);
type Field =
  | ReturnType<typeof str>
  | ReturnType<typeof num>
  | ReturnType<typeof strs>
  | ReturnType<typeof bool>
  | ReturnType<typeof oneOf>;
type Properties = Record<string, Field>;
type FieldValue<F> = F extends { enum: readonly (infer E)[] } ? E
  : F extends { type: "string" } ? string
  : F extends { type: "integer" } ? number
  : F extends { type: "boolean" } ? boolean
  : string[];
type Args<P extends Properties, R extends readonly (keyof P & string)[]> =
  & { [K in R[number]]: FieldValue<P[K]> }
  & { [K in Exclude<keyof P, R[number]>]?: FieldValue<P[K]> };
type ToolSchema = {
  type: "object";
  properties: Properties;
  required?: readonly string[];
  additionalProperties?: false;
};
type Context = { agent: string };
interface McpTool {
  name: string;
  description: string;
  inputSchema: ToolSchema;
  run(p: Project, args: unknown, ctx: Context): Promise<unknown>;
}
class ToolError extends Error {}
const fail = (message: string): never => {
  throw new ToolError(message);
};
function decodeArguments<
  P extends Properties,
  R extends readonly (keyof P & string)[],
>(schema: { properties: P; required?: R }, raw: unknown): Args<P, R> {
  if (!isRecord(raw)) throw new ToolError("Tool arguments must be an object");
  for (const key of Object.keys(raw)) {
    if (!Object.hasOwn(schema.properties, key)) {
      throw new ToolError(`Unknown tool argument: ${key}`);
    }
  }
  for (const key of schema.required ?? []) {
    if (!Object.hasOwn(raw, key)) {
      throw new ToolError(`Missing required argument: ${key}`);
    }
  }
  for (const [key, val] of Object.entries(raw)) {
    const field = schema.properties[key];
    let valid = false;
    switch (field.type) {
      case "string":
        valid = typeof val === "string" &&
          (!("enum" in field) || field.enum.includes(val));
        break;
      case "integer":
        valid = typeof val === "number" && Number.isSafeInteger(val) &&
          val >= field.minimum;
        break;
      case "boolean":
        valid = typeof val === "boolean";
        break;
      case "array":
        valid = Array.isArray(val) && val.every((x) => typeof x === "string");
        break;
    }
    if (!valid) throw new ToolError(`Invalid argument: ${key}`);
  }
  // The runtime schema validates exactly the required/optional keys and scalar/list types.
  return raw as Args<P, R>;
}
function defineTool<
  const P extends Properties,
  const R extends readonly (keyof P & string)[] = readonly [],
>(
  tool: {
    name: string;
    description: string;
    inputSchema: { type: "object"; properties: P; required?: R };
    run: (p: Project, a: Args<P, R>, ctx: Context) => Promise<unknown>;
  },
): McpTool {
  return {
    ...tool,
    inputSchema: { ...tool.inputSchema, additionalProperties: false },
    run: async (p, raw, ctx) =>
      tool.run(p, decodeArguments(tool.inputSchema, raw), ctx),
  };
}
const withKey = (p: Project, ticket: Ticket) => ({
  key: p.ticketKey(ticket),
  ...ticket,
});
const summary = (p: Project, t: Ticket | NextTicket) => ({
  key: "schemaVersion" in t ? p.ticketKey(t) : t.key,
  id: t.id,
  title: t.title,
  status: t.status,
  kind: t.kind,
  priority: t.priority,
  parentId: "schemaVersion" in t ? t.parentId ?? null : null,
});
const fieldsOf = (
  a: { why?: string; accept?: string[]; todo?: string[] },
): Pick<TicketPatch, "why" | "acceptance" | "todos"> => ({
  ...(a.why !== undefined ? { why: a.why } : {}),
  ...(a.accept !== undefined
    ? { acceptance: a.accept.map((text) => ({ text, met: false })) }
    : {}),
  ...(a.todo !== undefined
    ? { todos: a.todo.map((text) => ({ text, met: false })) }
    : {}),
});

function createTools(statuses: readonly string[]): McpTool[] {
  return [
    // Reading
    defineTool({
      name: "plantool_guide",
      description:
        "The full briefing on how the plan works. Topics: overview, decisions, blueprints, checklists, metadata, contracts, workflow. Without a topic, lists the topics.",
      inputSchema: {
        type: "object",
        properties: { topic: oneOf(Object.keys(GUIDE), "Topic to read") },
      },
      run: async (
        p,
        a,
      ) => (a.topic
        ? {
          topic: a.topic,
          text: guide(a.topic) ?? fail(`Unknown topic: ${a.topic}`),
        }
        : { topics: Object.keys(GUIDE) }),
    }),
    defineTool({
      name: "plantool_next",
      description:
        "Tickets that are ready to start, in the order to work on them.",
      inputSchema: {
        type: "object",
        properties: {
          limit: num("How many (default 5)"),
          parent: str("Only tickets under this ticket"),
        },
      },
      run: async (p, a) =>
        p.next({
          limit: a.limit ?? 5,
          parentId: a.parent ? await p.resolveTicket(a.parent) : undefined,
        }),
    }),
    defineTool({
      name: "plantool_ticket_show",
      description:
        "One ticket with its description, why, acceptance criteria and to-dos.",
      inputSchema: {
        type: "object",
        properties: { ticket: str("Key such as PLAN-12 or an id") },
        required: ["ticket"],
      },
      run: async (p, a) => withKey(p, await p.tickets.get(a.ticket)),
    }),
    defineTool({
      name: "plantool_ticket_list",
      description:
        "Tickets, optionally filtered by status or parent. Returns summaries.",
      inputSchema: {
        type: "object",
        properties: {
          status: oneOf(statuses, "Only this status"),
          parent: str("Only children of this ticket"),
          limit: num("How many (default 100)"),
        },
      },
      run: async (p, a) =>
        (await p.tickets.list({
          status: a.status,
          parentId: a.parent ? await p.resolveTicket(a.parent) : undefined,
          limit: a.limit ?? 100,
        })).map((t) => summary(p, t)),
    }),
    defineTool({
      name: "plantool_context",
      description:
        "What an agent needs to work on a ticket: the ticket, its ancestors, relations, comments and documents, within a budget.",
      inputSchema: {
        type: "object",
        properties: {
          ticket: str("Key or id"),
          budget: num("Character budget (default 24000)"),
        },
        required: ["ticket"],
      },
      run: async (p, a) => p.context(a.ticket, { budget: a.budget ?? 24000 }),
    }),
    defineTool({
      name: "plantool_search",
      description:
        "Find tickets, comments, goals, plans and decisions by words, and by meaning when the semantic index exists. Use it before you create a ticket.",
      inputSchema: {
        type: "object",
        properties: {
          query: str("What to look for"),
          types: strs("ticket, comment, goal, plan, decision"),
          limit: num("How many (default 10)"),
        },
        required: ["query"],
      },
      run: async (p, a) => {
        const result = await p.semantic.hybrid(a.query, { types: a.types });
        const keys = new Map(
          (await p.tickets.list({ limit: Infinity })).map(
            (t) => [t.id, p.ticketKey(t)],
          ),
        );
        const hits = result.hits.slice(0, a.limit ?? 10).map((h) => ({
          ...h,
          key: h.type === "ticket" ? keys.get(h.id) ?? null : undefined,
        }));
        return {
          mode: result.mode,
          fallbackReason: result.fallbackReason ?? null,
          hits,
        };
      },
    }),
    defineTool({
      name: "plantool_similar",
      description:
        "Tickets close in meaning to a ticket, or to a new idea given as text (before the ticket exists). Needs the semantic index.",
      inputSchema: {
        type: "object",
        properties: {
          ticket: str("Ticket to compare with"),
          text: str("A new idea, instead of a ticket"),
          limit: num("How many (default 5)"),
        },
      },
      run: async (p, a) => {
        if (a.text) {
          return p.semantic.similarText(a.text, { limit: a.limit ?? 5 });
        }
        if (a.ticket) {
          return p.semantic.similar(a.ticket, { limit: a.limit ?? 5 });
        }
        return fail("Give a ticket or a text");
      },
    }),
    defineTool({
      name: "plantool_deps",
      description: "Blocking relations: what waits for what.",
      inputSchema: {
        type: "object",
        properties: { root: str("Only around this ticket") },
      },
      run: async (p, a) =>
        p.deps({ root: a.root ? await p.resolveTicket(a.root) : undefined }),
    }),
    defineTool({
      name: "plantool_decisions",
      description:
        "Decisions, with their options and whether a person has to make them.",
      inputSchema: {
        type: "object",
        properties: { all: bool("Include decided ones") },
      },
      run: async (p, a) => p.decisions.list({ all: !!a.all }),
    }),
    defineTool({
      name: "plantool_comments",
      description: "Comments on a ticket.",
      inputSchema: {
        type: "object",
        properties: { ticket: str("Key or id") },
        required: ["ticket"],
      },
      run: async (p, a) => p.comments.list((await p.tickets.get(a.ticket)).id),
    }),
    defineTool({
      name: "plantool_validate",
      description: "Checks the plan files and reports problems.",
      inputSchema: { type: "object", properties: {} },
      run: async (p) => p.validate(),
    }),

    // Work loop and bounded writes. The agent name comes from the server, never from the caller.
    defineTool({
      name: "plantool_claim",
      description:
        "Claim a ticket before you start it. The claim is a lease that expires.",
      inputSchema: {
        type: "object",
        properties: {
          ticket: str("Key or id"),
          lease_minutes: num("Lease length (default 60)"),
        },
        required: ["ticket"],
      },
      run: async (p, a, ctx) =>
        p.claim(a.ticket, { agent: ctx.agent, leaseMinutes: a.lease_minutes }),
    }),
    defineTool({
      name: "plantool_done",
      description:
        "Finish a ticket you claimed. Say what changed and how you checked it.",
      inputSchema: {
        type: "object",
        properties: {
          ticket: str("Key or id"),
          note: str("What changed"),
          verified: str("How it was checked"),
          changed_files: strs("Files that changed"),
        },
        required: ["ticket"],
      },
      run: async (p, a, ctx) => {
        const outcome = (a.note || a.verified || a.changed_files?.length)
          ? {
            ...(a.note ? { summary: a.note } : {}),
            ...(a.verified ? { verifiedBy: a.verified } : {}),
            ...(a.changed_files?.length
              ? { changedFiles: a.changed_files }
              : {}),
          }
          : undefined;
        const r = await p.finish(a.ticket, {
          note: a.note,
          agent: ctx.agent,
          outcome,
        });
        return {
          ticket: withKey(p, r.ticket),
          unblocked: r.unblocked.map((t) => summary(p, t)),
        };
      },
    }),
    defineTool({
      name: "plantool_ticket_create",
      description:
        "Create a task, feature or bug. Fill why, acceptance and to-dos when you know them.",
      inputSchema: {
        type: "object",
        properties: {
          title: str("Short title"),
          kind: oneOf(KINDS, "Default task"),
          description: str("Context first, then what has to happen"),
          why: str("Why this is needed"),
          parent: str("Parent ticket"),
          priority: oneOf(
            ["low", "normal", "high", "urgent"],
            "Default normal",
          ),
          labels: strs("Labels"),
          accept: strs("Acceptance criteria"),
          todo: strs("To-dos, in order"),
        },
        required: ["title"],
      },
      run: async (p, a, ctx) => {
        const t = await p.tickets.create({
          title: a.title,
          kind: a.kind ?? "task",
          description: a.description,
          priority: a.priority,
          labels: a.labels ?? [],
          parentId: a.parent ? await p.resolveTicket(a.parent) : null,
          createdBy: ctx.agent,
          ...fieldsOf(a),
        });
        return withKey(p, t);
      },
    }),
    defineTool({
      name: "plantool_ticket_update",
      description:
        "Change the title, description, why, priority, labels, acceptance or to-dos of a ticket. Acceptance and to-dos given here replace the old lists.",
      inputSchema: {
        type: "object",
        properties: {
          ticket: str("Key or id"),
          title: str("Title"),
          description: str("Description"),
          why: str("Why"),
          priority: oneOf(["low", "normal", "high", "urgent"], "Priority"),
          labels: strs("Labels"),
          accept: strs("Acceptance criteria (replaces)"),
          todo: strs("To-dos (replaces)"),
        },
        required: ["ticket"],
      },
      run: async (p, a) => {
        const patch: TicketPatch = {
          ...(a.title !== undefined ? { title: a.title } : {}),
          ...(a.description !== undefined
            ? { description: a.description }
            : {}),
          ...(a.priority !== undefined ? { priority: a.priority } : {}),
          ...(a.labels !== undefined ? { labels: a.labels } : {}),
          ...fieldsOf(a),
        };
        if (!Object.keys(patch).length) fail("Nothing to change");
        return withKey(p, await p.tickets.update(a.ticket, patch));
      },
    }),
    defineTool({
      name: "plantool_todo",
      description:
        "Tick, untick or rename one to-do of a ticket. Numbers start at 1.",
      inputSchema: {
        type: "object",
        properties: {
          ticket: str("Key or id"),
          n: num("Number of the to-do"),
          met: bool("Done (default true)"),
          text: str("New text; renames instead of ticking"),
        },
        required: ["ticket", "n"],
      },
      run: async (p, a) => {
        const { ticket: t, revision } = await p.tickets.getVersioned(a.ticket);
        const list = [...(t.todos ?? [])];
        if (!Number.isInteger(a.n) || a.n < 1 || a.n > list.length) {
          fail(`to-do ${a.n} does not exist; the ticket has ${list.length}`);
        }
        if (a.text !== undefined) {
          const text = String(a.text).trim();
          if (!text) fail("A to-do needs text");
          list[a.n - 1] = { ...list[a.n - 1], text };
        } else list[a.n - 1] = { ...list[a.n - 1], met: a.met ?? true };
        await p.tickets.update(t.id, { todos: list }, {
          expectedRevision: revision,
        });
        return list.map((x, i) => ({ n: i + 1, met: !!x.met, text: x.text }));
      },
    }),
    defineTool({
      name: "plantool_comment_add",
      description: "Leave a note on a ticket for the person or the next agent.",
      inputSchema: {
        type: "object",
        properties: { ticket: str("Key or id"), body: str("The note") },
        required: ["ticket", "body"],
      },
      run: async (p, a, ctx) =>
        p.comments.add(a.ticket, { body: a.body, author: ctx.agent }),
    }),
    defineTool({
      name: "plantool_relation_add",
      description:
        "Link two tickets. blocks means the first must finish before the second can start.",
      inputSchema: {
        type: "object",
        properties: {
          source: str("Key or id"),
          target: str("Key or id"),
          type: oneOf(RELATIONS, "Relation type"),
        },
        required: ["source", "target", "type"],
      },
      run: async (p, a) => p.relations.add(a.source, a.target, a.type),
    }),
    defineTool({
      name: "plantool_decision_ask",
      description:
        "Ask a question that needs a decision. You own it; options are the answers.",
      inputSchema: {
        type: "object",
        properties: {
          question: str("The question"),
          options: strs("Options, one per entry"),
          why: str("Why it has to be decided"),
          parent: str("Parent ticket"),
          blocks: strs("Tickets that wait for this decision"),
        },
        required: ["question"],
      },
      run: async (p, a, ctx) =>
        p.decisions.ask(a.question, {
          owner: "agent",
          options: a.options ?? [],
          why: a.why,
          createdBy: ctx.agent,
          parentId: a.parent ? await p.resolveTicket(a.parent) : undefined,
          blocks: a.blocks ?? [],
        }),
    }),
    defineTool({
      name: "plantool_decision_recommend",
      description:
        "Record your advice on an option of a decision. Advice only; it does not decide.",
      inputSchema: {
        type: "object",
        properties: {
          decision: str("Decision key or id"),
          option: str("Option key or id"),
          why: str("Why"),
        },
        required: ["decision", "option", "why"],
      },
      run: async (p, a, ctx) =>
        p.decisions.recommend(a.decision, a.option, {
          why: a.why,
          by: ctx.agent,
        }),
    }),
    defineTool({
      name: "plantool_decision_decide",
      description:
        "Choose an option of a decision. Works only for decisions the agent owns; a person decides the others.",
      inputSchema: {
        type: "object",
        properties: {
          decision: str("Decision key or id"),
          option: str("Option key or id"),
          why: str("Why this option"),
        },
        required: ["decision", "option", "why"],
      },
      run: async (p, a, ctx) =>
        p.decisions.decide(a.decision, a.option, { why: a.why, by: ctx.agent }),
    }),
  ];
}
type RpcId = string | number | null;
export interface RpcSuccess {
  jsonrpc: "2.0";
  id: RpcId;
  result: unknown;
}
export interface RpcFault {
  jsonrpc: "2.0";
  id: RpcId;
  error: { code: number; message: string };
}
export type RpcResponse = RpcSuccess | RpcFault;
const fault = (id: RpcId, code: number, message: string): RpcFault => ({
  jsonrpc: "2.0",
  id,
  error: { code, message },
});
function resultOf(value: unknown) {
  return {
    content: [{
      type: "text",
      text: typeof value === "string"
        ? value
        : JSON.stringify(value, null, 2) ?? "null",
    }],
  };
}
function errorOf(e: unknown) {
  const text = e instanceof PlanError
    ? `${e.code}: ${e.message}`
    : e instanceof ToolError
    ? e.message
    : `INTERNAL: ${e instanceof Error ? e.message : String(e)}`;
  return { isError: true, content: [{ type: "text", text }] };
}
export function createMcpHandler(
  p: Project,
  { agent }: { agent?: string } = {},
): (message: unknown) => Promise<RpcResponse | null> {
  if (typeof agent !== "string" || !agent.trim()) {
    throw new Error(
      "An agent name is required (--agent NAME or PLANTOOL_AGENT)",
    );
  }
  const ctx = { agent: agent.trim() },
    tools = createTools(p.config.statuses),
    byName = new Map(tools.map((t) => [t.name, t]));
  return async function handle(msg) {
    if (!isRecord(msg) || msg.jsonrpc !== "2.0") {
      return fault(null, -32600, "Invalid Request");
    }
    const id = msg.id;
    if (
      id !== undefined && id !== null && typeof id !== "string" &&
      (typeof id !== "number" || !Number.isFinite(id))
    ) return fault(null, -32600, "Invalid Request");
    if (typeof msg.method !== "string") {
      if (
        msg.method === undefined &&
        (Object.hasOwn(msg, "result") || Object.hasOwn(msg, "error"))
      ) return null;
      return fault(id ?? null, -32600, "Invalid Request");
    }
    // Agent tools are request/response operations; notifications never mutate data.
    if (id === undefined) return null;
    const reply = (result: unknown): RpcSuccess => ({
      jsonrpc: "2.0",
      id,
      result,
    });
    switch (msg.method) {
      case "initialize":
        return reply({
          protocolVersion: MCP_PROTOCOL,
          capabilities: { tools: {} },
          serverInfo: { name: "plantool", version },
          instructions: SERVER_INSTRUCTIONS,
        });
      case "ping":
        return reply({});
      case "tools/list":
        return reply({
          tools: tools.map(({ name, description, inputSchema }) => ({
            name,
            description,
            inputSchema,
          })),
        });
      case "tools/call": {
        if (!isRecord(msg.params) || typeof msg.params.name !== "string") {
          return fault(id, -32602, "Invalid tool parameters");
        }
        const tool = byName.get(msg.params.name);
        if (!tool) return fault(id, -32602, `Unknown tool: ${msg.params.name}`);
        try {
          return reply(
            resultOf(
              await tool.run(
                p,
                msg.params.arguments === undefined ? {} : msg.params.arguments,
                ctx,
              ),
            ),
          );
        } catch (e) {
          return reply(errorOf(e));
        }
      }
      default:
        return fault(id, -32601, `Method not found: ${msg.method}`);
    }
  };
}
interface McpServeOptions {
  cwd?: string;
  agent?: string;
  input?: NodeJS.ReadableStream;
  output?: NodeJS.WritableStream;
}
/** Newline-delimited JSON-RPC, sequential writes; never emit non-protocol stdout. */
export async function serveMcp(
  {
    cwd = process.cwd(),
    agent,
    input = process.stdin,
    output = process.stdout,
  }: McpServeOptions = {},
): Promise<void> {
  const p = await openProject({ cwd }), handle = createMcpHandler(p, { agent });
  let queue = Promise.resolve();
  const rl = createInterface({ input, crlfDelay: Infinity });
  rl.on("line", (line) => {
    if (!line.trim()) return;
    queue = queue.then(async () => {
      let msg: unknown;
      try {
        msg = JSON.parse(line);
      } catch {
        output.write(JSON.stringify(fault(null, -32700, "Parse error")) + "\n");
        return;
      }
      const response = await handle(msg);
      if (response) output.write(JSON.stringify(response) + "\n");
    });
  });
  await new Promise<void>((resolve) => rl.on("close", () => resolve()));
  await queue;
}
