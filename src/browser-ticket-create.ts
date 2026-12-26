/// <reference lib="dom" />
import type { BrowserInitialState } from "./browser-foundation.ts";
import type { Priority, TicketKind } from "./planning-types.ts";
import type { ticketDetailDecoders } from "./browser-ticket-detail.ts";

export interface CreateDraft {
  title: string;
  kind: TicketKind;
  priority: Priority;
  description: string;
  labels: string[];
  requestKey: string;
  parentId?: string;
}
interface CreateTemplate {
  template: string;
  expects: { field: string; label: string; hint: string; optional: boolean }[];
}
export function browserCreateDecoders() {
  const obj = (v: unknown): v is Record<string, unknown> =>
    typeof v === "object" && v !== null && !Array.isArray(v);
  const str = (v: unknown): v is string => typeof v === "string";
  function draft(v: unknown): CreateDraft {
    if (
      !obj(v) || !str(v.title) || !v.title.trim() || v.title.length > 300 ||
      !str(v.kind) || !["task", "feature", "bug"].includes(v.kind) ||
      !str(v.priority) ||
      !["low", "normal", "high", "urgent"].includes(v.priority) ||
      !str(v.description) || !Array.isArray(v.labels) || !v.labels.every(str) ||
      !str(v.requestKey) || !/^[a-zA-Z0-9._:-]{16,128}$/.test(v.requestKey) ||
      !(v.parentId === undefined || v.parentId === null || str(v.parentId))
    ) throw new Error("Invalid ticket draft");
    return {
      title: v.title,
      kind: v.kind as TicketKind,
      priority: v.priority as Priority,
      description: v.description,
      labels: v.labels,
      requestKey: v.requestKey,
      ...(str(v.parentId) ? { parentId: v.parentId } : {}),
    };
  }
  function template(v: unknown): CreateTemplate {
    if (!obj(v) || !str(v.template) || !Array.isArray(v.expects)) {
      throw new Error("Invalid ticket template");
    }
    const expects = v.expects.map((x) => {
      if (
        !obj(x) || !str(x.field) || !str(x.label) || !str(x.hint) ||
        typeof x.optional !== "boolean"
      ) throw new Error("Invalid expected field");
      return {
        field: x.field,
        label: x.label,
        hint: x.hint,
        optional: x.optional,
      };
    });
    return { template: v.template, expects };
  }
  return { draft, template };
}
interface CreatePorts {
  api(path: string, options?: RequestInit): Promise<unknown>;
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem">;
  uuid(): string;
  loadTree(): Promise<unknown>;
  openTicket(id: string, options: { push: true }): Promise<unknown>;
  ref: ReturnType<typeof ticketDetailDecoders>["ref"];
}
export function createTicketDialog(
  state: BrowserInitialState,
  doc: Document,
  p: CreatePorts,
  decode: ReturnType<typeof browserCreateDecoders>,
) {
  let serial = 0, templateRequest = 0;
  let opened: {
    project: string;
    generation: number;
    serial: number;
    key: string;
    parent: string | null;
    restored: boolean;
    template: string;
    legacyKey?: string;
  } | null = null;
  function byId(id: string) {
    const el = doc.getElementById(id);
    if (!el) throw new Error("Missing UI element: " + id);
    return el;
  }
  function form() {
    const el = byId("create-form");
    if (!(el instanceof HTMLFormElement)) {
      throw new Error("Invalid create form");
    }
    return el;
  }
  function dialog() {
    const el = byId("create-dialog");
    if (!(el instanceof HTMLDialogElement)) {
      throw new Error("Invalid create dialog");
    }
    return el;
  }
  function field(id: string) {
    const el = byId(id);
    if (
      el instanceof HTMLInputElement || el instanceof HTMLSelectElement ||
      el instanceof HTMLTextAreaElement
    ) return el;
    throw new Error("Invalid create control: " + id);
  }
  function valid(context: NonNullable<typeof opened>) {
    return opened === context && state.projectId === context.project &&
      state.projectGeneration === context.generation &&
      serial === context.serial;
  }
  function error(text: string) {
    const el = byId("create-error");
    el.textContent = text;
    el.hidden = false;
  }
  function closeCreateDialog() {
    opened = null;
    serial++;
    templateRequest++;
    state.createParentId = null;
    if (dialog().open) dialog().close();
  }
  function readDraft(key: string, parent: string | null) {
    try {
      const raw = p.storage.getItem(key);
      if (!raw) return null;
      const draft = decode.draft(JSON.parse(raw));
      return (draft.parentId || null) === parent ? draft : null;
    } catch {
      return null;
    }
  }
  async function showCreateExpectations() {
    const context = opened;
    if (!context || !valid(context)) return;
    const kind = field("new-kind").value,
      mine = ++templateRequest,
      box = byId("create-expects"),
      area = field("new-description");
    if (!(area instanceof HTMLTextAreaElement)) return;
    try {
      const raw = await p.api("/api/blueprints/" + encodeURIComponent(kind));
      if (
        !valid(context) || mine !== templateRequest ||
        field("new-kind").value !== kind
      ) return;
      const bp = decode.template(raw),
        need = bp.expects.filter((e) =>
          !e.optional && e.field !== "description"
        ).map((e) => e.label);
      box.textContent = need.length
        ? "Also expected of a " + kind + ": " + need.join(", ") +
          ". Add them with Edit after creating."
        : "";
      area.placeholder = bp.expects.find((e) =>
        e.field === "description"
      )?.hint || "";
      // Do not change the stored request payload of an uncertain submission.
      if (
        !context.restored &&
        (!area.value.trim() || area.value === context.template)
      ) area.value = bp.template;
      context.template = bp.template;
    } catch {
      if (valid(context) && mine === templateRequest) box.textContent = "";
    }
  }
  function openCreateDialog(
    parentTicket: { id: string; title: string } | null = null,
  ) {
    if (!state.projectId || dialog().open) return;
    const parent = parentTicket?.id || null,
      legacyKey = "plantool-create:" + state.projectId,
      key = legacyKey + ":" + (parent ? encodeURIComponent(parent) : "root");
    const direct = readDraft(key, parent),
      legacy = direct ? null : readDraft(legacyKey, parent),
      draft = direct || legacy;
    opened = {
      project: state.projectId,
      generation: state.projectGeneration,
      serial: ++serial,
      key,
      parent,
      restored: !!draft,
      template: "",
      ...(legacy ? { legacyKey } : {}),
    };
    state.createParentId = parent;
    form().reset();
    if (draft) {
      field("new-title").value = draft.title;
      field("new-kind").value = draft.kind;
      field("new-priority").value = draft.priority;
      field("new-description").value = draft.description;
      field("new-labels").value = draft.labels.join(", ");
    }
    field("new-request-key").value = draft?.requestKey || p.uuid();
    byId("create-title").textContent = parent
      ? "Create child ticket"
      : "Create";
    byId("create-project").textContent = state.project
      ? "Project: " + state.project.name + " (" + state.project.key + ")"
      : "";
    byId("create-parent-context").textContent = parent
      ? "Will be created under: " +
        (parentTicket?.title || "the selected parent ticket")
      : "";
    byId("create-parent-context").hidden = !parent;
    byId("create-error").hidden = true;
    byId("create-expects").textContent = "";
    dialog().showModal();
    field("new-title").focus();
    void showCreateExpectations();
  }
  async function submitCreate() {
    const context = opened;
    if (!context || !valid(context)) {
      closeCreateDialog();
      return;
    }
    const f = form(),
      submit = f.querySelector<HTMLButtonElement>('[type="submit"]');
    if (!submit || submit.disabled) return;
    submit.disabled = true;
    byId("create-error").hidden = true;
    const controls = [
      ...f.querySelectorAll<
        | HTMLInputElement
        | HTMLSelectElement
        | HTMLTextAreaElement
        | HTMLButtonElement
      >("input,select,textarea,button"),
    ].filter((el) => !el.disabled);
    try {
      const data = decode.draft({
        title: field("new-title").value,
        kind: field("new-kind").value,
        priority: field("new-priority").value,
        description: field("new-description").value,
        labels: field("new-labels").value.split(",").map((x) => x.trim())
          .filter(Boolean),
        requestKey: field("new-request-key").value,
        ...(context.parent ? { parentId: context.parent } : {}),
      });
      const saved = JSON.stringify(data);
      p.storage.setItem(context.key, saved);
      context.restored = true;
      // Persist the exact attempted payload before the request. Replays use the same key.
      controls.forEach((el) => el.disabled = true);
      const ticket = p.ref(
        await p.api("/api/tickets", { method: "POST", body: saved }),
      );
      if (p.storage.getItem(context.key) === saved) {
        p.storage.removeItem(context.key);
      }
      if (context.legacyKey) {
        const old = readDraft(context.legacyKey, context.parent);
        if (old?.requestKey === data.requestKey) {
          p.storage.removeItem(context.legacyKey);
        }
      }
      if (!valid(context)) return;
      form().reset();
      closeCreateDialog();
      const detail = state.detailRequest, view = state.view;
      await p.loadTree();
      if (
        state.projectId === context.project &&
        state.projectGeneration === context.generation &&
        state.detailRequest === detail && state.view === view && !opened
      ) await p.openTicket(ticket.id, { push: true });
    } catch (e) {
      if (valid(context)) {
        error(
          "The ticket could not be created: " +
            (e instanceof Error ? e.message : String(e)),
        );
      }
    } finally {
      controls.forEach((el) => el.disabled = false);
      submit.disabled = false;
    }
  }
  function installCreate() {
    byId("create-root").addEventListener("click", () => openCreateDialog());
    byId("overview-create").addEventListener("click", () => openCreateDialog());
    byId("create-cancel").addEventListener("click", closeCreateDialog);
    dialog().addEventListener("close", () => {
      if (!dialog().open) {
        opened = null;
        state.createParentId = null;
        serial++;
        templateRequest++;
      }
    });
    field("new-kind").addEventListener(
      "change",
      () => void showCreateExpectations(),
    );
    const change = (e: Event) => {
      if (
        opened && valid(opened) && opened.restored &&
        e.target instanceof Element &&
        (e.target instanceof HTMLInputElement ||
          e.target instanceof HTMLSelectElement ||
          e.target instanceof HTMLTextAreaElement) &&
        e.target.name && e.target.name !== "requestKey"
      ) {
        field("new-request-key").value = p.uuid();
        opened.restored = false;
      }
    };
    form().addEventListener("input", change);
    form().addEventListener("change", change);
    form().addEventListener("submit", (event) => {
      event.preventDefault();
      return submitCreate();
    });
  }
  return {
    openCreateDialog,
    closeCreateDialog,
    showCreateExpectations,
    submitCreate,
    installCreate,
  };
}
export function browserTicketCreateScript() {
  return [browserCreateDecoders, createTicketDialog].map((fn) => fn.toString())
    .join("\n");
}
