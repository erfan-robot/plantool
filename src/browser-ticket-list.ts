/// <reference lib="dom" />
import type {
  BrowserInitialState,
  TicketHistoryOptions,
} from "./browser-foundation.ts";
import type { TreeIndex } from "./browser-ticket-tree.ts";
import type { TreeRow } from "./planning-types.ts";
import type { AppView } from "./ui.ts";
import type { createSharedUi } from "./browser-shared-ui.ts";
interface Filter {
  query: string;
  status: string;
  priority: string;
  kind: string;
  label: string;
  scope: string | null;
}
interface ListPorts {
  esc(v: unknown): string;
  statusLabel(v: unknown): string;
  priorityLabel(v: unknown): string;
  keyOf(t: TreeRow): string;
  treeIndex(): TreeIndex;
  ancestorsOf(id: string): TreeRow[];
  ui: ReturnType<typeof createSharedUi>;
  href(): string;
  setView(view: AppView): void;
  updateTicketUrl(
    id: string | null,
    commentId: string | null,
    mode: "push" | "replace",
    extra: TicketHistoryOptions,
  ): void;
  openTicket(
    id: string,
    options: { push: true; keepFocus?: true },
  ): Promise<unknown>;
  loadTree(options?: { append?: boolean }): Promise<unknown>;
}
export function createTicketList(
  state: BrowserInitialState,
  doc: Document,
  p: ListPorts,
) {
  const {
    esc,
    statusLabel,
    priorityLabel,
    keyOf,
    treeIndex,
    ancestorsOf,
    setView,
    updateTicketUrl,
    openTicket,
    loadTree,
  } = p;
  const { uiIcon, typeIcon, priorityIcon, lozenge, avatarHtml, ticketHref } =
    p.ui;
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
  function renderFilterChips(f: Filter) {
    const chips: [string, string][] = [];
    const name = {
      status: "Status",
      priority: "Priority",
      kind: "Kind",
      label: "Label",
    };
    if (f.query) chips.push(["tree-filter", "Text: “" + f.query + "”"]);
    if (f.status) {
      chips.push(["status-filter", name.status + ": " + statusLabel(f.status)]);
    }
    if (f.priority) {
      chips.push([
        "priority-filter",
        name.priority + ": " + priorityLabel(f.priority),
      ]);
    }
    if (f.kind) chips.push(["kind-filter", name.kind + ": " + f.kind]);
    if (f.label) chips.push(["label-filter", name.label + ": " + f.label]);
    if (f.scope) {
      chips.push([
        "scope",
        "Branch: " + (treeIndex().byId.get(f.scope)?.title || ""),
      ]);
    }
    const generation = state.projectGeneration;
    const host = byId("filter-chips");
    if (!chips.length) {
      host.innerHTML = "";
      return;
    }
    host.innerHTML = '<span class="filter-count" id="filter-count"></span>' +
      chips.map(([id, text]) =>
        '<button type="button" class="filter-chip" data-clear="' + id +
        '" aria-label="Remove filter ' + esc(text) + '">' + esc(text) + " " +
        uiIcon("close") + "</button>"
      ).join("") +
      (chips.length > 1
        ? '<button type="button" class="filter-reset" data-clear="all">Reset all</button>'
        : "");
    host.querySelectorAll<HTMLElement>("[data-clear]").forEach((button) =>
      button.addEventListener("click", () => {
        const id = button.dataset.clear;
        if (!id || generation !== state.projectGeneration) return;
        const clear = (x: string) => {
          if (x === "scope") state.scopeId = null;
          else if (
            [
              "tree-filter",
              "status-filter",
              "priority-filter",
              "kind-filter",
              "label-filter",
            ].includes(x)
          ) field(x).value = "";
        };
        if (id === "all") {
          [
            "tree-filter",
            "status-filter",
            "priority-filter",
            "kind-filter",
            "label-filter",
            "scope",
          ].forEach(clear);
        } else clear(id);
        state.filterLimit = 200;
        renderTree();
        byId("tree-filter").focus();
      })
    );
  }
  function treeRow(
    ticket: TreeRow,
    { depth, path }: { depth?: number; path?: string } = {},
  ) {
    const selected = ticket.id === state.activeId;
    const recent = !state.activeId && ticket.id === state.recentId;
    const hasChildren = (ticket.childCount || 0) > 0;
    const expanded = state.expanded.has(ticket.id);
    const derived = ticket.rollup && ticket.rollup !== ticket.status
      ? (ticket.rollup === "blocked"
        ? '<span class="row-derived row-blocked">Waiting on a blocker</span>'
        : '<span class="row-derived">Children: ' +
          esc(statusLabel(ticket.rollup)) + "</span>")
      : "";
    const level = Number(depth ?? ticket.depth) || 0;
    const label = ticket.title + ", level " + (level + 1) + ", " +
      statusLabel(ticket.status) + ", priority " +
      priorityLabel(ticket.priority) +
      (derived
        ? (ticket.rollup === "blocked"
          ? ", waiting on a blocker"
          : ", children " + statusLabel(ticket.rollup))
        : "") +
      (hasChildren ? ", " + ticket.childCount + " child tickets" : "");
    const toggle = hasChildren
      ? '<button type="button" class="tree-toggle" data-toggle-id="' +
        esc(ticket.id) + '" aria-expanded="' + expanded + '" aria-label="' +
        (expanded ? "Collapse " : "Expand ") + esc(ticket.title) + '">' +
        uiIcon(expanded ? "chevron-down" : "chevron-right") + "</button>"
      : '<span class="tree-toggle-spacer" aria-hidden="true"></span>';
    const deep = level > 4
      ? '<span class="row-level" aria-hidden="true">L' + (level + 1) + "</span>"
      : "";
    const crumb = path ? '<span class="row-path">' + esc(path) + "</span>" : "";
    return '<div class="tree-item" style="--depth:' + Math.min(level, 4) +
      '">' + toggle + '<a class="ticket-row" aria-current="' + selected + '"' +
      (recent ? ' data-recent="true"' : "") + ' aria-label="' +
      esc(keyOf(ticket) + " " + label) + '" data-ticket-id="' + esc(ticket.id) +
      '" href="' + ticketHref(ticket) + '">' + typeIcon(ticket.kind) +
      '<span class="row-key">' + esc(keyOf(ticket)) +
      '</span><span class="row-copy">' + crumb + '<span class="row-title">' +
      deep + esc(ticket.title) + "</span>" +
      (derived ? '<span class="row-meta">' + derived + "</span>" : "") +
      '</span><span class="row-right">' + lozenge(ticket.status) +
      priorityIcon(ticket.priority) + avatarHtml(ticket.assignee) +
      "</span></a></div>";
  }
  function rovingTree(host: HTMLElement) {
    const rows = [...host.querySelectorAll<HTMLElement>(".ticket-row")];
    if (!rows.length) return;
    const focused = rows.find((r) => r === doc.activeElement);
    const current = focused ||
      rows.find((r) => r.dataset.ticketId === state.treeFocusId) ||
      rows.find((r) => r.getAttribute("aria-current") === "true") || rows[0];
    state.treeFocusId = current.dataset.ticketId ?? null;
    rows.forEach((r) => r.tabIndex = r === current ? 0 : -1);
    host.querySelectorAll<HTMLElement>(".tree-toggle").forEach((b) =>
      b.tabIndex = -1
    );
  }
  function renderTree() {
    const generation = state.projectGeneration;
    const current = () => generation === state.projectGeneration;
    const host = byId("tree");
    state.matchCount = 0;
    const query = field("tree-filter").value.trim().toLocaleLowerCase();
    const status = field("status-filter").value;
    const priority = field("priority-filter").value;
    const kind = field("kind-filter").value;
    const label = field("label-filter").value;
    const scope = state.scopeId && treeIndex().byId.has(state.scopeId)
      ? state.scopeId
      : null;
    renderFilterChips({ query, status, priority, kind, label, scope });
    host.setAttribute("aria-busy", String(state.loadingMore));
    const progress = doc.getElementById("tree-progress");
    if (progress) {
      progress.hidden = !state.loadingMore;
      progress.textContent = "Loading tickets " + state.items.length + " / " +
        state.total + " …";
    }
    if (!state.items.length) {
      host.innerHTML = '<div class="empty-list">' + (state.loadingMore
        ? "Loading tickets …"
        : state.treeError
        ? "Tickets are not available right now."
        : "This project has no tickets yet. Create the first one with + Create, or let an agent run <code>plantool ticket create</code>.") +
        "</div>";
      return;
    }
    const html: string[] = [];
    if (query || status || priority || kind || label || scope) {
      const matches = state.items.filter((ticket) => {
        const searchable = [ticket.title, keyOf(ticket), ticket.id].filter(
          Boolean,
        ).join(" ").toLocaleLowerCase();
        return (!query || searchable.includes(query)) &&
          (!status || ticket.status === status) &&
          (!priority || ticket.priority === priority) &&
          (!kind || (ticket.kind || "task") === kind) &&
          (!label || (ticket.labels || []).includes(label)) &&
          (!scope || ticket.id === scope ||
            ancestorsOf(ticket.id).some((a) => a.id === scope));
      });
      state.matchCount = matches.length;
      const filterCount = doc.getElementById("filter-count");
      if (filterCount) {
        filterCount.textContent = matches.length + " of " + state.items.length +
          " tickets";
      }
      if (!matches.length) {
        host.innerHTML =
          '<div class="empty-list">No tickets match these filters.' +
          (state.activeId ? " The open ticket stays in the detail view." : "") +
          "</div>";
        return;
      }
      for (const ticket of matches.slice(0, state.filterLimit)) {
        const path = ancestorsOf(ticket.id).map((a) => a.title).join(" › ");
        html.push(treeRow(ticket, { depth: 0, path }));
      }
      if (matches.length > state.filterLimit) {
        html.push(
          '<button type="button" class="tree-more-inline" data-more-matches>Show ' +
            Math.min(200, matches.length - state.filterLimit) + " more of " +
            (matches.length - state.filterLimit) +
            " remaining matches</button>",
        );
      }
    } else {
      const { children } = treeIndex();
      const stack: { parent: string | null; depth: number; index: number }[] = [
        { parent: null, depth: 0, index: 0 },
      ];
      let rendered = 0;
      const seen = new Set<string>();
      while (stack.length && rendered < 5000) {
        const frame = stack[stack.length - 1];
        const list = children.get(frame.parent) || [];
        const limit = state.branchLimit.get(frame.parent ?? "") || 200;
        if (frame.index >= list.length || frame.index >= limit) {
          if (list.length > limit && frame.index >= limit) {
            html.push(
              '<div class="tree-item" style="--depth:' +
                Math.min(frame.depth, 4) +
                '"><span class="tree-toggle-spacer" aria-hidden="true"></span><button type="button" class="tree-more-inline" data-more-children="' +
                esc(frame.parent ?? "") + '">Show ' +
                Math.min(200, list.length - limit) + " more of " +
                (list.length - limit) + " remaining</button></div>",
            );
          }
          stack.pop();
          continue;
        }
        const ticket = list[frame.index++];
        if (seen.has(ticket.id)) continue;
        seen.add(ticket.id);
        html.push(treeRow(ticket, { depth: frame.depth }));
        rendered++;
        if (state.expanded.has(ticket.id) && children.has(ticket.id)) {
          stack.push({ parent: ticket.id, depth: frame.depth + 1, index: 0 });
        }
      }
    }
    host.innerHTML = html.join("");
    host.querySelectorAll<HTMLElement>("[data-ticket-id]").forEach((link) =>
      link.addEventListener("click", (event) => {
        if (
          !current() || event.button !== 0 || event.metaKey || event.ctrlKey ||
          event.shiftKey || event.altKey
        ) return;
        event.preventDefault();
        const id = link.dataset.ticketId;
        if (!id) return;
        state.treeFocusId = id;
        void openTicket(id, { push: true, keepFocus: true });
      })
    );
    host.querySelectorAll<HTMLElement>("[data-toggle-id]").forEach((button) =>
      button.addEventListener("click", () => {
        const id = button.dataset.toggleId;
        if (!current() || !id) return;
        if (state.expanded.has(id)) state.expanded.delete(id);
        else state.expanded.add(id);
        renderTree();
        host.querySelector<HTMLElement>(
          '[data-toggle-id="' + CSS.escape(id) + '"]',
        )?.focus();
      })
    );
    host.querySelectorAll<HTMLElement>("[data-more-children]").forEach(
      (button) =>
        button.addEventListener("click", () => {
          const key = button.dataset.moreChildren;
          if (!current() || key === undefined) return;
          state.branchLimit.set(key, (state.branchLimit.get(key) || 200) + 200);
          renderTree();
        }),
    );
    host.querySelector("[data-more-matches]")?.addEventListener("click", () => {
      if (current()) {
        state.filterLimit += 200;
        renderTree();
      }
    });
    rovingTree(host);
  }
  function showTicketList({ forceList = false }: { forceList?: boolean } = {}) {
    state.recentId = state.activeId || state.recentId || null;
    const roadmap = !forceList &&
      new URL(p.href()).searchParams.get("view") === "roadmap";
    state.activeId = null;
    state.detailRequest++;
    byId("app-shell").dataset.mobileDetail = "false";
    setView(roadmap ? "roadmap" : "tickets");
    updateTicketUrl(null, null, "push", {
      view: roadmap ? "roadmap" : "tickets",
    });
    byId("ticket-content").innerHTML =
      '<div class="welcome-card"><h2>Select ticket</h2><p>Select a ticket on the left to see details and relationships.</p></div>';
    renderTree();
  }
  function treeKeydown(event: KeyboardEvent) {
    const host = byId("tree");
    const row = event.target instanceof Element
      ? event.target.closest<HTMLElement>(".ticket-row")
      : null;
    if (!row || event.altKey || event.ctrlKey || event.metaKey) return;
    const rows = [...host.querySelectorAll<HTMLElement>(".ticket-row")];
    const i = rows.indexOf(row);
    const id = row.dataset.ticketId;
    if (!id || i < 0) return;
    const go = (target: HTMLElement | undefined | null) => {
      if (!target) return;
      event.preventDefault();
      rows.forEach((r) => r.tabIndex = -1);
      target.tabIndex = 0;
      state.treeFocusId = target.dataset.ticketId ?? null;
      target.focus();
    };
    const refocus = (tid: string) => {
      const again = host.querySelector<HTMLElement>(
        '.ticket-row[data-ticket-id="' + CSS.escape(tid) + '"]',
      );
      if (again) {
        [...host.querySelectorAll<HTMLElement>(".ticket-row")].forEach((r) =>
          r.tabIndex = -1
        );
        again.tabIndex = 0;
        again.focus();
      }
    };
    const toggle = row.parentElement?.querySelector<HTMLElement>(
      ".tree-toggle",
    );
    const expanded = toggle?.getAttribute("aria-expanded") === "true";
    if (event.key === "ArrowDown") go(rows[i + 1]);
    else if (event.key === "ArrowUp") go(rows[i - 1]);
    else if (event.key === "Home") go(rows[0]);
    else if (event.key === "End") go(rows[rows.length - 1]);
    else if (event.key === "ArrowRight") {
      event.preventDefault();
      if (toggle && !expanded) {
        state.expanded.add(id);
        state.treeFocusId = id;
        renderTree();
        refocus(id);
      } else if (toggle) go(rows[i + 1]);
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      if (toggle && expanded) {
        state.expanded.delete(id);
        state.treeFocusId = id;
        renderTree();
        refocus(id);
      } else {
        const parent = treeIndex().byId.get(id)?.parentId;
        const target = parent &&
          host.querySelector<HTMLElement>(
            '.ticket-row[data-ticket-id="' + CSS.escape(parent) + '"]',
          );
        if (target) go(target);
      }
    }
  }
  function installList() {
    for (
      const id of [
        "tree-filter",
        "status-filter",
        "priority-filter",
        "kind-filter",
        "label-filter",
      ]
    ) {
      byId(id).addEventListener(
        id === "tree-filter" ? "input" : "change",
        () => {
          state.filterLimit = 200;
          renderTree();
        },
      );
    }
    byId("tree-more").addEventListener(
      "click",
      () => void loadTree({ append: true }),
    );
    byId("tree").addEventListener("keydown", treeKeydown);
  }
  return {
    renderTree,
    treeRow,
    rovingTree,
    treeKeydown,
    showTicketList,
    installList,
  };
}
export function browserTicketListScript() {
  return createTicketList.toString();
}
