/// <reference lib="dom" />
import type {
  AppPath,
  BrowserBoot,
  BrowserInitialState,
  ListState,
  TicketHistoryOptions,
} from "./browser-foundation.ts";
import type { Ticket, TreeRow } from "./planning-types.ts";
import type { createSharedUi } from "./browser-shared-ui.ts";
import type {
  createTicketPanels,
  ticketPanelDecoders,
} from "./browser-ticket-panels.ts";
import type { AppView } from "./ui.ts";
type TicketRef = {
  id: string;
  title: string;
  key?: string | null;
  number?: number | null;
};
export type DetailTicket =
  & Pick<
    Ticket,
    | "id"
    | "title"
    | "number"
    | "kind"
    | "description"
    | "status"
    | "priority"
    | "labels"
    | "properties"
    | "parentId"
    | "createdAt"
    | "updatedAt"
    | "assignee"
    | "checklist"
  >
  & Record<string, unknown>;
export interface VersionedDetail {
  ticket: DetailTicket;
  revision: string;
}
export function ticketDetailDecoders() {
  const obj = (v: unknown): v is Record<string, unknown> =>
    typeof v === "object" && v !== null && !Array.isArray(v);
  const str = (v: unknown): v is string => typeof v === "string";
  const optional = (v: unknown) => v === null || v === undefined || str(v);
  function ref(v: unknown): TicketRef {
    if (
      !obj(v) || !str(v.id) || !str(v.title) || !optional(v.key) ||
      !(v.number == null || Number.isSafeInteger(v.number))
    ) throw new Error("Invalid ticket reference");
    return {
      id: v.id,
      title: v.title,
      ...(str(v.key) ? { key: v.key } : {}),
      ...(typeof v.number === "number" ? { number: v.number } : {}),
    };
  }
  function ticket(v: unknown): DetailTicket {
    if (
      !obj(v) || v.schemaVersion !== 1 || !str(v.id) || !str(v.title) ||
      !str(v.description) || !str(v.status) || !str(v.priority) ||
      !Array.isArray(v.labels) || !v.labels.every(str) || !obj(v.properties) ||
      !(v.parentId === null || str(v.parentId)) || !str(v.createdAt) ||
      !str(v.updatedAt) ||
      !(v.number === undefined || Number.isSafeInteger(v.number)) ||
      !(v.kind === undefined ||
        (str(v.kind) &&
          ["task", "feature", "bug", "decision", "option"].includes(v.kind))) ||
      !(v.assignee == null ||
        (obj(v.assignee) && str(v.assignee.agent) &&
          str(v.assignee.claimedAt) && str(v.assignee.expiresAt))) ||
      !(v.checklist == null || (obj(v.checklist) && str(v.checklist.name)))
    ) throw new Error("Invalid ticket record");
    return v as DetailTicket;
  }
  function version(v: unknown): VersionedDetail {
    if (!obj(v) || !str(v.revision) || !v.revision) {
      throw new Error("Invalid ticket revision");
    }
    return { ticket: ticket(v.ticket), revision: v.revision };
  }
  return { ref, ticket, version };
}
interface SavePorts {
  api(path: string, options?: RequestInit): Promise<unknown>;
  valid(): boolean;
  decode: ReturnType<typeof ticketDetailDecoders>;
}
export async function saveTicketEdit(
  id: string,
  before: DetailTicket,
  submitted: Record<string, unknown>,
  p: SavePorts,
): Promise<boolean> {
  if (!p.valid()) return false;
  const obj = (v: unknown): v is Record<string, unknown> =>
    typeof v === "object" && v !== null && !Array.isArray(v);
  const equal = (a: unknown, b: unknown) =>
    JSON.stringify(a) === JSON.stringify(b);
  const conflict = () =>
    Object.assign(new Error("A field changed elsewhere. Your input is kept."), {
      code: "CONFLICT",
    });
  const allowed = [
    "title",
    "status",
    "priority",
    "kind",
    "description",
    "labels",
    "why",
    "assumptions",
    "refs",
    "createdBy",
    "acceptance",
    "todos",
    "size",
    "files",
    "evaluation",
    "outcome",
    "repro",
    "risks",
    "properties",
  ];
  for (const key of Object.keys(submitted)) {
    if (!allowed.includes(key)) {
      throw new Error("Invalid editable field: " + key);
    }
  }
  if (
    !Array.isArray(submitted.labels) ||
    !submitted.labels.every((x) => typeof x === "string")
  ) throw new Error("Invalid labels");
  if (
    typeof submitted.title !== "string" || !submitted.title.trim() ||
    typeof submitted.description !== "string" ||
    typeof submitted.status !== "string" ||
    typeof submitted.priority !== "string" ||
    !["low", "normal", "high", "urgent"].includes(submitted.priority) ||
    typeof submitted.kind !== "string" ||
    !["task", "feature", "bug", "decision", "option"].includes(submitted.kind)
  ) throw new Error("Invalid ticket edit");
  const labels = submitted.labels as string[],
    tags = labels.filter((l) => l.startsWith("checklist:"));
  if (tags.length > 1) {
    throw new Error(
      "Use one checklist tag per ticket. Each reusable checklist can contain several checks.",
    );
  }
  const tag = tags[0]?.slice("checklist:".length) || null,
    prior = before.labels.find((l) => l.startsWith("checklist:")),
    path = "/api/tickets/" + encodeURIComponent(id);
  // Verify template before mutating; then read the current revision, not a stale revision from page load.
  if (tag) {
    const raw = await p.api("/api/checklists");
    if (!p.valid()) return false;
    if (!Array.isArray(raw) || !raw.some((x) => obj(x) && x.name === tag)) {
      throw new Error("No reusable checklist named " + tag + ".");
    }
  }
  const current = p.decode.version(await p.api(path + "/versioned"));
  if (!p.valid()) return false;
  if (current.ticket.id !== id) throw new Error("Ticket response mismatch");
  const values: Record<string, unknown> = Object.create(null);
  for (const [field, value] of Object.entries(submitted)) {
    if (field === "properties") continue;
    if (
      !(value === null && before[field] === undefined) &&
      !equal(value, before[field])
    ) {
      if (!equal(current.ticket[field], before[field])) throw conflict();
      values[field] = value;
    }
  }
  // No custom fields on screen means no properties patch; only edited keys are compared/merged.
  if (Object.hasOwn(submitted, "properties")) {
    if (!obj(submitted.properties)) throw new Error("Invalid project fields");
    const next = submitted.properties,
      old = before.properties,
      props = { ...current.ticket.properties };
    const changed = [...new Set([...Object.keys(old), ...Object.keys(next)])]
      .filter((k) => !equal(old[k] ?? null, next[k] ?? null));
    for (const key of changed) {
      if (!equal(current.ticket.properties[key] ?? null, old[key] ?? null)) {
        throw conflict();
      }
      if (Object.hasOwn(next, key)) {
        Object.defineProperty(props, key, {
          value: next[key],
          enumerable: true,
          configurable: true,
          writable: true,
        });
      } else delete props[key];
    }
    if (changed.length) values.properties = props;
  }
  const remove = !!before.checklist &&
      ((tag && before.checklist.name !== tag) || (prior && !tag)),
    attach = !!tag && before.checklist?.name !== tag;
  if (
    (remove || attach) &&
    !equal(current.ticket.checklist ?? null, before.checklist ?? null)
  ) throw conflict();
  if (Object.keys(values).length) {
    await p.api(path, {
      method: "PATCH",
      body: JSON.stringify({ ...values, expectedRevision: current.revision }),
    });
    if (!p.valid()) return false;
  }
  if (remove) {
    await p.api(path + "/checklist", { method: "DELETE" });
    if (!p.valid()) return false;
  }
  if (attach) {
    await p.api(path + "/checklist", {
      method: "POST",
      body: JSON.stringify({ name: tag, only: [] }),
    });
    if (!p.valid()) return false;
  }
  return true;
}
interface DetailPorts {
  api(path: string, options?: RequestInit): Promise<unknown>;
  esc(v: unknown): string;
  statusLabel(v: unknown): string;
  priorityLabel(v: unknown): string;
  relTime(v: string): string;
  appPath: AppPath;
  ui: ReturnType<typeof createSharedUi>;
  history: Pick<History, "state" | "replaceState">;
  listState(): ListState;
  updateTicketUrl(
    id: string | null,
    commentId: string | null,
    mode: "push" | "replace",
    extra: TicketHistoryOptions,
  ): void;
  setView(view: AppView): void;
  restoreListState(v: ListState): void;
  renderTree(): void;
  expandTo(id: string): void;
  ancestorsOf(id: string): TreeRow[];
  keyOf(t: TicketRef): string;
  panels: ReturnType<typeof createTicketPanels>;
  panelDecoders: ReturnType<typeof ticketPanelDecoders>;
  collectEditFields(form: HTMLFormElement, ticket: DetailTicket): unknown;
  loadTree(): Promise<unknown>;
  loadTicketFields(id: string, seq: number): unknown;
  loadTicketPlan(id: string, seq: number): unknown;
  loadChecklist(id: string, seq: number): unknown;
  loadContextPacket(id: string, seq: number): unknown;
  showTicketList(): void;
  openCreateDialog(ticket: DetailTicket): void;
}
interface OpenOptions {
  push?: boolean;
  commentId?: string | null;
  restore?: ListState | null;
  keepFocus?: boolean;
  roadmap?: boolean;
}
export function createTicketDetail(
  state: BrowserInitialState,
  boot: BrowserBoot,
  doc: Document,
  p: DetailPorts,
  decode: ReturnType<typeof ticketDetailDecoders>,
  save: typeof saveTicketEdit,
) {
  const {
    api,
    esc,
    statusLabel,
    priorityLabel,
    relTime,
    appPath,
    listState,
    updateTicketUrl,
    setView,
    restoreListState,
    renderTree,
    expandTo,
    ancestorsOf,
    keyOf,
    loadTree,
    loadTicketFields,
    loadTicketPlan,
    loadChecklist,
    loadContextPacket,
    showTicketList,
    openCreateDialog,
  } = p;
  const { typeIcon, priorityIcon, lozenge, avatarHtml, ticketHref, announce } =
      p.ui,
    {
      commentsHtml,
      wireCommentForm,
      wireCommentPaging,
      loadTicketRelations,
      loadSimilar,
    } = p.panels;
  function byId(id: string) {
    const el = doc.getElementById(id);
    if (!el) throw new Error("Missing UI element: " + id);
    return el;
  }
  function code(error: unknown) {
    return typeof error === "object" && error !== null && "code" in error
      ? error.code
      : undefined;
  }
  function message(error: unknown) {
    return error instanceof Error ? error.message : String(error);
  }
  function kindText(kind: string) {
    const names: Record<string, string> = {
      task: "Task",
      feature: "Feature",
      bug: "Bug",
      decision: "Decision",
      option: "Option",
    };
    return Object.hasOwn(names, kind) ? names[kind] : kind;
  }
  function editingTicket() {
    const form = doc.getElementById("edit-ticket-form");
    return !!form &&
      (form.dataset.dirty === "true" || form.dataset.saving === "true");
  }
  function renderDetail(
    id: string,
    ticket: DetailTicket,
    parent: TicketRef | null,
    commentPage: ReturnType<DetailPorts["panelDecoders"]["comments"]>,
  ) {
    const children = state.items.filter((item) => item.parentId === id);
    const treeItem = state.items.find((item) => item.id === id);
    const derived = treeItem && treeItem.rollup !== ticket.status
      ? '<div class="property" title="Derived from child tickets and open blockers; the stored status is unchanged."><span class="property-label">' +
        (treeItem.rollup === "blocked"
          ? "Readiness"
          : "Derived from children") +
        '</span><span class="property-value">' +
        esc(
          treeItem.rollup === "blocked"
            ? "Waiting on a blocker"
            : statusLabel(treeItem.rollup),
        ) + "</span></div>"
      : "";
    const chain = ancestorsOf(id).length
      ? ancestorsOf(id)
      : (parent ? [parent] : []);
    const crumbLink = (a: TicketRef) =>
      '<a href="' + appPath(state.projectId, "ticket", a.id) +
      '" data-ticket-id="' + esc(a.id) + '">' + esc(a.title) +
      '</a> <span aria-hidden="true">›</span> ';
    const shown = chain.length > 4
      ? [chain[0], null, ...chain.slice(-2)]
      : chain;
    const parentHtml = chain.length
      ? '<p class="breadcrumbs" aria-label="Ticket path: ' +
        esc(chain.map((a) => a.title).join(" › ")) + '">' + shown.map((a) =>
          a ? crumbLink(a) : '<span title="' + esc(
            chain.slice(1, -2).map((x) =>
              x.title
            ).join(" › "),
          ) + '">… ' + (chain.length - 3) +
            ' more</span> <span aria-hidden="true">›</span> '
        ).join("") + esc(ticket.title) + "</p>"
      : '<p class="breadcrumbs">Top-level ticket</p>';
    const childrenHtml = children.length
      ? '<div class="related-list">' + children.map((child) =>
        '<a class="related-link" href="' +
        appPath(state.projectId, "ticket", child.id) + '" data-ticket-id="' +
        esc(child.id) + '">' + typeIcon(child.kind) + (keyOf(child)
          ? '<span class="row-key">' + esc(keyOf(child)) + "</span>"
          : "") +
        '<span class="related-title">' + esc(child.title) + "</span>" +
        lozenge(child.status) + priorityIcon(child.priority) + "</a>"
      ).join("") + "</div>"
      : '<p class="lead">No direct child tickets in the loaded list.</p>';
    const commentMarkup = commentsHtml(commentPage);
    const statusValues = [
      ...new Set([...(boot.statuses || []), ticket.status]),
    ];
    const priorityValues = [
      ...new Set(
        ["low", "normal", "high", "urgent", ticket.priority].filter(Boolean),
      ),
    ];
    const editor =
      '<form class="edit-ticket" id="edit-ticket-form"><div class="form-field"><label for="edit-title">Title</label><input id="edit-title" name="title" required maxlength="300" value="' +
      esc(ticket.title) +
      '"></div><div class="form-field"><label for="edit-status">Status</label><select id="edit-status" name="status">' +
      statusValues.map((value) =>
        '<option value="' + esc(value) + '"' +
        (value === ticket.status ? " selected" : "") + ">" +
        esc(statusLabel(value)) + "</option>"
      ).join("") +
      '</select></div><div class="form-field"><label for="edit-priority">Priority</label><select id="edit-priority" name="priority">' +
      priorityValues.map((value) =>
        '<option value="' + esc(value) + '"' +
        (value === ticket.priority ? " selected" : "") + ">" +
        esc(priorityLabel(value)) + "</option>"
      ).join("") +
      '</select></div><div class="form-field"><label for="edit-kind">Type</label><select id="edit-kind" name="kind">' +
      ["task", "feature", "bug"].map((value) =>
        '<option value="' + value + '"' +
        (value === (ticket.kind || "task") ? " selected" : "") + ">" +
        esc(kindText(value)) + "</option>"
      ).join("") +
      '</select></div><div class="form-field"><label for="edit-description">Description</label><textarea id="edit-description" name="description">' +
      esc(ticket.description || "") +
      '</textarea></div><div class="form-field"><label for="edit-labels">Labels</label><input id="edit-labels" name="labels" value="' +
      esc((ticket.labels || []).join(", ")) +
      '" placeholder="Add tags separated by commas"><span class="ef-hint">Use checklist:name to attach reusable checks.</span></div><div id="edit-fields"></div><div class="save-state" id="edit-save-state" role="status" aria-live="polite">Changes save when you leave a field.</div></form>';
    byId("ticket-content").innerHTML =
      '<div class="detail-top"><button type="button" class="button button-small back-button" id="back-to-list">← Back to list</button><span class="detail-key-line" id="ticket-heading">' +
      typeIcon(ticket.kind) + '<span title="' + esc(ticket.id) + '">' +
      esc(keyOf(ticket) || ticket.id.slice(0, 8)) + "</span></span></div>" +
      parentHtml + editor +
      '<div class="issue-layout"><div class="issue-main"><div id="ticket-description" hidden></div><div id="ticket-fields"></div><section class="section ticket-plan" id="ticket-plan"><h2>Plan &amp; readiness</h2><p class="lead">Loading …</p></section><section class="section" id="ticket-checklist"><h2>Checklist</h2><p class="lead">Loading …</p></section><section class="section" id="ticket-relations"><h2>Relationships</h2><p class="lead">Loading …</p></section><section class="section" id="ticket-similar"><h2>Similar tickets</h2><p class="lead">Loading …</p></section><section class="section"><div class="section-heading"><h2>Child tickets (' +
      children.length +
      ')</h2><button type="button" class="button button-small" id="create-child">+ Child ticket</button> <button type="button" class="button button-small" id="scope-branch">Show only this branch in the list</button></div>' +
      childrenHtml +
      '</section><section class="section" id="comments-section"><h2>Comments (' +
      commentPage.total + ")</h2>" + commentMarkup +
      '<form class="comment-form" id="comment-form"><label for="comment-body" class="ef-hint">Write a comment</label><textarea id="comment-body" required></textarea><div class="comment-form-actions"><button class="button button-primary" type="submit" id="comment-submit">Comment</button><span class="form-status" id="comment-state" role="status" aria-live="polite"></span></div></form></section><details class="section context-packet" id="context-packet"><summary><h2>Agent context packet</h2><span class="lead">What <code>plantool context</code> gives an agent for this ticket</span></summary><div id="context-body"><p class="lead">Loading …</p></div></details></div><aside class="issue-side" aria-label="Details"><h2>Details</h2><dl><dt>Status</dt><dd>' +
      lozenge(ticket.status) + "</dd>" +
      (derived && treeItem
        ? "<dt>" + (treeItem.rollup === "blocked" ? "Readiness" : "Children") +
          "</dt><dd>" + (treeItem.rollup === "blocked"
            ? lozenge("blocked") + " waiting on a blocker"
            : lozenge(treeItem.rollup)) +
          "</dd>"
        : "") +
      "<dt>Assignee</dt><dd>" + avatarHtml(ticket.assignee?.agent) +
      (ticket.assignee ? esc(ticket.assignee.agent) : "Unassigned") +
      "</dd><dt>Priority</dt><dd>" + priorityIcon(ticket.priority) +
      esc(priorityLabel(ticket.priority)) + "</dd><dt>Type</dt><dd>" +
      typeIcon(ticket.kind) + esc(kindText(ticket.kind || "task")) +
      "</dd><dt>Labels</dt><dd>" +
      ((ticket.labels || []).length
        ? ticket.labels.map((l) =>
          '<span class="card-label">' + esc(l) + "</span>"
        ).join("")
        : "None") +
      "</dd><dt>Parent</dt><dd>" +
      (parent
        ? '<a href="' + ticketHref(parent) + '" data-ticket-id="' +
          esc(parent.id) + '">' + esc(keyOf(parent) || parent.title) + "</a>"
        : "None") +
      "</dd><dt>Created</dt><dd>" + esc(relTime(ticket.createdAt)) +
      "</dd><dt>Updated</dt><dd>" + esc(relTime(ticket.updatedAt)) +
      "</dd></dl></aside></div>";
  }
  function wireEditor(id: string, ticket: DetailTicket, valid: () => boolean) {
    const form = byId("edit-ticket-form");
    if (!(form instanceof HTMLFormElement)) {
      throw new Error("Missing ticket editor");
    }
    let timer = 0;
    const queue = () => {
      if (!valid() || !form.dataset.dirty) return;
      clearTimeout(timer);
      timer = Number(setTimeout(() => {
        if (valid() && form.isConnected && !form.dataset.saving) {
          form.requestSubmit();
        }
      }, 100));
    };
    form.addEventListener("input", (event) => {
      if (
        valid() && event.target instanceof Element &&
        event.target.matches("input,textarea")
      ) form.dataset.dirty = "true";
    });
    form.addEventListener("change", (event) => {
      if (
        valid() && event.target instanceof Element &&
        event.target.matches("select,input[type=checkbox]")
      ) {
        form.dataset.dirty = "true";
        queue();
      }
    });
    form.addEventListener("focusout", (event) => {
      if (
        event.target instanceof Element &&
        event.target.matches("input,textarea,select")
      ) queue();
    });
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (!valid() || form.dataset.saving) return;
      clearTimeout(timer);
      form.dataset.saving = "true";
      delete form.dataset.dirty;
      const status = byId("edit-save-state");
      status.textContent = "Saving changes …";
      let controls: (
        | HTMLInputElement
        | HTMLTextAreaElement
        | HTMLSelectElement
        | HTMLButtonElement
      )[] = [];
      try {
        const submitted: Record<string, unknown> = Object.fromEntries(
          new FormData(form),
        );
        submitted.labels = String(submitted.labels || "").split(",").map((x) =>
          x.trim()
        ).filter(Boolean);
        const extra = p.collectEditFields(form, ticket);
        if (
          typeof extra !== "object" || extra === null || Array.isArray(extra)
        ) throw new Error("Invalid editable fields");
        Object.assign(submitted, extra);
        // Prevent new keystrokes while the local save is running, without
        // discarding existing user edits or enabling already-disabled fields.
        controls = [
          ...form.querySelectorAll<
            | HTMLInputElement
            | HTMLTextAreaElement
            | HTMLSelectElement
            | HTMLButtonElement
          >("input,textarea,select,button"),
        ].filter((el) => !el.disabled);
        controls.forEach((el) => el.disabled = true);
        if (
          await save(id, ticket, submitted, { api, valid, decode }) && valid()
        ) {
          await loadTree();
          if (valid()) await openTicket(id);
        }
      } catch (error) {
        if (valid()) {
          if (code(error) === "CONFLICT") {
            status.innerHTML =
              'This ticket was changed elsewhere in the meantime. Your input is kept. <button type="button" class="button button-small" id="reload-ticket">Load current version</button>';
            doc.getElementById("reload-ticket")?.addEventListener(
              "click",
              () => {
                if (valid()) void openTicket(id);
              },
            );
          } else status.textContent = "Saving failed: " + message(error);
          form.dataset.dirty = "true";
        }
      } finally {
        controls.forEach((el) => el.disabled = false);
        delete form.dataset.saving;
      }
    });
  }
  async function openTicket(
    ref: string,
    {
      push = false,
      commentId = null,
      restore = null,
      keepFocus = false,
      roadmap = false,
    }: OpenOptions = {},
  ): Promise<void> {
    if (!ref || !state.projectId) return;
    let id = ref;
    const project = state.projectId,
      generation = state.projectGeneration,
      lookup = ++state.detailRequest;
    const sameProject = () =>
      project === state.projectId && generation === state.projectGeneration;
    if (!/^[0-9a-f]{8}-/i.test(id)) {
      const hit = state.items.find((x) =>
        keyOf(x).toLowerCase() === id.toLowerCase()
      );
      if (hit) id = hit.id;
      else {try {
          id =
            decode.ref(await api("/api/tickets/" + encodeURIComponent(id))).id;
        } catch { /* Show not found in detail. */ }}
    }
    if (!sameProject() || lookup !== state.detailRequest) return;
    const previousState = listState();
    if (push && state.view === "tickets") {
      p.history.replaceState({
        ...p.history.state,
        view: "tickets",
        listState: previousState,
      }, "");
    }
    if (push) {
      updateTicketUrl(id, commentId, "push", {
        listState: previousState,
        roadmap: roadmap || state.view === "roadmap",
        listRoute: state.view === "tickets",
      });
    }
    state.activeId = id;
    setView("tickets");
    byId("app-shell").dataset.mobileDetail = "true";
    if (restore) restoreListState(restore);
    expandTo(id);
    renderTree();
    byId("tree").querySelector('[aria-current="true"]')?.scrollIntoView({
      block: "nearest",
    });
    const sequence = ++state.detailRequest,
      valid = () =>
        sameProject() && state.activeId === id &&
        sequence === state.detailRequest;
    byId("ticket-content").innerHTML =
      '<div class="welcome-card"><p>Loading ticket …</p></div>';
    try {
      const versioned = decode.version(
        await api("/api/tickets/" + encodeURIComponent(id) + "/versioned"),
      );
      if (!valid()) return;
      const ticket = versioned.ticket;
      if (ticket.id !== id) throw new Error("Ticket response mismatch");
      const [parent, comments] = await Promise.all([
        ticket.parentId
          ? api("/api/tickets/" + encodeURIComponent(ticket.parentId)).then(
            decode.ref,
          ).catch(() => null)
          : Promise.resolve(null),
        api(
          "/api/tickets/" + encodeURIComponent(id) + "/comments?limit=20" +
            (commentId ? "&around=" + encodeURIComponent(commentId) : ""),
        ).catch(() => ({ items: [], total: 0, offset: 0, limit: 20 })),
      ]);
      if (!valid()) return;
      const commentPage = p.panelDecoders.comments(comments);
      renderDetail(id, ticket, parent, commentPage);
      wireEditor(id, ticket, valid);
      wireCommentForm(id, sequence);
      wireCommentPaging(id, sequence, commentPage);
      loadTicketFields(id, sequence);
      loadTicketPlan(id, sequence);
      loadChecklist(id, sequence);
      loadTicketRelations(id, sequence);
      loadSimilar(id, sequence);
      const context = byId("context-packet");
      context.addEventListener("toggle", () => {
        if (
          valid() && context instanceof HTMLDetailsElement && context.open &&
          !context.dataset.loaded
        ) {
          context.dataset.loaded = "1";
          loadContextPacket(id, sequence);
        }
      });
      byId("back-to-list").addEventListener("click", () => {
        if (valid()) showTicketList();
      });
      byId("create-child").addEventListener("click", () => {
        if (valid()) openCreateDialog(ticket);
      });
      byId("scope-branch").addEventListener("click", () => {
        if (valid()) {
          state.scopeId = id;
          state.filterLimit = 200;
          renderTree();
        }
      });
      byId("ticket-content").querySelectorAll<HTMLElement>("[data-ticket-id]")
        .forEach((link) =>
          link.addEventListener("click", (event) => {
            const target = link.dataset.ticketId;
            if (
              !valid() || !target || event.button !== 0 || event.metaKey ||
              event.ctrlKey || event.shiftKey || event.altKey
            ) return;
            event.preventDefault();
            void openTicket(target, { push: true });
          })
        );
      if (commentId) {
        requestAnimationFrame(() => {
          if (!valid()) return;
          const target = doc.getElementById("comment-" + commentId);
          if (target) {
            target.scrollIntoView({ block: "center" });
            target.tabIndex = -1;
            target.focus({ preventScroll: true });
          } else {doc.getElementById("comments-section")?.insertAdjacentHTML(
              "afterbegin",
              '<p class="form-status warning" role="status">The linked comment no longer exists on this ticket.</p>',
            );}
        });
      } else {
        byId("main").scrollTop = 0;
        if (push && !keepFocus) {
          const heading = doc.getElementById("ticket-heading");
          if (heading) {
            heading.tabIndex = -1;
            heading.focus({ preventScroll: true });
          }
        }
      }
      announce(
        "Opened " + (keyOf(ticket) ? keyOf(ticket) + " " : "") + ticket.title,
      );
      if (keepFocus && (!doc.activeElement || doc.activeElement === doc.body)) {
        const row = byId("tree").querySelector<HTMLElement>(
          '.ticket-row[data-ticket-id="' + CSS.escape(ticket.id) + '"]',
        );
        if (row) {
          byId("tree").querySelectorAll<HTMLElement>(".ticket-row").forEach(
            (r) => r.tabIndex = -1,
          );
          row.tabIndex = 0;
          row.focus({ preventScroll: true });
        }
      }
    } catch (error) {
      if (valid()) {
        byId("ticket-content").innerHTML = code(error) === "NOT_FOUND"
          ? '<div class="welcome-card"><h2>Ticket not found</h2><p>No ticket with this ID exists in .plan/. It may have been removed or the link is wrong.</p></div>'
          : '<div class="error-box" role="alert">The ticket could not be loaded: ' +
            esc(message(error)) + "</div>";
      }
    }
  }
  return { openTicket, editingTicket, renderDetail };
}
export function browserTicketDetailScript() {
  return [ticketDetailDecoders, saveTicketEdit, createTicketDetail].map((fn) =>
    fn.toString()
  ).join("\n");
}
