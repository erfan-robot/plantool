/// <reference lib="dom" />
import type {
  AppPath,
  BrowserBoot,
  BrowserInitialState,
} from "./browser-foundation.ts";
import type {
  DependencyNode,
  DependencyResult,
  GraphNode,
  RelationGraphResult,
  RoadmapPage,
  RoadmapStructureRow,
  TimelineItem,
} from "./planning-types.ts";

interface RoadmapViewPorts {
  esc(value: unknown): string;
  statusLabel(value: unknown): string;
  appPath: AppPath;
  openTicket(
    id: string,
    options: { push: true; roadmap: true },
  ): Promise<unknown>;
}
export function createRoadmapView(
  state: BrowserInitialState,
  boot: BrowserBoot,
  doc: Document,
  p: RoadmapViewPorts,
) {
  const { esc, statusLabel, appPath, openTicket } = p;
  const byId = (id: string): HTMLElement => {
    const el = doc.getElementById(id);
    if (!el) throw new Error("Missing UI element: " + id);
    return el;
  };
  function renderRoadmapMode() {
    const status = byId("roadmap-status");
    if (status && status.dataset.projectId !== state.projectId) {
      status.innerHTML = '<option value="">All statuses</option>' +
        ((boot.statuses || []).map((value) =>
          '<option value="' + esc(value) + '">' + esc(statusLabel(value)) +
          "</option>"
        ).join(""));
      status.dataset.projectId = state.projectId || "";
    }
    const timeline = state.roadmapMode === "timeline",
      deps = state.roadmapMode === "deps",
      graph = state.roadmapMode === "graph";
    byId("roadmap-structure").hidden = timeline || deps || graph;
    byId("roadmap-timeline").hidden = !timeline;
    byId("roadmap-deps").hidden = !deps;
    byId("roadmap-graph").hidden = !graph;
    doc.querySelectorAll<HTMLElement>("[data-roadmap-mode]").forEach((button) =>
      button.setAttribute(
        "aria-selected",
        String(button.dataset.roadmapMode === state.roadmapMode),
      )
    );
  }
  function depsLink(node: DependencyNode) {
    return '<a href="' + appPath(state.projectId, "ticket", node.id) +
      "?view=roadmap&mode=deps" +
      (state.roadmapDeps.root
        ? "&root=" + encodeURIComponent(state.roadmapDeps.root)
        : "") +
      (state.roadmapDeps.includeFinished ? "&includeFinished=true" : "") +
      '" data-roadmap-ticket="' + esc(node.id) + '">' +
      (node.key
        ? '<span class="roadmap-key">' + esc(node.key) + "</span> "
        : "") +
      esc(node.title) + "</a>";
  }
  function renderRoadmapDeps(data: DependencyResult) {
    const host = byId("roadmap-deps-table"),
      nodes = new Map((data.nodes || []).map((node) => [node.id, node]));
    const edges = data.edges || [];
    const label = (node: DependencyNode | undefined) =>
      node
        ? (depsLink(node) + (node.contextOnly
          ? ' <span class="roadmap-badge">Context</span>'
          : "") +
          ' <span class="roadmap-badge">' + esc(statusLabel(node.status)) +
          "</span>")
        : '<span class="roadmap-muted">Ticket unavailable</span>';
    const rows = edges.map((edge) => {
      const source = nodes.get(edge.sourceId),
        target = nodes.get(edge.targetId),
        via = edge.via === "provider" ? "provider" : "blocks";
      let relation = via === "provider" ? "Provider" : "Blocks";
      if (via === "provider" && edge.components?.length) {
        relation += " · " +
          edge.components.map((component) =>
            esc(component.name) + " (" + esc(component.stage) + ")"
          ).join(", ");
      }
      return '<tr><td data-label="Blocked ticket">' + label(target) +
        '</td><td data-label="Blocked by">' + label(source) +
        '</td><td data-label="Type"><span class="roadmap-badge ' + via + '">' +
        relation + "</span>" + (edge.inherited
          ? ' <span class="roadmap-badge">Inherited</span>'
          : "") +
        "</td></tr>";
    }).join("");
    let warning = "";
    if (data.truncated || data.omittedNodes || data.omittedEdges) {
      warning =
        '<p class="roadmap-stale" role="status">This dependency view is capped at ' +
        esc(data.limit || 200) + " tickets and " + esc(data.edgeLimit || 500) +
        " relationships" + (data.omittedNodes
          ? "; " + esc(data.omittedNodes) + " tickets omitted"
          : "") +
        (data.omittedEdges
          ? "; " + esc(data.omittedEdges) + " relationships omitted"
          : "") +
        ". Choose a root ticket to narrow the view.</p>";
    }
    const empty = data.totalEdges > 0 && data.truncated
      ? '<div class="roadmap-empty">No dependencies are shown in this capped result. Choose a root ticket to narrow the view.</div>'
      : '<div class="roadmap-empty">No dependencies found' +
        (state.roadmapDeps.root
          ? " for this root ticket."
          : " in this project.") +
        "</div>";
    host.innerHTML = warning +
      (edges.length
        ? '<div class="roadmap-deps-scroll"><table class="roadmap-deps-grid"><thead><tr><th scope="col">Blocked ticket</th><th scope="col">Blocked by</th><th scope="col">Type</th></tr></thead><tbody>' +
          rows + "</tbody></table></div>"
        : empty);
    wireRoadmapLinks(host);
  }
  const GRAPH_STYLE: Record<string, [string, string]> = {
    done: ["#dcf5e7", "#1f845a"],
    in_progress: ["#dbe9ff", "#0c66e4"],
    cancelled: ["#f1f2f4", "#b3b9c4"],
  };
  function graphStyle(status: string) {
    return Object.hasOwn(GRAPH_STYLE, status)
      ? GRAPH_STYLE[status]
      : ["#ffffff", "#8590a2"];
  }
  function renderRoadmapGraph(data: RelationGraphResult) {
    const host = byId("roadmap-graph-canvas"),
      status = byId("roadmap-graph-status"),
      nodes = data.nodes || [],
      edges = data.edges || [],
      hidden = data.hidden || 0;
    if (!nodes.length) {
      status.textContent = "";
      host.innerHTML =
        '<div class="roadmap-empty">No relations yet. Link tickets with plantool relation add or the Link ticket button.</div>';
      return;
    }
    let text = "Showing " + nodes.length + " tickets and " + edges.length +
      " relations. " + hidden + " tickets without relations are not shown.";
    if (data.truncated) {
      text += " The graph was cut at " + nodes.length + " of " +
        (data.totalNodes || nodes.length) +
        " tickets; enter a root ticket above to narrow it.";
    }
    status.textContent = text;
    const byNode = new Map(nodes.map((node) => [node.id, node]));
    const layers = Math.max(
        data.layers || 0,
        ...nodes.map((node) => node.layer + 1),
      ),
      maxRow = Math.max(...nodes.map((node) => node.row));
    const width = layers * 250 + 40, height = (maxRow + 1) * 64 + 40;
    const X = (node: GraphNode) => 20 + node.layer * 250,
      Y = (node: GraphNode) => 20 + node.row * 64;
    let lines = "", boxes = "";
    for (const edge of edges) {
      const a = byNode.get(edge.sourceId), b = byNode.get(edge.targetId);
      if (!a || !b) continue;
      const isBlocks = edge.type === "blocks";
      let d;
      if (a.layer === b.layer) {
        const upper = a.row <= b.row ? a : b, lower = upper === a ? b : a;
        const x = X(upper) + 105, y1 = Y(upper) + 44, y2 = Y(lower);
        d = "M" + x + " " + y1 + " L" + x + " " + y2;
        if (isBlocks && upper !== a) {
          d = "M" + x + " " + y2 + " L" + x + " " + y1;
        }
      } else {
        const left = a.layer < b.layer ? a : b, right = left === a ? b : a;
        let x1 = X(left) + 210,
          y1 = Y(left) + 22,
          x2 = X(right),
          y2 = Y(right) + 22;
        if (isBlocks && left !== a) {
          x1 = X(a);
          y1 = Y(a) + 22;
          x2 = X(b) + 210;
          y2 = Y(b) + 22;
        }
        const mx = (x1 + x2) / 2;
        d = "M" + x1 + " " + y1 + " C" + mx + " " + y1 + " " + mx + " " + y2 +
          " " + x2 + " " + y2;
      }
      lines += '<path d="' + d +
        '" fill="none" stroke="#44546f" stroke-width="1.5"' + (isBlocks
          ? ' marker-end="url(#roadmap-graph-arrow)"'
          : ' stroke-dasharray="6 4"') +
        "><title>" + esc(a.key + " " + edge.type + " " + b.key) +
        "</title></path>";
    }
    for (const node of nodes) {
      const colors = graphStyle(node.status),
        title = String(node.title || ""),
        short = title.length > 30 ? title.slice(0, 30) + "…" : title;
      boxes += '<a data-roadmap-ticket="' + esc(node.id) + '" href="' +
        appPath(state.projectId, "ticket", node.id) +
        "?view=roadmap&mode=graph" + (state.roadmapGraph.root
          ? "&root=" + encodeURIComponent(state.roadmapGraph.root)
          : "") +
        '"><g><title>' + esc((node.key || "") + " " + title) +
        '</title><rect x="' + X(node) + '" y="' + Y(node) +
        '" width="210" height="44" rx="6" fill="' + colors[0] + '" stroke="' +
        colors[1] + '" stroke-width="1.5"/><text x="' + (X(node) + 10) +
        '" y="' + (Y(node) + 18) +
        '" font-size="12" font-weight="700" fill="#172b4d">' +
        esc(node.key || "") + '</text><text x="' + (X(node) + 10) + '" y="' +
        (Y(node) + 34) + '" font-size="12" fill="#172b4d">' + esc(short) +
        "</text></g></a>";
    }
    const legend =
      '<div class="roadmap-graph-legend"><span><i class="roadmap-graph-swatch" style="background:#dcf5e7;border-color:#1f845a"></i>Done</span><span><i class="roadmap-graph-swatch" style="background:#dbe9ff;border-color:#0c66e4"></i>In progress</span><span><i class="roadmap-graph-swatch" style="background:#f1f2f4;border-color:#b3b9c4"></i>Cancelled</span><span><i class="roadmap-graph-swatch" style="background:#ffffff;border-color:#8590a2"></i>Other</span><span>Solid line with arrow: blocks (blocker to blocked)</span><span>Dashed line: other relation</span></div>';
    host.innerHTML = legend +
      '<div style="overflow-x:auto"><svg xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Relation graph" width="' +
      width + '" height="' + height + '" viewBox="0 0 ' + width + " " + height +
      '"><defs><marker id="roadmap-graph-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto"><path d="M0 0 L10 5 L0 10 z" fill="#44546f"/></marker></defs>' +
      lines + boxes + "</svg></div>";
    wireRoadmapLinks(host);
  }
  function roadmapLink(
    item: Pick<RoadmapStructureRow, "id" | "key" | "title">,
  ) {
    return '<a class="roadmap-ticket" href="' +
      appPath(state.projectId, "ticket", item.id) + "?view=roadmap&mode=" +
      encodeURIComponent(state.roadmapMode) + '" data-roadmap-ticket="' +
      esc(item.id) + '">' +
      (item.key
        ? '<span class="roadmap-key">' + esc(item.key) + "</span>"
        : "") +
      '<span class="roadmap-title">' + esc(item.title) + "</span></a>";
  }
  function wireRoadmapLinks(host: HTMLElement) {
    host.querySelectorAll("[data-roadmap-ticket]").forEach((link) =>
      link.addEventListener("click", (event) => {
        if (
          !(event instanceof MouseEvent) || event.button !== 0 ||
          event.metaKey || event.ctrlKey || event.shiftKey || event.altKey
        ) return;
        const id = link.getAttribute("data-roadmap-ticket");
        if (!id) return;
        event.preventDefault();
        void openTicket(id, { push: true, roadmap: true });
      })
    );
  }
  function renderRoadmapStructure(page: RoadmapPage<RoadmapStructureRow>) {
    const host = byId("roadmap-tree");
    const rows = page.items || [];
    if (!rows.length) {
      host.onkeydown = null;
      host.innerHTML =
        '<div class="roadmap-empty">No tickets match these filters.</div>';
      return;
    }
    const hidden = new Set<string>(),
      stack: { id: string; depth: number }[] = [];
    for (const item of rows) {
      const depth = Math.max(0, Number(item.depth) || 0);
      while (stack.length && stack[stack.length - 1].depth >= depth) {
        stack.pop();
      }
      if (stack.length) hidden.add(item.id);
      if (state.roadmapCollapsed.has(item.id)) {
        stack.push({ id: item.id, depth });
      }
    }
    const focus =
      rows.find((item) =>
        item.id === state.roadmapFocusId && !hidden.has(item.id)
      ) ?? rows.find((item) => !hidden.has(item.id));
    state.roadmapFocusId = focus?.id ?? null;
    host.innerHTML = rows.map((item) => {
      const actualDepth = Math.max(0, Number(item.depth) || 0),
        cssDepth = Math.min(actualDepth, 8),
        hasChildren = Number(item.childCount) > 0;
      const done = item.status === "done";
      const hasBlockers = (item.blockedBy || []).length > 0;
      const blockedWork = item.rollup === "blocked" && !hasBlockers;
      const label = item.contextOnly
        ? "Context"
        : (item.status === "in_progress"
          ? "In progress"
          : statusLabel(item.status));
      const collapsed = state.roadmapCollapsed.has(item.id);
      return '<div class="roadmap-row' +
        (item.contextOnly ? " context-only" : "") + (done ? " is-done" : "") +
        '" role="treeitem" aria-level="' + (actualDepth + 1) +
        '" data-roadmap-id="' + esc(item.id) + '" data-depth="' + actualDepth +
        '"' + (hidden.has(item.id) ? " hidden" : "") + ' tabindex="' +
        (item.id === state.roadmapFocusId ? "0" : "-1") + '" style="--depth:' +
        cssDepth + '">' + (hasChildren
          ? '<button type="button" class="roadmap-toggle" aria-label="' +
            (collapsed ? "Expand " : "Collapse ") + esc(item.title) +
            '" aria-expanded="' + String(!collapsed) +
            '" data-roadmap-toggle="' + esc(item.id) + '">' +
            (collapsed ? "▸" : "▾") + "</button>"
          : '<span class="roadmap-spacer" aria-hidden="true"></span>') +
        '<div class="roadmap-main">' + roadmapLink(item) +
        '<span class="roadmap-meta"><span class="roadmap-badge">' + esc(label) +
        "</span>" + (item.kind
          ? '<span class="roadmap-badge">' + esc(item.kind) + "</span>"
          : "") +
        (hasBlockers
          ? '<span class="roadmap-badge blocked">Blocked</span>'
          : "") +
        (blockedWork
          ? '<span class="roadmap-badge blocked" title="This ticket has blocked descendants">Blocked work below</span>'
          : "") +
        "</span></div>" + (item.blockedBy?.length
          ? '<span class="roadmap-meta">' + item.blockedBy.map((b) =>
            '<span class="roadmap-badge ' +
            (b.via === "provider" ? "provider" : "blocked") + '" title="' +
            esc(b.title) + '">' +
            (b.via === "provider" ? "Provider" : "Blocked by") +
            (b.key ? " " + esc(b.key) : "") + "</span>"
          ).join("") + "</span>"
          : "") +
        "</div>";
    }).join("");
    host.onkeydown = (event) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const row = target.closest<HTMLElement>(".roadmap-row");
      if (!row || target.closest(".roadmap-toggle")) return;
      const visible = [
          ...host.querySelectorAll<HTMLElement>(".roadmap-row:not([hidden])"),
        ],
        i = visible.indexOf(row),
        move = (target: HTMLElement | undefined) => {
          if (target) {
            visible.forEach((r) => r.tabIndex = -1);
            target.tabIndex = 0;
            state.roadmapFocusId = target.dataset.roadmapId ?? null;
            target.focus();
          }
        };
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        move(visible[i + (event.key === "ArrowDown" ? 1 : -1)]);
      } else if (event.key === "ArrowRight") {
        const toggle = row.querySelector<HTMLElement>("[data-roadmap-toggle]");
        if (toggle) {
          event.preventDefault();
          if (toggle.getAttribute("aria-expanded") === "false") toggle.click();
          else move(visible[i + 1]);
        }
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        const toggle = row.querySelector<HTMLElement>("[data-roadmap-toggle]");
        if (toggle && toggle.getAttribute("aria-expanded") === "true") {
          toggle.click();
        } else {
          const depth = Number(row.dataset.depth);
          move(
            visible.slice(0, i).reverse().find((x) =>
              Number(x.dataset.depth) < depth
            ),
          );
        }
      } else if (event.key === "Enter") {
        event.preventDefault();
        const link = row.querySelector<HTMLElement>("[data-roadmap-ticket]");
        if (link) link.click();
      }
    };
    host.querySelectorAll<HTMLElement>("[data-roadmap-toggle]").forEach(
      (button) =>
        button.addEventListener("click", () => {
          const id = button.dataset.roadmapToggle;
          if (!id) return;
          if (state.roadmapCollapsed.has(id)) state.roadmapCollapsed.delete(id);
          else state.roadmapCollapsed.add(id);
          state.roadmapFocusId = id;
          renderRoadmapStructure(page);
          host.querySelector<HTMLElement>(
            '[data-roadmap-id="' + CSS.escape(id) + '"]',
          )?.focus();
        }),
    );
    wireRoadmapLinks(host);
  }
  function renderRoadmapTimeline(page: RoadmapPage<TimelineItem>) {
    const host = byId("roadmap-events");
    const rows = page.items || [];
    if (!rows.length) {
      host.innerHTML =
        '<div class="roadmap-empty">No completed tickets in this time range.</div>';
      return;
    }
    let last = "";
    host.innerHTML = rows.map((item) => {
      const date = item.completedAt;
      const parsed = Date.parse(date);
      const month = Number.isFinite(parsed)
        ? new Date(parsed).toLocaleDateString(undefined, {
          year: "numeric",
          month: "long",
        })
        : "Date unavailable";
      const monthHead = month !== last
        ? '<div class="roadmap-month">' + esc(month) + "</div>"
        : "";
      last = month;
      const dateText = Number.isFinite(parsed)
        ? new Date(parsed).toLocaleDateString(undefined, {
          year: "numeric",
          month: "short",
          day: "numeric",
        })
        : "Unknown date";
      const parent = item.parentTitle || item.parentKey;
      const summary = item.outcome?.summary;
      const files = Array.isArray(item.outcome?.changedFiles)
        ? item.outcome.changedFiles.slice(0, 4).join(", ")
        : "";
      return monthHead +
        '<article class="roadmap-event"><time class="roadmap-date" datetime="' +
        esc(date || "") + '">' + esc(dateText) +
        (item.completionSource === "updatedAt"
          ? ' <span class="roadmap-muted" title="Completion date is inferred from last update">(estimated)</span>'
          : "") +
        '</time><div><div class="roadmap-event-title">' + roadmapLink(item) +
        ' <span class="roadmap-badge">' + esc(item.kind || "task") +
        "</span></div>" + (parent
          ? '<div class="roadmap-event-sub">Under ' + esc(parent) + "</div>"
          : "") +
        (summary
          ? '<p class="roadmap-event-summary">' + esc(summary) + "</p>"
          : "") +
        (files
          ? '<div class="roadmap-event-sub">Changed: ' + esc(files) + "</div>"
          : "") +
        "</div></article>";
    }).join("");
    wireRoadmapLinks(host);
  }
  return {
    renderRoadmapMode,
    renderRoadmapDeps,
    renderRoadmapGraph,
    renderRoadmapStructure,
    renderRoadmapTimeline,
  };
}

interface RoadmapControlsPorts {
  href(): string;
  history: Pick<History, "pushState">;
  renderRoadmapMode(): void;
  loadRoadmap(): unknown;
  loadRoadmapPage(which: "structure" | "timeline", offset: number): unknown;
  loadRoadmapDeps(): unknown;
  loadRoadmapGraph(): unknown;
}
export function installRoadmapControls(
  state: BrowserInitialState,
  doc: Document,
  p: RoadmapControlsPorts,
) {
  function byId(id: string) {
    const el = doc.getElementById(id);
    if (!el) throw new Error("Missing UI element: " + id);
    return el;
  }
  function value(id: string) {
    const el = byId(id);
    if (el instanceof HTMLInputElement || el instanceof HTMLSelectElement) {
      return el.value;
    }
    throw new Error("Expected control: " + id);
  }
  function checked(id: string) {
    const el = byId(id);
    if (el instanceof HTMLInputElement) return el.checked;
    throw new Error("Expected input: " + id);
  }
  function pushMode() {
    const url = new URL(p.href());
    url.searchParams.set("view", "roadmap");
    url.searchParams.set("mode", state.roadmapMode);
    const root = state.roadmapMode === "deps"
      ? state.roadmapDeps.root
      : state.roadmapMode === "graph"
      ? state.roadmapGraph.root
      : "";
    if (root) url.searchParams.set("root", root);
    else url.searchParams.delete("root");
    if (state.roadmapMode === "deps" && state.roadmapDeps.includeFinished) {
      url.searchParams.set("includeFinished", "true");
    } else url.searchParams.delete("includeFinished");
    p.history.pushState(
      { view: "roadmap" },
      "",
      "?" + url.searchParams.toString(),
    );
  }
  for (
    const id of [
      "roadmap-search",
      "roadmap-status",
      "roadmap-kind",
      "roadmap-blocked",
    ]
  ) {
    byId(id).addEventListener(
      id === "roadmap-search" ? "input" : "change",
      () => {
        state.roadmapStructure.snapshot = null;
        state.roadmapStructure.items = [];
        state.roadmapStructure.offset = 0;
        void p.loadRoadmapPage("structure", 0);
      },
    );
  }
  for (const id of ["roadmap-range", "roadmap-timeline-kind"]) {
    byId(id).addEventListener("change", () => {
      state.roadmapTimeline.snapshot = null;
      state.roadmapTimeline.since = null;
      state.roadmapTimeline.items = [];
      state.roadmapTimeline.offset = 0;
      void p.loadRoadmapPage("timeline", 0);
    });
  }
  function resetDeps() {
    state.roadmapDeps.snapshot = null;
    state.roadmapDeps.data = null;
  }
  byId("roadmap-deps-form").addEventListener("submit", (event) => {
    event.preventDefault();
    state.roadmapDeps.root = value("roadmap-deps-root").trim();
    state.roadmapDeps.includeFinished = checked("roadmap-deps-finished");
    resetDeps();
    if (state.roadmapMode === "deps") {
      pushMode();
      void p.loadRoadmapDeps();
    }
  });
  byId("roadmap-graph-form").addEventListener("submit", (event) => {
    event.preventDefault();
    state.roadmapGraph.root = value("roadmap-graph-root").trim();
    if (state.roadmapMode === "graph") {
      pushMode();
      void p.loadRoadmapGraph();
    }
  });
  byId("roadmap-deps-finished").addEventListener("change", () => {
    state.roadmapDeps.includeFinished = checked("roadmap-deps-finished");
    resetDeps();
    if (state.roadmapMode === "deps") {
      pushMode();
      void p.loadRoadmapDeps();
    }
  });
  doc.querySelectorAll<HTMLElement>("[data-roadmap-mode]").forEach((button) =>
    button.addEventListener("click", () => {
      const mode = button.dataset.roadmapMode;
      if (
        mode !== "structure" && mode !== "timeline" && mode !== "deps" &&
        mode !== "graph"
      ) return;
      state.roadmapMode = mode;
      pushMode();
      p.renderRoadmapMode();
      void p.loadRoadmap();
    })
  );
}
export function browserRoadmapViewScript() {
  return [createRoadmapView, installRoadmapControls].map((fn) => fn.toString())
    .join("\n");
}
