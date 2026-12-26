/// <reference lib="dom" />
import type { AppView } from "./ui.ts";
import type { BrowserBoot, BrowserInitialState } from "./browser-foundation.ts";
import type { avatarColor } from "./browser-projects.ts";

interface WorkspaceState extends BrowserInitialState {
  recentId?: string | null;
  scopeId?: string | null;
  semantic?: unknown;
}
interface WorkspacePorts {
  avatarColor: typeof avatarColor;
  history: Pick<History, "pushState" | "replaceState">;
  confirmLeaveDraft(): boolean;
  loadProjects(): Promise<unknown>;
  renderProjects(): void;
  loadSemanticStatus(): Promise<unknown>;
  loadTree(): Promise<unknown>;
  pollVersion(): Promise<unknown>;
  renderRoadmapMode(): void;
  loadRoadmap(): unknown;
  loadDecisions(): unknown;
  loadBlueprints(): unknown;
  loadDocuments(): unknown;
  loadDesign(): unknown;
  renderBoard(): unknown;
  renderSummary(): unknown;
}
export function statusLabel(value: unknown): string {
  const labels: Record<string, string> = {
    todo: "To Do",
    in_planning: "In planning",
    in_progress: "In progress",
    done: "Done",
    cancelled: "Cancelled",
    blocked: "Blocked",
  };
  const key = typeof value === "string" ? value : "";
  return Object.hasOwn(labels, key) ? labels[key] : key || "Unknown";
}
export function priorityLabel(value: unknown): string {
  const labels: Record<string, string> = {
    low: "Low",
    normal: "Normal",
    high: "High",
    urgent: "Urgent",
  };
  const key = typeof value === "string" ? value : "";
  return Object.hasOwn(labels, key) ? labels[key] : key || "Normal";
}
export function createWorkspace(
  state: WorkspaceState,
  boot: BrowserBoot,
  doc: Document,
  p: WorkspacePorts,
) {
  let selection = 0;
  function get(id: string): HTMLElement {
    const e = doc.getElementById(id);
    if (!e) throw new Error("Missing UI element: " + id);
    return e;
  }
  function field(id: string): HTMLInputElement | HTMLSelectElement {
    const e = get(id);
    if (e instanceof HTMLInputElement || e instanceof HTMLSelectElement) {
      return e;
    }
    throw new Error("Expected form control: " + id);
  }
  function input(id: string): HTMLInputElement {
    const e = get(id);
    if (e instanceof HTMLInputElement) return e;
    throw new Error("Expected input: " + id);
  }
  function invalidateRequests(): void {
    state.projectGeneration++;
    state.refreshing = false;
    state.treeGeneration++;
    state.detailRequest++;
    state.roadmapRequest++;
    state.documentRequest++;
    state.searchRequest++;
    state.designRequest++;
  }
  function resetProjectState(): void {
    state.items = [];
    state.total = 0;
    state.offset = 0;
    state.activeId = null;
    state.recentId = null;
    state.treeFocusId = null;
    state.matchCount = 0;
    state.index = null;
    state.indexSize = -1;
    state.expanded = new Set();
    state.branchLimit = new Map();
    state.filterLimit = 200;
    state.loadingMore = false;
    state.treeLoaded = false;
    state.treeError = null;
    state.documents = [];
    state.documentsLoaded = false;
    state.documentCache = new Map();
    state.currentDocumentId = null;
    state.docDraft = null;
    state.search = null;
    state.scopeId = null;
    state.version = null;
    state.versionParts = null;
    invalidateRequests();
    state.roadmapStructure = { items: [], offset: 0, total: 0, snapshot: null };
    state.roadmapTimeline = { items: [], offset: 0, total: 0, snapshot: null };
    state.roadmapDeps = {
      data: null,
      root: "",
      includeFinished: false,
      snapshot: null,
    };
    state.roadmapGraph = { root: "" };
    state.roadmapMode = "structure";
    state.roadmapCollapsed.clear();
    state.roadmapFocusId = null;
    input("roadmap-blocked").checked = false;
    field("roadmap-range").value = "90";
    field("roadmap-deps-root").value = "";
    field("roadmap-graph-root").value = "";
    input("roadmap-deps-finished").checked = false;
    for (
      const id of [
        "roadmap-search",
        "roadmap-status",
        "roadmap-kind",
        "roadmap-timeline-kind",
        "tree-filter",
        "status-filter",
        "priority-filter",
        "kind-filter",
        "label-filter",
        "board-search",
        "board-kind",
        "board-parent",
      ]
    ) {
      const e = doc.getElementById(id);
      if (e instanceof HTMLInputElement || e instanceof HTMLSelectElement) {
        e.value = "";
      }
    }
    get("tree").innerHTML = "";
    get("doc-list").innerHTML = "";
    get("doc-reader").innerHTML =
      '<p class="lead">Select a document from the list.</p>';
    get("ticket-content").innerHTML =
      '<div class="welcome-card"><h2>Select a ticket</h2><p>Select a ticket in the list to see its details.</p></div>';
    get("search-results").hidden = true;
    input("global-search").value = "";
  }
  function applyProjectChrome(): void {
    const pr = state.project;
    if (!pr) return;
    get("project-name").textContent = pr.name;
    get("project-sub").textContent = pr.key + " · software project";
    const av = get("project-avatar");
    av.textContent = pr.key.slice(0, 2);
    av.style.background = p.avatarColor(pr.key);
    get("overview-title").textContent = pr.name;
    const context = get("project-context");
    context.textContent = "Folder: " +
      pr.root.split(/[\\/]/).filter(Boolean).pop();
    context.title = pr.root +
      " – canonical data lives in .plan/ inside this folder (tracked by Git).";
    get("top-project").hidden = false;
    get("top-project").textContent = "/ " + pr.name;
    doc.title = pr.name + " · plantool";
  }
  async function selectProject(id: string): Promise<void> {
    if (state.projectId === id && state.treeLoaded) return;
    const pr = state.projects.find((x) => x.id === id);
    if (!pr || !pr.available) throw new Error("Unknown project");
    const currentSelection = ++selection;
    resetProjectState();
    state.projectId = id;
    state.project = pr;
    boot.statuses = pr.statuses || ["todo", "in_progress", "done", "cancelled"];
    boot.projectName = pr.name;
    doc.body.dataset.mode = "project";
    get("projects-page").hidden = true;
    get("workspace").hidden = false;
    get("create-root").hidden = false;
    input("global-search").disabled = false;
    applyProjectChrome();
    state.semantic = null;
    void p.loadSemanticStatus();
    await p.loadTree();
    // loadTree advances its own generation. Never start a poll for a project
    // that has been left while its tree was loading.
    if (state.projectId === id && selection === currentSelection) {
      void p.pollVersion();
    }
  }
  async function showProjects(
    { push = false, replace = false } = {},
  ): Promise<void> {
    if (!p.confirmLeaveDraft()) return;
    selection++;
    invalidateRequests();
    state.projectId = null;
    state.project = null;
    doc.body.dataset.mode = "projects";
    get("workspace").hidden = true;
    get("projects-page").hidden = false;
    get("top-project").hidden = true;
    get("create-root").hidden = true;
    input("global-search").disabled = true;
    doc.title = "Projects · plantool";
    if (push) p.history.pushState({ view: "projects" }, "", "/");
    else if (replace) p.history.replaceState({ view: "projects" }, "", "/");
    await p.loadProjects().catch(() => {});
    if (state.projectId === null) p.renderProjects();
  }
  function setView(raw: unknown): void {
    let view: AppView;
    switch (raw) {
      case "tickets":
      case "list":
      case "tree":
        view = "tickets";
        break;
      case "documents":
      case "decisions":
      case "blueprints":
      case "design":
      case "board":
      case "roadmap":
        view = raw;
        break;
      default:
        view = "overview";
    }
    if (state.view !== view) state.roadmapRequest++;
    state.view = view;
    const shell = get("app-shell");
    shell.dataset.view = view;
    if (view !== "tickets") shell.dataset.mobileDetail = "false";
    get("overview-page").hidden = view !== "overview";
    get("ticket-page").hidden = view !== "tickets";
    get("roadmap-page").hidden = view !== "roadmap";
    if (view === "roadmap") {
      p.renderRoadmapMode();
      p.loadRoadmap();
    }
    get("documents-page").hidden = view !== "documents";
    get("decisions-page").hidden = view !== "decisions";
    if (view === "decisions") p.loadDecisions();
    get("blueprints-page").hidden = view !== "blueprints";
    if (view === "blueprints") p.loadBlueprints();
    get("design-page").hidden = view !== "design";
    get("board-page").hidden = view !== "board";
    doc.querySelectorAll<HTMLElement>("[data-view]").forEach((button) => {
      if (button.matches("button")) {
        if (button.dataset.view === view) {
          button.setAttribute("aria-current", "page");
        } else button.removeAttribute("aria-current");
      }
    });
    if (view === "documents") p.loadDocuments();
    if (view === "design") p.loadDesign();
    if (view === "board") p.renderBoard();
    if (view === "overview") p.renderSummary();
  }
  return { selectProject, showProjects, setView };
}
export function browserWorkspaceScript(): string {
  return [statusLabel, priorityLabel, createWorkspace].map((fn) =>
    fn.toString()
  ).join("\n");
}
