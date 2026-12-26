/// <reference lib="dom" />
import type { BrowserInitialState, RoadmapMode } from "./browser-foundation.ts";
import type {
  DependencyResult,
  RelationGraphResult,
  RoadmapPage,
  RoadmapStructureRow,
  TimelineItem,
} from "./planning-types.ts";

/** Validate the actual wire records before they enter the browser cache. */
export function roadmapDecoders() {
  const obj = (x: unknown): x is Record<string, unknown> =>
    typeof x === "object" && x !== null && !Array.isArray(x);
  const str = (x: unknown): x is string => typeof x === "string";
  const nullable = (x: unknown) => x === null || str(x);
  const num = (x: unknown): x is number =>
    typeof x === "number" && Number.isSafeInteger(x) && x >= 0;
  const bool = (x: unknown) => typeof x === "boolean";
  const list = (x: unknown, check: (v: unknown) => boolean) =>
    Array.isArray(x) && x.every(check);
  const base = (x: Record<string, unknown>) =>
    str(x.id) && nullable(x.key) && str(x.title) && str(x.status) &&
    str(x.kind);
  const kind = (k: unknown) =>
    typeof k === "string" &&
    ["task", "feature", "bug", "decision", "option"].includes(k);
  const via = (x: unknown) => x === "blocks" || x === "provider";
  const structure = (x: unknown): x is RoadmapStructureRow =>
    obj(x) && base(x) && kind(x.kind) && nullable(x.parentId) &&
    num(x.depth) && (x.number === null || num(x.number)) && str(x.priority) &&
    list(x.labels, str) &&
    (nullable(x.assignee) ||
      (obj(x.assignee) && str(x.assignee.agent) && str(x.assignee.claimedAt) &&
        str(x.assignee.expiresAt))) &&
    num(x.childCount) && str(x.rollup) && str(x.updatedAt) && bool(x.ready) &&
    list(x.readyReasons, str) &&
    list(
      x.blockedBy,
      (b) =>
        obj(b) && str(b.id) && nullable(b.key) && str(b.title) && via(b.via),
    ) &&
    (x.contextOnly === undefined || bool(x.contextOnly));
  const timeline = (x: unknown): x is TimelineItem =>
    obj(x) && base(x) && x.status === "done" && str(x.completedAt) &&
    (x.completionSource === "recorded" || x.completionSource === "updatedAt") &&
    nullable(x.parentId) && nullable(x.parentKey) &&
    nullable(x.parentTitle) && obj(x.outcome) &&
    (x.outcome.summary === undefined || str(x.outcome.summary)) &&
    (x.outcome.changedFiles === undefined || list(x.outcome.changedFiles, str));
  function page<T>(x: unknown, check: (v: unknown) => v is T): RoadmapPage<T> {
    if (
      !obj(x) || !Array.isArray(x.items) || !x.items.every(check) ||
      !num(x.total) || !num(x.offset) ||
      !num(x.limit) || !(x.nextOffset === null || num(x.nextOffset)) ||
      !str(x.snapshot)
    ) throw new Error("Invalid roadmap page");
    return {
      items: x.items,
      total: x.total,
      offset: x.offset,
      limit: x.limit,
      nextOffset: x.nextOffset,
      snapshot: x.snapshot,
    };
  }
  function deps(x: unknown): x is DependencyResult {
    return obj(x) &&
      list(
        x.nodes,
        (n) =>
          obj(n) && base(n) && kind(n.kind) && nullable(n.parentId) &&
          bool(n.contextOnly),
      ) &&
      list(
        x.edges,
        (e) =>
          obj(e) && str(e.sourceId) && str(e.targetId) && via(e.via) &&
          bool(e.inherited) &&
          (e.components === undefined || list(e.components, (c) =>
            obj(c) && str(c.id) && str(c.name) &&
            (c.stage === "mock" || c.stage === "full"))),
      ) &&
      [
        x.totalNodes,
        x.totalEdges,
        x.limit,
        x.edgeLimit,
        x.omittedNodes,
        x.omittedEdges,
      ].every(num) &&
      bool(x.truncated) && nullable(x.rootId) && str(x.snapshot);
  }
  function graph(x: unknown): x is RelationGraphResult {
    return obj(x) &&
      list(
        x.nodes,
        (n) => obj(n) && base(n) && kind(n.kind) && num(n.layer) && num(n.row),
      ) &&
      list(
        x.edges,
        (e) => obj(e) && str(e.sourceId) && str(e.targetId) && str(e.type),
      ) &&
      [x.layers, x.hidden, x.totalNodes].every(num) && bool(x.truncated);
  }
  return {
    structure: (x: unknown) => page(x, structure),
    timeline: (x: unknown) => page(x, timeline),
    deps(x: unknown) {
      if (!deps(x)) throw new Error("Invalid dependency data");
      return x;
    },
    graph(x: unknown) {
      if (!graph(x)) throw new Error("Invalid graph data");
      return x;
    },
  };
}
interface RoadmapPorts {
  api(path: string): Promise<unknown>;
  esc(value: unknown): string;
  renderRoadmapStructure(page: RoadmapPage<RoadmapStructureRow>): void;
  renderRoadmapTimeline(page: RoadmapPage<TimelineItem>): void;
  renderRoadmapDeps(data: DependencyResult): void;
  renderRoadmapGraph(data: RelationGraphResult): void;
}
export function createRoadmapLoader(
  state: BrowserInitialState,
  doc: Document,
  p: RoadmapPorts,
  decode: ReturnType<typeof roadmapDecoders>,
) {
  function get(id: string) {
    const e = doc.getElementById(id);
    if (!e) throw new Error("Missing UI element: " + id);
    return e;
  }
  function value(id: string) {
    const e = get(id);
    if (e instanceof HTMLInputElement || e instanceof HTMLSelectElement) {
      return e.value;
    }
    throw new Error("Invalid control: " + id);
  }
  function checked(id: string) {
    const e = get(id);
    return e instanceof HTMLInputElement && e.checked;
  }
  function current(request: number, project: string | null, mode: RoadmapMode) {
    return request === state.roadmapRequest && state.projectId === project &&
      state.view === "roadmap" && state.roadmapMode === mode;
  }
  function failure(
    host: HTMLElement,
    error: unknown,
    label: string,
    retry: () => unknown,
    selector = "data-roadmap-retry",
  ) {
    host.innerHTML = '<div class="error-box" role="alert">' + label +
      p.esc(error instanceof Error ? error.message : String(error)) +
      ' <button type="button" class="button button-small" ' + selector +
      ">Try again</button></div>";
    host.querySelector("[" + selector + "]")?.addEventListener(
      "click",
      () => retry(),
    );
  }
  function stale(error: unknown) {
    return typeof error === "object" && error !== null && "code" in error &&
      error.code === "STALE_ROADMAP";
  }
  function pageButtons(
    host: HTMLElement,
    which: "structure" | "timeline",
    page: RoadmapPage<unknown>,
  ) {
    const prev = Math.max(0, page.offset - 100), next = page.nextOffset;
    host.innerHTML =
      '<button class="button button-small" type="button" data-page="prev"' +
      (page.offset === 0 ? " disabled" : "") +
      '>Previous</button><span class="lead">' +
      (page.total
        ? ((page.offset + 1) + "–" +
          Math.min(page.offset + page.items.length, page.total) + " of " +
          page.total)
        : "0 tickets") +
      '</span><button class="button button-small" type="button" data-page="next"' +
      (next === null ? " disabled" : "") + ">Next</button>";
    host.querySelector('[data-page="prev"]')?.addEventListener(
      "click",
      () => loadRoadmapPage(which, prev),
    );
    host.querySelector('[data-page="next"]')?.addEventListener("click", () => {
      if (next !== null) void loadRoadmapPage(which, next);
    });
  }
  async function loadRoadmapPage(
    which: "structure" | "timeline",
    offset = 0,
    restart = false,
  ): Promise<void> {
    if (state.view !== "roadmap" || state.roadmapMode !== which) return;
    const project = state.projectId,
      request = ++state.roadmapRequest,
      isStructure = which === "structure";
    const cache = isStructure ? state.roadmapStructure : state.roadmapTimeline,
      host = get(isStructure ? "roadmap-tree" : "roadmap-events"),
      paging = get(
        isStructure ? "roadmap-structure-paging" : "roadmap-timeline-paging",
      );
    paging.querySelectorAll("button").forEach((button) =>
      button.disabled = true
    );
    host.setAttribute("aria-busy", "true");
    if (!cache.items.length) {
      host.innerHTML = '<p class="lead">Loading ' + which + " …</p>";
    }
    try {
      const params = new URLSearchParams({
        limit: "100",
        offset: String(offset),
      });
      if (offset && cache.snapshot) params.set("snapshot", cache.snapshot);
      const kind = value(
        isStructure ? "roadmap-kind" : "roadmap-timeline-kind",
      );
      if (kind) params.set("kind", kind);
      if (isStructure) {
        const q = value("roadmap-search").trim(),
          status = value("roadmap-status");
        if (q) params.set("q", q);
        if (status) params.set("status", status);
        if (checked("roadmap-blocked")) params.set("blocked", "true");
      } else {
        const range = value("roadmap-range");
        if (offset === 0 && !state.roadmapTimeline.since) {
          state.roadmapTimeline.since = range === "all"
            ? null
            : new Date(Date.now() - Number(range) * 86400000).toISOString();
        }
        params.set("order", "desc");
        if (state.roadmapTimeline.since) {
          params.set("since", state.roadmapTimeline.since);
        }
      }
      const data = await p.api("/api/roadmap/" + which + "?" + params);
      if (!current(request, project, which)) return;
      if (isStructure) {
        const page = decode.structure(data);
        Object.assign(state.roadmapStructure, page);
        p.renderRoadmapStructure(page);
        pageButtons(paging, which, page);
      } else {
        const page = decode.timeline(data);
        Object.assign(state.roadmapTimeline, page);
        p.renderRoadmapTimeline(page);
        pageButtons(paging, which, page);
      }
      host.setAttribute("aria-busy", "false");
      if (restart) {
        host.insertAdjacentHTML(
          "afterbegin",
          '<p class="roadmap-stale" role="status">Work changed; restarted from the first page.</p>',
        );
      }
    } catch (error) {
      if (!current(request, project, which)) return;
      host.setAttribute("aria-busy", "false");
      if (stale(error)) {
        cache.snapshot = null;
        cache.offset = 0;
        if (!restart) return loadRoadmapPage(which, 0, true);
        failure(
          host,
          "",
          "Work is still changing, so this page could not be refreshed.",
          () => loadRoadmapPage(which, 0),
        );
        return;
      }
      failure(
        host,
        error,
        "Could not load the " +
          (isStructure ? "roadmap structure" : "completion timeline") + ": ",
        () => loadRoadmapPage(which, offset),
      );
    }
  }
  async function loadRoadmapDeps({ restart = false } = {}): Promise<void> {
    if (state.view !== "roadmap" || state.roadmapMode !== "deps") return;
    const request = ++state.roadmapRequest,
      project = state.projectId,
      host = get("roadmap-deps-table"),
      status = get("roadmap-deps-status"),
      cache = state.roadmapDeps;
    host.setAttribute("aria-busy", "true");
    status.textContent = "Loading dependencies …";
    if (!cache.data) {
      host.innerHTML = '<p class="lead">Loading dependencies …</p>';
    }
    const params = new URLSearchParams({
      limit: "200",
      includeFinished: String(cache.includeFinished),
    });
    if (cache.root) params.set("root", cache.root);
    if (cache.snapshot && !restart) params.set("snapshot", cache.snapshot);
    try {
      const raw = await p.api("/api/roadmap/deps?" + params);
      if (!current(request, project, "deps")) return;
      const data = decode.deps(raw);
      cache.data = data;
      cache.snapshot = data.snapshot;
      host.setAttribute("aria-busy", "false");
      status.textContent = "Showing " + data.nodes.length + "/" +
        data.totalNodes + " tickets · " + data.edges.length + "/" +
        data.totalEdges + " dependencies.";
      p.renderRoadmapDeps(data);
    } catch (error) {
      if (!current(request, project, "deps")) return;
      host.setAttribute("aria-busy", "false");
      status.textContent = "";
      if (stale(error) && !restart) {
        cache.snapshot = null;
        cache.data = null;
        return loadRoadmapDeps({ restart: true });
      }
      failure(
        host,
        error,
        "Could not load dependencies: ",
        () => loadRoadmapDeps(),
        "data-roadmap-deps-retry",
      );
    }
  }
  async function loadRoadmapGraph(): Promise<void> {
    if (state.view !== "roadmap" || state.roadmapMode !== "graph") return;
    const request = ++state.roadmapRequest,
      project = state.projectId,
      host = get("roadmap-graph-canvas"),
      status = get("roadmap-graph-status");
    host.setAttribute("aria-busy", "true");
    status.textContent = "Loading graph …";
    const params = new URLSearchParams({ limit: "200" });
    if (state.roadmapGraph.root) params.set("root", state.roadmapGraph.root);
    try {
      const data = await p.api("/api/roadmap/graph?" + params);
      if (!current(request, project, "graph")) return;
      host.setAttribute("aria-busy", "false");
      p.renderRoadmapGraph(decode.graph(data));
    } catch (error) {
      if (!current(request, project, "graph")) return;
      host.setAttribute("aria-busy", "false");
      status.textContent = "";
      failure(
        host,
        error,
        "Could not load the graph: ",
        () => loadRoadmapGraph(),
        "data-roadmap-graph-retry",
      );
    }
  }
  function loadRoadmap() {
    if (state.view !== "roadmap") return;
    if (state.roadmapMode === "deps") return loadRoadmapDeps();
    if (state.roadmapMode === "graph") return loadRoadmapGraph();
    const mode = state.roadmapMode,
      cache = mode === "timeline"
        ? state.roadmapTimeline
        : state.roadmapStructure;
    return loadRoadmapPage(mode, cache.offset || 0);
  }
  return { loadRoadmap, loadRoadmapPage, loadRoadmapDeps, loadRoadmapGraph };
}
export function browserRoadmapScript() {
  return [roadmapDecoders, createRoadmapLoader].map((fn) => fn.toString()).join(
    "\n",
  );
}
