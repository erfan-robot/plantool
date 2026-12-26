import type { DocumentDraft } from "./browser-document-editor.ts";
import type { BrowserSearchState } from "./browser-search.ts";
import type { SemanticStatus } from "./semantic-api-types.ts";
import type { TreeIndex } from "./browser-ticket-tree.ts";
import type { VersionParts } from "./server-context.ts";
// Functions in this module execute in the browser, not in the server. They
// are deliberately self-contained, so Deno can serialize its checked and
// transpiled function bodies without a second compiler or an npm bundle.
import type { AppRoute, AppView } from "./ui.ts";
import type {
  DependencyResult,
  RoadmapStructureRow,
  TimelineItem,
  TreeRow,
} from "./planning-types.ts";
import type {
  BrowserDocument,
  BrowserDocumentMeta,
} from "./browser-documents.ts";

export interface BrowserBoot {
  csrf: string;
  defaultProjectId: string | null;
  statuses: string[];
  projectName: string;
  folder: string;
}
export interface BrowserProject {
  id: string;
  name: string;
  key: string;
  root: string;
  available: boolean;
  statuses?: string[];
  tickets?: number;
  open?: number;
  inProgress?: number;
  updatedAt?: string | null;
}
export type RoadmapMode = "structure" | "timeline" | "deps" | "graph";
export interface ListState {
  filter: string;
  status: string;
  priority: string;
  kind: string;
  label: string;
  scope?: string | null;
  scroll: number;
}
export interface BrowserNavigationState {
  projects: BrowserProject[];
  projectId: string | null;
  view: AppView;
  roadmapMode: RoadmapMode;
  roadmapDeps: {
    data: DependencyResult | null;
    root: string;
    includeFinished: boolean;
    snapshot: string | null;
  };
  roadmapGraph: { root: string };
  activeId: string | null;
  detailRequest: number;
}
export interface BrowserInitialState extends BrowserNavigationState {
  items: TreeRow[];
  total: number;
  offset: number;
  roadmapRequest: number;
  roadmapStructure: {
    items: RoadmapStructureRow[];
    offset: number;
    total: number;
    snapshot: string | null;
  };
  roadmapTimeline: {
    items: TimelineItem[];
    since?: string | null;
    offset: number;
    total: number;
    snapshot: string | null;
  };
  roadmapCollapsed: Set<string>;
  roadmapFocusId: string | null;
  expanded: Set<string>;
  branchLimit: Map<string, number>;
  filterLimit: number;
  loadingMore: boolean;
  treeLoaded: boolean;
  treeGeneration: number;
  index: TreeIndex | null;
  treeError: string | null;
  scopeId?: string | null;
  recentId?: string | null;
  treeFocusId?: string | null;
  matchCount?: number;
  indexSize: number;
  documents: BrowserDocumentMeta[];
  documentsLoaded: boolean;
  documentRequest: number;
  docDraft: DocumentDraft | null;
  currentDocumentId: string | null;
  documentCache: Map<string, BrowserDocument>;
  searchRequest: number;
  designRequest: number;
  project: BrowserProject | null;
  defaultProjectId: string | null;
  flagTimer: number;
  search: BrowserSearchState | null;
  semantic: SemanticStatus | null;
  refreshing: boolean;
  refreshTimer: number;
  projectGeneration: number;
  version: string | null;
  versionParts: VersionParts | null;
  createParentId: string | null;
}
export function createBrowserState(): BrowserInitialState {
  return {
    items: [],
    total: 0,
    offset: 0,
    activeId: null,
    view: "overview",
    roadmapMode: "structure",
    roadmapRequest: 0,
    roadmapStructure: { items: [], offset: 0, total: 0, snapshot: null },
    roadmapTimeline: { items: [], offset: 0, total: 0, snapshot: null },
    roadmapDeps: {
      data: null,
      root: "",
      includeFinished: false,
      snapshot: null,
    },
    roadmapGraph: { root: "" },
    roadmapCollapsed: new Set(),
    roadmapFocusId: null,
    detailRequest: 0,
    expanded: new Set(),
    branchLimit: new Map(),
    filterLimit: 200,
    loadingMore: false,
    treeLoaded: false,
    treeGeneration: 0,
    index: null,
    treeError: null,
    indexSize: -1,
    documents: [],
    documentsLoaded: false,
    documentRequest: 0,
    docDraft: null,
    currentDocumentId: null,
    documentCache: new Map(),
    searchRequest: 0,
    designRequest: 0,
    projects: [],
    projectId: null,
    project: null,
    defaultProjectId: null,
    flagTimer: 0,
    search: null,
    semantic: null,
    refreshing: false,
    refreshTimer: 0,
    projectGeneration: 0,
    version: null,
    versionParts: null,
    createParentId: null,
  };
}
export function createBrowserApi(
  boot: Pick<BrowserBoot, "csrf">,
  scope: () => string | null,
  fetcher: typeof fetch = fetch,
) {
  return async function api(
    url: string,
    options: RequestInit = {},
  ): Promise<unknown> {
    // Only relative, same-origin API endpoints may receive this CSRF token.
    if (!url.startsWith("/api/") || url.includes("\\")) {
      throw new Error("Expected a local API path");
    }
    const id = scope();
    if (id && !/^\/api\/projects(?:[/?]|$)/.test(url)) {
      if (!/^[a-f0-9]{12}$/.test(id)) throw new Error("Invalid project ID");
      url = "/api/projects/" + id + url.slice(4);
    }
    const headers = new Headers(options.headers);
    if (!headers.has("content-type")) {
      headers.set("content-type", "application/json");
    }
    headers.set("x-plantool-csrf", boot.csrf);
    const response = await fetcher(url, { ...options, headers });
    const result: unknown = await response.json();
    if (!response.ok) {
      const error =
        typeof result === "object" && result !== null && "error" in result &&
          typeof result.error === "string"
          ? result.error
          : "The request failed.";
      const code =
        typeof result === "object" && result !== null && "code" in result &&
          typeof result.code === "string"
          ? result.code
          : undefined;
      throw Object.assign(new Error(error), { code });
    }
    return result;
  };
}

export interface NavigationPorts {
  parseAppRoute(pathname: string): AppRoute | null;
  loadProjects(): Promise<unknown>;
  showProjects(options: { replace: boolean }): Promise<unknown>;
  findProject(ref: string): BrowserProject | null;
  selectProject(id: string): Promise<unknown>;
  setRoadmapControls(root: string, finished: boolean, graphRoot: string): void;
  openDocumentView(id: string): Promise<unknown>;
  openTicket(
    id: string,
    options: {
      commentId: string | null;
      restore: ListState | null;
      roadmap: boolean;
    },
  ): Promise<unknown>;
  setMobileDetail(value: boolean): void;
  setView(view: AppView): void;
  restoreListState(value: ListState): void;
  renderTree(): void;
}
export async function navigateFromLocation(
  state: BrowserNavigationState,
  href: string,
  ports: NavigationPorts,
  restore: ListState | null = null,
): Promise<void> {
  const url = new URL(href), route = ports.parseAppRoute(url.pathname);
  if (!state.projects.length) await ports.loadProjects().catch(() => {});
  if (!route || route.type === "projects") {
    await ports.showProjects({ replace: !route });
    return;
  }
  const pr = ports.findProject(route.projectId);
  if (!pr || !pr.available) {
    await ports.showProjects({ replace: true });
    return;
  }
  await ports.selectProject(pr.id);
  const mode = url.searchParams.get("mode");
  state.roadmapMode = mode === "timeline" || mode === "deps" || mode === "graph"
    ? mode
    : "structure";
  const root = url.searchParams.get("root") || "",
    finished = url.searchParams.get("includeFinished") === "true";
  if (
    root !== state.roadmapDeps.root ||
    finished !== state.roadmapDeps.includeFinished
  ) {
    state.roadmapDeps.data = null;
    state.roadmapDeps.snapshot = null;
  }
  state.roadmapDeps.root = root;
  state.roadmapDeps.includeFinished = finished;
  state.roadmapGraph.root = state.roadmapMode === "graph" ? root : "";
  ports.setRoadmapControls(root, finished, state.roadmapGraph.root);
  let commentId: string | null = null;
  if (url.hash.startsWith("#comment=")) {
    try {
      commentId = decodeURIComponent(url.hash.slice(9));
    } catch { /* Ignore malformed fragment, still open the ticket. */ }
  }
  if (route.documentId) {
    await ports.openDocumentView(route.documentId);
    return;
  }
  if (route.ticketId) {
    await ports.openTicket(route.ticketId, {
      commentId,
      restore,
      roadmap: url.searchParams.get("view") === "roadmap",
    });
    return;
  }
  state.activeId = null;
  state.detailRequest++;
  ports.setMobileDetail(false);
  ports.setView(route.view);
  if (route.view === "tickets" && restore) ports.restoreListState(restore);
  else ports.renderTree();
}
export interface TicketHistoryOptions {
  view?: AppView;
  roadmap?: boolean;
  listRoute?: boolean;
  listState?: ListState;
}
export type AppPath = (
  projectId: string | null,
  view?: string,
  resourceId?: string | null,
) => string;
export function updateBrowserHistory(
  state: BrowserNavigationState,
  id: string | null,
  commentId: string | null,
  mode: "push" | "replace",
  extra: TicketHistoryOptions,
  appPath: AppPath,
  listState: () => ListState,
  history: {
    pushState(data: unknown, title: string, url: string): void;
    replaceState(data: unknown, title: string, url: string): void;
  },
): void {
  const view = extra.view || state.view, params = new URLSearchParams();
  if (
    id && (extra.roadmap || state.view === "roadmap") ||
    !id && view === "roadmap"
  ) {
    if (id) params.set("view", "roadmap");
    params.set("mode", state.roadmapMode);
    if (state.roadmapMode === "deps") {
      if (state.roadmapDeps.root) params.set("root", state.roadmapDeps.root);
      if (state.roadmapDeps.includeFinished) {
        params.set("includeFinished", "true");
      }
    }
    if (state.roadmapMode === "graph" && state.roadmapGraph.root) {
      params.set("root", state.roadmapGraph.root);
    }
  }
  const path =
    (id
      ? appPath(state.projectId, extra.listRoute ? "list-ticket" : "ticket", id)
      : appPath(state.projectId, view)) +
    (params.toString() ? "?" + params.toString() : "") +
    (commentId ? "#comment=" + encodeURIComponent(commentId) : "");
  const entry = {
    view: id ? "tickets" : view,
    ticketId: id || null,
    listState: extra.listState || listState(),
  };
  if (mode === "push") history.pushState(entry, "", path);
  else history.replaceState(entry, "", path);
}
export function browserFoundationScript(): string {
  return [
    createBrowserState,
    createBrowserApi,
    navigateFromLocation,
    updateBrowserHistory,
  ].map((fn) => fn.toString()).join("\n");
}
