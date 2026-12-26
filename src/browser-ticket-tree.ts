/// <reference lib="dom" />
import type {
  BrowserBoot,
  BrowserInitialState,
  ListState,
} from "./browser-foundation.ts";
import type { TreeRow } from "./planning-types.ts";
export interface TreeIndex {
  byId: Map<string, TreeRow>;
  children: Map<string | null, TreeRow[]>;
}
export function decodeTreePage(
  raw: unknown,
): { items: TreeRow[]; total: number } {
  function valid(v: unknown): v is TreeRow {
    if (typeof v !== "object" || v === null || Array.isArray(v)) return false;
    const x = v as Record<string, unknown>,
      str = (v: unknown) => typeof v === "string",
      nullable = (v: unknown) => v === null || str(v),
      num = (v: unknown) =>
        typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
    return str(x.id) && nullable(x.parentId) && num(x.depth) && str(x.title) &&
      (x.number === null || num(x.number)) && nullable(x.key) &&
      typeof x.kind === "string" &&
      ["task", "feature", "bug", "decision", "option"].includes(x.kind) &&
      str(x.status) && str(x.priority) && Array.isArray(x.labels) &&
      x.labels.every(str) && nullable(x.assignee) && num(x.childCount) &&
      str(x.rollup) && str(x.updatedAt);
  }
  if (
    typeof raw !== "object" || raw === null || !("items" in raw) ||
    !("total" in raw) || !Array.isArray(raw.items) || !raw.items.every(valid) ||
    typeof raw.total !== "number" || !Number.isSafeInteger(raw.total) ||
    raw.total < 0
  ) throw new Error("Invalid ticket tree page");
  return { items: raw.items, total: raw.total };
}
interface TreePorts {
  api(path: string): Promise<unknown>;
  esc(v: unknown): string;
  statusLabel(v: unknown): string;
  priorityLabel(v: unknown): string;
  renderTree(): void;
  renderSummary(): unknown;
  renderBoard(): unknown;
}
export function createTicketTree(
  state: BrowserInitialState,
  boot: BrowserBoot,
  doc: Document,
  p: TreePorts,
  decode: typeof decodeTreePage,
) {
  const {
    api,
    esc,
    statusLabel,
    priorityLabel,
    renderTree,
    renderSummary,
    renderBoard,
  } = p;
  function byId(id: string) {
    const el = doc.getElementById(id);
    if (!el) throw new Error("Missing UI element: " + id);
    return el;
  }
  function field(id: string) {
    const el = byId(id);
    if (el instanceof HTMLInputElement || el instanceof HTMLSelectElement) {
      return el;
    }
    throw new Error("Expected control: " + id);
  }
  function statusOptions() {
    const select = field("status-filter");
    const selected = select.value;
    const values = [
      ...new Set([
        ...(boot.statuses || []),
        ...state.items.map((ticket) => ticket.status),
      ]),
    ];
    select.innerHTML = '<option value="">All statuses</option>' +
      values.map((value) =>
        '<option value="' + esc(value) + '">' + esc(statusLabel(value)) +
        "</option>"
      ).join("");
    select.value = values.includes(selected) ? selected : "";
  }
  function labelOptions() {
    const select = field("label-filter");
    const current = select.value;
    const values = [
      ...new Set(state.items.flatMap((ticket) => ticket.labels || [])),
    ].sort((a, b) => a.localeCompare(b));
    select.innerHTML = '<option value="">All labels</option>' +
      values.map((value) =>
        '<option value="' + esc(value) + '">' + esc(value) + "</option>"
      ).join("");
    select.value = values.includes(current) ? current : "";
    select.hidden = !values.length && !current;
  }
  function priorityOptions() {
    const select = field("priority-filter");
    const selected = select.value;
    const values = [
      ...new Set(state.items.map((ticket) => ticket.priority).filter(Boolean)),
    ];
    select.innerHTML = '<option value="">All priorities</option>' +
      values.map((value) =>
        '<option value="' + esc(value) + '">' + esc(priorityLabel(value)) +
        "</option>"
      ).join("");
    select.value = values.includes(selected) ? selected : "";
  }
  function keyOf(
    ticket: { key?: string | null; number?: number | null } | null | undefined,
  ) {
    return ticket && ticket.key
      ? ticket.key
      : (ticket && Number.isInteger(ticket.number) && state.project
        ? state.project.key + "-" + ticket.number
        : "");
  }
  let indexItems: TreeRow[] | null = null;
  function treeIndex() {
    if (
      state.index && indexItems === state.items &&
      state.indexSize === state.items.length
    ) {
      return state.index;
    }
    const byIdMap = new Map<string, TreeRow>(),
      children = new Map<string | null, TreeRow[]>();
    for (const ticket of state.items) byIdMap.set(ticket.id, ticket);
    for (const ticket of state.items) {
      const key = ticket.parentId && byIdMap.has(ticket.parentId)
        ? ticket.parentId
        : null;
      if (!children.has(key)) children.set(key, []);
      children.get(key)?.push(ticket);
    }
    state.index = { byId: byIdMap, children };
    state.indexSize = state.items.length;
    indexItems = state.items;
    return state.index;
  }
  function ancestorsOf(id: string) {
    const { byId: map } = treeIndex();
    const out: TreeRow[] = [];
    const seen = new Set<string>([id]);
    let cur = map.get(id);
    while (cur && cur.parentId && !seen.has(cur.parentId)) {
      seen.add(cur.parentId);
      const parent = map.get(cur.parentId);
      if (!parent) break;
      out.unshift(parent);
      cur = parent;
    }
    return out;
  }
  function expandTo(id: string) {
    for (const ancestor of ancestorsOf(id)) state.expanded.add(ancestor.id);
  }
  function updateCounts() {
    byId("ticket-count").textContent = String(state.total);
    byId("overview-count").textContent = String(state.total);
    byId("overview-heading").textContent = state.total
      ? "Project in progress"
      : "Start planning your project";
    byId("overview-copy").textContent = state.total
      ? "Select a ticket from the list or search for a specific step."
      : "Create a first ticket to start planning.";
    byId("overview-count-wrap").hidden = state.total === 0;
  }
  function listState(): ListState {
    return {
      filter: field("tree-filter").value,
      status: field("status-filter").value,
      priority: field("priority-filter").value,
      kind: field("kind-filter").value,
      label: field("label-filter").value,
      scope: state.scopeId ?? null,
      scroll: byId("ticket-nav").scrollTop,
    };
  }
  function restoreListState(value: ListState | null | undefined) {
    if (!value || typeof value !== "object") return;
    field("tree-filter").value = typeof value.filter === "string"
      ? value.filter
      : "";
    field("status-filter").value = typeof value.status === "string"
      ? value.status
      : "";
    field("priority-filter").value = typeof value.priority === "string"
      ? value.priority
      : "";
    field("kind-filter").value = typeof value.kind === "string"
      ? value.kind
      : "";
    field("label-filter").value = typeof value.label === "string"
      ? value.label
      : "";
    state.scopeId = typeof value.scope === "string" ? value.scope : null;
    byId("ticket-nav").scrollTop = Number.isFinite(value.scroll)
      ? Math.max(0, value.scroll)
      : 0;
    renderTree();
  }
  async function loadTree(
    _options: { append?: boolean } = {},
  ): Promise<boolean> {
    if (!state.projectId) return false;
    const generation = ++state.treeGeneration,
      project = state.projectId,
      scope = state.projectGeneration;
    const current = () =>
      generation === state.treeGeneration && project === state.projectId &&
      scope === state.projectGeneration;
    byId("tree").setAttribute("aria-busy", "true");
    byId("tree-error").hidden = true;
    state.treeError = null;
    byId("tree-more").hidden = true;
    const pageSize = 2000;
    try {
      const first = decode(
        await api("/api/tree?limit=" + pageSize + "&offset=0"),
      );
      if (!current()) return false;
      const seen = new Set<string>();
      function validatePage(items: TreeRow[]) {
        for (const item of items) {
          if (seen.has(item.id)) {
            throw new Error("Ticket list changed while loading; retry.");
          }
          seen.add(item.id);
        }
      }
      validatePage(first.items);
      const firstLoad = !state.items.length && !state.treeLoaded;
      state.items = first.items;
      state.total = first.total;
      state.index = null;
      if (firstLoad) {
        const roots = state.items.filter((ticket) => ticket.depth === 0);
        if (roots.length <= 10) {
          for (const ticket of roots) {
            if (ticket.childCount) state.expanded.add(ticket.id);
          }
        }
      }
      state.loadingMore = state.items.length < state.total;
      updateCounts();
      statusOptions();
      priorityOptions();
      if (state.activeId) expandTo(state.activeId);
      renderTree();
      while (state.items.length < state.total) {
        const raw = await api(
          "/api/tree?limit=" + pageSize + "&offset=" + state.items.length,
        );
        if (!current()) return false;
        const page = decode(raw);
        if (!page.items.length) {
          throw new Error("Ticket list changed while loading; retry.");
        }
        validatePage(page.items);
        state.items = state.items.concat(page.items);
        state.total = page.total;
        state.index = null;
        if (state.activeId) expandTo(state.activeId);
        renderTree();
      }
      state.loadingMore = false;
      state.treeLoaded = true;
      statusOptions();
      priorityOptions();
      labelOptions();
      updateCounts();
      renderTree();
      if (state.view === "overview") void renderSummary();
      if (state.view === "board") void renderBoard();
      return true;
    } catch (error) {
      if (!current()) return false;
      state.loadingMore = false;
      state.treeLoaded = false;
      byId("tree").setAttribute("aria-busy", "false");
      state.treeError = error instanceof Error ? error.message : String(error);
      byId("tree-error").textContent = "The ticket list could not be loaded: " +
        state.treeError;
      byId("tree-error").hidden = false;
      byId("tree-more").textContent = "Retry loading tickets";
      byId("tree-more").hidden = false;
      renderTree();
      return false;
    }
  }
  return {
    loadTree,
    treeIndex,
    ancestorsOf,
    expandTo,
    keyOf,
    statusOptions,
    priorityOptions,
    labelOptions,
    updateCounts,
    listState,
    restoreListState,
  };
}
export function browserTicketTreeScript() {
  return [decodeTreePage, createTicketTree].map((fn) => fn.toString()).join(
    "\n",
  );
}
