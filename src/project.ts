// One typed project lifecycle shared by CLI, MCP, HTTP and the Pages builder.
import {
  keysApi,
  loadProjectState,
  type OpenProjectOptions,
  type ProjectState,
  ticketRef,
  writeConfig,
} from "./project-config.ts";
import type { Project } from "./project-api-types.ts";
import type { Ticket, TreeOptions } from "./planning-types.ts";
import { ticketKey } from "./storage-primitives.ts";
import { ticketApi } from "./ticket-api.ts";
import { documentApi } from "./document-api.ts";
import { commentApi, relationApi } from "./comment-relation-api.ts";
import { decisionApi } from "./decision-api.ts";
import { attachDesignApi } from "./design-api.ts";
import { attachChecklistApi } from "./checklists.ts";
import { attachBlueprintApi } from "./blueprints.ts";
import { fieldsFor } from "./fields.ts";
import { semanticApi } from "./semantic-bridge.ts";
import {
  backfillCompletion,
  buildTree,
  contextFor,
  roadmapStructure,
  searchPage,
  searchProject,
  timeline,
  validateProject,
  validateTicketInput,
} from "./project-projections.ts";
import {
  claimTicket,
  dependencies,
  finishTicket,
  nextTickets,
  readinessOf,
  relationGraph,
  releaseTicket,
  withLock,
  workGraph,
} from "./workflow.ts";

export type { Project } from "./project-api-types.ts";
export async function openProject(
  options: OpenProjectOptions = {},
): Promise<Project & ProjectState> {
  const state = await loadProjectState(options);
  // All API factories are synchronous and only register callbacks. Callbacks
  // which require the complete project close over this reference; none run
  // until the assembled object is returned. The state object is never copied.
  let p: Project & ProjectState;
  const lock = <T>(id: string, fn: () => Promise<T>) => withLock(state, id, fn);
  const identity = Object.assign(state, {
    ticketKey: (t?: Ticket | null) => ticketKey(state, t),
    resolveTicket: (ref: string) => ticketRef(state, ref),
    keys: keysApi(state, withLock),
  });
  const tickets = ticketApi(state, {
    validate: validateTicketInput,
    lock,
    template: (kind) => p.blueprints.template(kind),
    graph: () => workGraph(p),
    readiness: readinessOf,
    rollup: async (id) => (await buildTree(p, id))[0].rollup,
    settle: (ticket) => p.decisions.settle(ticket),
  });
  const base = Object.assign(identity, {
    tickets,
    documents: documentApi(state, lock),
    comments: commentApi(state, (id) => tickets.get(id)),
    relations: relationApi(state, lock),
    saveConfig: (config: unknown) => writeConfig(state, config),
  });
  const design = attachDesignApi(base);
  const decision = Object.assign(design, {
    decisions: decisionApi(design, lock),
  });
  const checklist = attachChecklistApi(decision);
  const blueprint = attachBlueprintApi(checklist);
  const deps: Project["deps"] = (options) => dependencies(p, options);
  const views: Pick<
    Project,
    | "validate"
    | "search"
    | "searchPage"
    | "context"
    | "tree"
    | "timeline"
    | "deps"
    | "relationGraph"
    | "roadmap"
    | "fields"
  > = {
    validate: () => validateProject(p),
    search: (query, options) => searchProject(p, query, options),
    searchPage: (query, options) => searchPage(p, query, options),
    context: (id, options) => contextFor(p, id, options),
    tree: (id, options) => {
      const delegated = options && (options.fields === "plan" ||
        options.status !== undefined || options.hide !== undefined ||
        options.kind !== undefined || options.query !== undefined ||
        options.ready !== undefined || options.blocked !== undefined ||
        options.snapshot !== undefined);
      if (!delegated) {
        // The delegate check guarantees that "plan" is unreachable here.
        const treeOptions: TreeOptions | undefined = options && {
          ...options,
          fields: options.fields === "plan" ? undefined : options.fields,
        };
        return buildTree(p, id, treeOptions);
      }
      return roadmapStructure(p, id, options).then((page) =>
        options.withTotal ? page : page.items
      );
    },
    timeline: (options) => timeline(p, options),
    deps,
    relationGraph: (options) => relationGraph(p, options),
    roadmap: {
      deps,
      backfillCompletion: (options) => backfillCompletion(p, options),
      structure: (id, options) => roadmapStructure(p, id, options),
    },
    fields: (kind) =>
      fieldsFor(kind ?? "task", { fields: state.config.fields }),
  };
  const read = Object.assign(blueprint, views);
  const workflow: Pick<Project, "next" | "claim" | "release" | "finish"> = {
    next: (options) => nextTickets(p, options),
    claim: (id, options) => claimTicket(p, id, options),
    release: (id, options) => releaseTicket(p, id, options),
    finish: (id, options) => finishTicket(p, id, options),
  };
  p = Object.assign(read, { semantic: semanticApi(read) }, workflow);
  return p;
}
