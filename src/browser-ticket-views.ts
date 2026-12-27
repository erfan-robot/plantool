/// <reference lib="dom" />
import type {
  AppPath,
  BrowserBoot,
  BrowserInitialState,
} from "./browser-foundation.ts";
import type { NextTicket, TreeRow } from "./planning-types.ts";

/** Read only the canonical API shape, not unchecked arbitrary response values. */
export function decodeNextTickets(raw: unknown): NextTicket[] {
  function valid(v: unknown): v is NextTicket {
    if (typeof v !== "object" || v === null || Array.isArray(v)) return false;
    const x = v as Record<string, unknown>,
      strings = (v: unknown) =>
        Array.isArray(v) && v.every((i) => typeof i === "string");
    const priority = (v: unknown) =>
      typeof v === "string" && ["low", "normal", "high", "urgent"].includes(v);
    return typeof x.id === "string" &&
      (x.key === null || typeof x.key === "string") &&
      typeof x.title === "string" && typeof x.kind === "string" &&
      ["task", "feature", "bug", "decision", "option"].includes(x.kind) &&
      typeof x.status === "string" && priority(x.priority) &&
      priority(x.effectivePriority) && typeof x.unblocks === "number" &&
      Number.isSafeInteger(x.unblocks) && x.unblocks >= 0 &&
      typeof x.focus === "boolean" && strings(x.path) && strings(x.reasons) &&
      typeof x.createdAt === "string";
  }
  if (!Array.isArray(raw) || !raw.every(valid)) {
    throw new Error("Invalid Next response");
  }
  return raw;
}
interface TicketViewPorts {
  api(path: string, options?: RequestInit): Promise<unknown>;
  esc(v: unknown): string;
  statusLabel(v: unknown): string;
  priorityLabel(v: unknown): string;
  typeIcon(kind: string): string;
  priorityIcon(priority: string): string;
  lozenge(status: string): string;
  avatarHtml(name: string | null): string;
  appPath: AppPath;
  ticketHref(ticket: TreeRow): string;
  keyOf(ticket: TreeRow): string;
  findTicket(id: string): TreeRow | undefined;
  ancestorsOf(id: string): TreeRow[];
  flash(message: string, kind?: string): void;
  loadTree(): Promise<unknown>;
  openTicket(id: string, options: { push: true }): Promise<unknown>;
}
export function createTicketViews(
  state: BrowserInitialState,
  boot: BrowserBoot,
  doc: Document,
  p: TicketViewPorts,
  decodeNext: typeof decodeNextTickets,
) {
  const {
    api,
    esc,
    statusLabel,
    priorityLabel,
    typeIcon,
    priorityIcon,
    lozenge,
    avatarHtml,
    appPath,
    ticketHref,
    keyOf,
    findTicket,
    ancestorsOf,
    flash,
    loadTree,
    openTicket,
  } = p;
  let summaryRequest = 0;
  const renderedNext = new WeakMap<HTMLElement, string>();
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
  function value(id: string) {
    return field(id).value;
  }
  function checked(id: string) {
    const el = byId(id);
    return el instanceof HTMLInputElement && el.checked;
  }
  function scope() {
    const project = state.projectId, generation = state.projectGeneration;
    return () =>
      project !== null && state.projectId === project &&
      state.projectGeneration === generation;
  }
  function message(error: unknown) {
    return error instanceof Error ? error.message : String(error);
  }
  function code(error: unknown) {
    return typeof error === "object" && error !== null && "code" in error
      ? error.code
      : undefined;
  }
  async function renderSummary() {
    const host = byId("summary-grid");
    if (!host || !state.project || state.view !== "overview") return;
    ++summaryRequest;
    const items = state.items;
    byId("overview-card").hidden = items.length > 0;
    if (!items.length) {
      host.innerHTML = "";
      return;
    }
    const count = (f: (t: TreeRow) => boolean) => items.filter(f).length;
    const weekAgo = Date.now() - 7 * 86400000;
    const stats: [string, number, string][] = [
      [
        "done",
        count((t) => t.status === "done"),
        "done",
      ],
      ["in_progress", count((t) => t.status === "in_progress"), "in progress"],
      ["in_planning", count((t) => t.status === "in_planning"), "in planning"],
      ["todo", count((t) => t.status === "todo"), "to do"],
      [
        "blocked",
        count((t) =>
          t.rollup === "blocked" && t.status !== "done" &&
          t.status !== "cancelled"
        ),
        "waiting on a blocker",
      ],
    ];
    const statuses = boot.statuses.length
      ? boot.statuses
      : ["todo", "in_progress", "done", "cancelled"];
    const total = items.length;
    const bar = (label: string, n: number, cls: string) =>
      '<div class="bar-row"><span class="bar-label">' + label +
      '</span><span class="bar"><span class="bar-fill ' + cls +
      '" style="width:' + (total ? Math.round(n / total * 100) : 0) +
      '%"></span></span><span class="bar-num">' + n + "</span></div>";
    const lzc = (s: string) =>
      s === "done"
        ? "lz-done"
        : s === "in_planning"
        ? "lz-planning"
        : s === "in_progress"
        ? "lz-progress"
        : s === "cancelled"
        ? "lz-cancelled"
        : "lz-todo";
    host.innerHTML = '<div class="stat-row">' +
      stats.map(([k, n, label]) =>
        '<div class="stat-card"><span class="stat-icon stat-' + k +
        '" aria-hidden="true"></span><div><strong>' + n + " " + esc(label) +
        "</strong><span>of " + total + " tickets</span></div></div>"
      ).join("") +
      '</div><section class="summary-card summary-next-card"><div class="section-heading"><h2>Ready to start · Next up</h2><button class="button button-small" type="button" id="summary-next-refresh">Refresh queue</button></div><p class="summary-sub">The same first 10 candidates as <code>plantool next --limit 10</code>, refreshed as the plan and leases change. Open a ticket for readiness, acceptance and agent context.</p><div id="summary-next" aria-live="polite"><p class="lead">Loading …</p></div><p class="summary-sub next-action-note">Reservations and verified completion use the CLI or agent MCP: <code>claim</code>, <code>release</code>, <code>done</code>. This queue does not change those permissions.</p></section><div class="summary-cols"><section class="summary-card"><h2>Status overview</h2>' +
      statuses.map((s) => bar(lozenge(s), count((t) => t.status === s), lzc(s)))
        .join("") +
      '</section><section class="summary-card"><h2>Priority breakdown</h2>' +
      ["urgent", "high", "normal", "low"].map((pr) =>
        bar(
          priorityIcon(pr) + " " + esc(priorityLabel(pr)),
          count((t) =>
            (t.priority || "normal") === pr && t.status !== "done" &&
            t.status !== "cancelled"
          ),
          "fill-" + pr,
        )
      ).join("") +
      '<p class="summary-sub">Open tickets only.</p></section><section class="summary-card"><h2>Types of work</h2>' +
      (["task", "feature", "bug"] as const).map((k) =>
        bar(
          typeIcon(k) + " " +
            ({ task: "Task", feature: "Feature", bug: "Bug" })[k],
          count((t) => (t.kind || "task") === k),
          "fill-" + k,
        )
      ).join("") + '<p class="summary-sub">' +
      count((t) => Date.parse(t.updatedAt) > weekAgo) +
      " tickets updated in the last 7 days.</p></section></div>";
    byId("summary-next-refresh").addEventListener(
      "click",
      () => void refreshNext(),
    );
    await refreshNext();
  }
  async function refreshNext() {
    const box = doc.getElementById("summary-next");
    if (
      !box || !state.projectId || state.view !== "overview" ||
      !state.items.length
    ) return;
    const current = scope(), request = ++summaryRequest;
    const live = () =>
      current() && request === summaryRequest && state.view === "overview" &&
      doc.getElementById("summary-next") === box;
    try {
      const raw = await api("/api/next?limit=10");
      if (!live()) return;
      const next = decodeNext(raw);
      const content = next.length
        ? '<ol class="next-list" aria-label="Ranked candidates">' +
          next.map((n, i) =>
            '<li><a href="' +
            appPath(state.projectId, "ticket", n.key || n.id) +
            '" data-ticket-id="' + esc(n.id) + '"><span class="next-rank">' +
            (i + 1) + "</span>" + typeIcon(n.kind) +
            '<span class="row-key">' + esc(n.key || "") +
            '</span><span class="next-title">' + esc(n.title) + "</span>" +
            priorityIcon(n.effectivePriority) +
            '<span class="next-priority-label">' +
            esc(priorityLabel(n.effectivePriority)) +
            (n.effectivePriority !== n.priority ? " (inherited)" : "") +
            "</span></a>" +
            (n.path.length
              ? '<span class="next-path">' + esc(n.path.join(" / ")) + "</span>"
              : "") +
            '<span class="next-why">' + esc(n.reasons.join("; ")) +
            "</span></li>"
          ).join("") + "</ol>"
        : '<p class="lead">Nothing is ready right now. Tickets are waiting on blockers, decisions, or active work.</p>';
      if (renderedNext.get(box) === content) return;
      box.innerHTML = content;
      renderedNext.set(box, content);
      box.querySelectorAll<HTMLElement>("[data-ticket-id]").forEach((a) =>
        a.addEventListener("click", (e) => {
          if (
            !current() || state.view !== "overview" ||
            doc.getElementById("summary-next") !== box || e.button !== 0 ||
            e.metaKey || e.ctrlKey ||
            e.altKey || e.shiftKey
          ) return;
          const id = a.dataset.ticketId;
          if (!id) return;
          e.preventDefault();
          void openTicket(id, { push: true });
        })
      );
    } catch (error) {
      if (!live()) return;
      if (box) {
        renderedNext.delete(box);
        box.innerHTML = '<p class="error-box" role="alert">' +
          esc(message(error)) + "</p>";
      }
    }
  }
  function boardItems() {
    const q = value("board-search").trim().toLowerCase();
    const kind = value("board-kind");
    const parent = value("board-parent");
    const leaves = checked("board-leaves");
    return state.items.filter((t) =>
      (!leaves || !t.childCount) && (!kind || (t.kind || "task") === kind) &&
      (!q || t.title.toLowerCase().includes(q) ||
        keyOf(t).toLowerCase().includes(q)) &&
      (!parent || t.id === parent ||
        ancestorsOf(t.id).some((a) => a.id === parent))
    );
  }
  function boardParentOptions() {
    const select = field("board-parent");
    const current = select.value;
    const parents = state.items.filter((t) => t.childCount > 0);
    select.innerHTML = '<option value="">All parents</option>' +
      parents.map((t) =>
        '<option value="' + esc(t.id) + '">' +
        esc((keyOf(t) ? keyOf(t) + " " : "") + t.title) + "</option>"
      ).join("");
    select.value = parents.some((t) => t.id === current) ? current : "";
  }
  function boardCard(t: TreeRow) {
    const parent = t.parentId ? findTicket(t.parentId) : null;
    return '<article class="card" draggable="true" tabindex="0" data-card-id="' +
      esc(t.id) + '" data-status="' + esc(t.status) + '" aria-label="' +
      esc(
        keyOf(t) + " " + t.title + ", " + statusLabel(t.status) +
          (t.rollup === "blocked" ? ", waiting on a blocker" : ""),
      ) + '">' +
      (parent
        ? '<span class="card-parent" title="Parent">' + esc(parent.title) +
          "</span>"
        : "") +
      '<p class="card-title">' + esc(t.title) + "</p>" +
      ((t.labels || []).length
        ? '<p class="card-labels">' + t.labels.map((l) =>
          '<span class="card-label">' + esc(l) + "</span>"
        ).join("") + "</p>"
        : "") +
      (t.rollup === "blocked"
        ? '<p class="card-flag">Waiting on a blocker</p>'
        : "") +
      '<div class="card-foot">' + typeIcon(t.kind) +
      '<a class="card-key" href="' + ticketHref(t) + '" data-ticket-id="' +
      esc(t.id) + '" tabindex="-1">' + esc(keyOf(t)) +
      '</a><span class="card-right">' + priorityIcon(t.priority) +
      avatarHtml(t.assignee) + "</span></div></article>";
  }
  function renderBoard() {
    if (state.view !== "board") return;
    boardParentOptions();
    const host = byId("board");
    const items = boardItems();
    const statuses = boot.statuses.length
      ? boot.statuses
      : ["todo", "in_progress", "done"];
    byId("board-crumb").innerHTML = "Projects / " +
      esc(state.project?.name || "");
    host.style.setProperty("--cols", String(statuses.length));
    host.innerHTML = statuses.map((s) => {
      const cards = items.filter((t) => t.status === s);
      return '<section class="board-col" data-col-status="' + esc(s) +
        '" aria-label="' + esc(statusLabel(s)) +
        ' column"><header class="board-col-head"><span>' + esc(statusLabel(s)) +
        '</span><span class="board-count">' + cards.length +
        '</span></header><div class="board-cards">' +
        (cards.slice(0, 300).map(boardCard).join("") ||
          '<p class="board-empty">No tickets</p>') +
        (cards.length > 300
          ? '<p class="board-empty">+' + (cards.length - 300) +
            " more (use filters)</p>"
          : "") +
        "</div></section>";
    }).join("");
    wireBoard(host, statuses);
  }
  async function moveCard(id: string, status: string): Promise<boolean> {
    const t = findTicket(id),
      statuses = boot.statuses.length
        ? boot.statuses
        : ["todo", "in_progress", "done"];
    if (
      !t || t.status === status || !statuses.includes(status) ||
      state.view !== "board" || !state.projectId
    ) return false;
    const current = scope(),
      key = keyOf(t),
      card = byId("board").querySelector(
        '[data-card-id="' + CSS.escape(id) + '"]',
      );
    card?.classList.add("is-saving");
    try {
      const path = "/api/tickets/" + encodeURIComponent(id);
      const v = await api(path + "/versioned");
      if (!current()) return false;
      if (
        typeof v !== "object" || v === null || !("revision" in v) ||
        typeof v.revision !== "string" || !v.revision
      ) throw new Error("Invalid ticket revision");
      // Never send a mutation to a newly selected project after awaiting a read.
      await api(path, {
        method: "PATCH",
        body: JSON.stringify({ status, expectedRevision: v.revision }),
      });
      if (!current()) return false;
      flash(key + " moved to " + statusLabel(status) + ".");
      await loadTree();
      return current();
    } catch (error) {
      if (!current()) return false;
      flash(
        code(error) === "OPEN_WORK"
          ? key +
            " cannot be done yet: it still has open child tickets or blockers."
          : code(error) === "CONFLICT"
          ? key + " was changed elsewhere; the board was refreshed."
          : "Moving " + key + " failed: " + message(error),
        "error",
      );
      await loadTree();
      return false;
    } finally {
      card?.classList.remove("is-saving");
    }
  }
  function wireBoard(host: HTMLElement, statuses: string[]) {
    const current = scope();
    host.querySelectorAll<HTMLElement>(".card").forEach((card) => {
      const id = card.dataset.cardId;
      if (!id) return;
      card.addEventListener("dragstart", (event) => {
        if (!current() || !event.dataTransfer) return;
        event.dataTransfer.setData("text/plain", id);
        event.dataTransfer.effectAllowed = "move";
        card.classList.add("is-dragging");
      });
      card.addEventListener(
        "dragend",
        () => card.classList.remove("is-dragging"),
      );
      card.addEventListener("click", (event) => {
        if (
          !current() || event.button !== 0 || event.metaKey || event.ctrlKey ||
          event.altKey || event.shiftKey
        ) return;
        event.preventDefault();
        void openTicket(id, { push: true });
      });
      card.addEventListener("keydown", (event) => {
        if (!current()) return;
        if (event.key === "Enter") {
          event.preventDefault();
          void openTicket(id, { push: true });
          return;
        }
        if (
          event.altKey &&
          (event.key === "ArrowRight" || event.key === "ArrowLeft")
        ) {
          event.preventDefault();
          const i = statuses.indexOf(card.dataset.status || "") +
            (event.key === "ArrowRight" ? 1 : -1);
          if (i >= 0 && i < statuses.length) {
            void moveCard(id, statuses[i]).then(() => {
              if (current()) {
                byId("board").querySelector<HTMLElement>(
                  '[data-card-id="' + CSS.escape(id) + '"]',
                )?.focus();
              }
            });
          }
        }
      });
    });
    host.querySelectorAll<HTMLElement>(".board-col").forEach((col) => {
      const status = col.dataset.colStatus;
      if (!status || !statuses.includes(status)) return;
      col.addEventListener("dragover", (event) => {
        if (!current()) return;
        event.preventDefault();
        col.classList.add("is-over");
      });
      col.addEventListener("dragleave", () => col.classList.remove("is-over"));
      col.addEventListener("drop", (event) => {
        event.preventDefault();
        col.classList.remove("is-over");
        if (!current()) return;
        const id = event.dataTransfer?.getData("text/plain");
        if (id) void moveCard(id, status);
      });
    });
  }
  function installBoard() {
    for (
      const id of ["board-search", "board-kind", "board-parent", "board-leaves"]
    ) {
      byId(id).addEventListener(
        id === "board-search" ? "input" : "change",
        renderBoard,
      );
    }
  }
  return {
    renderBoard,
    renderSummary,
    refreshNext,
    boardItems,
    moveCard,
    installBoard,
  };
}
export function browserTicketViewsScript() {
  return [decodeNextTickets, createTicketViews].map((fn) => fn.toString()).join(
    "\n",
  );
}
