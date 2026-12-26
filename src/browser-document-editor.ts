/// <reference lib="dom" />
import type { BrowserBoot, BrowserInitialState } from "./browser-foundation.ts";
import type { DocumentKind } from "./document-api.ts";
import type {
  BrowserDocument,
  browserDocumentDecoders,
  createDocumentReader,
} from "./browser-documents.ts";
import type { renderMarkdown } from "./markdown.ts";
export interface DocumentDraft {
  mode: "create" | "edit";
  kind: DocumentKind;
  id: string | null;
  revision: string | null;
  links: string[];
  dirty: boolean;
  preview: boolean;
  leaveArmed: boolean;
  saving: boolean;
}
type EditorOptions = {
  mode: "create";
  kind?: DocumentKind;
  document?: undefined;
} | { mode: "edit"; kind: DocumentKind; document: BrowserDocument };
type Reader = ReturnType<typeof createDocumentReader>;
interface EditorPorts {
  api(path: string, options?: RequestInit): Promise<unknown>;
  esc(v: unknown): string;
  statusLabel(v: unknown): string;
  renderMarkdown: typeof renderMarkdown;
  loadDocuments: Reader["loadDocuments"];
  renderDocumentList: Reader["renderDocumentList"];
  showDocument: Reader["showDocument"];
  updateDocumentUrl: Reader["updateDocumentUrl"];
  resolveEntity: Reader["resolveEntity"];
  docKindLabel: Reader["docKindLabel"];
}
export function createDocumentEditor(
  state: BrowserInitialState,
  boot: BrowserBoot,
  doc: Document,
  p: EditorPorts,
  decode: ReturnType<typeof browserDocumentDecoders>,
) {
  const {
    api,
    esc,
    statusLabel,
    renderMarkdown,
    loadDocuments,
    renderDocumentList,
    showDocument,
    updateDocumentUrl,
    resolveEntity,
    docKindLabel,
  } = p;
  function byId(id: string) {
    const el = doc.getElementById(id);
    if (!el) throw new Error("Missing UI element: " + id);
    return el;
  }
  function control(id: string) {
    const el = byId(id);
    if (
      el instanceof HTMLInputElement || el instanceof HTMLSelectElement ||
      el instanceof HTMLTextAreaElement
    ) return el;
    throw new Error("Invalid document control: " + id);
  }
  function currentScope() {
    const project = state.projectId, generation = state.projectGeneration;
    return () =>
      project !== null && state.projectId === project &&
      state.projectGeneration === generation;
  }
  function message(error: unknown) {
    return error instanceof Error ? error.message : String(error);
  }
  function confirmLeaveDraft() {
    const d = state.docDraft;
    if (!d) return true;
    const status = doc.getElementById("doc-form-status");
    if (d.saving) {
      if (status) {
        status.className = "form-status warning";
        status.textContent = "A save is in progress. Wait for it to finish.";
      }
      return false;
    }
    if (!d.dirty) {
      state.docDraft = null;
      return true;
    }
    if (d.leaveArmed) {
      state.docDraft = null;
      return true;
    }
    d.leaveArmed = true;
    if (status) {
      status.className = "form-status warning";
      status.textContent =
        "You have unsaved changes. Click again to discard them, or save first.";
    }
    return false;
  }
  function entityOptions() {
    return [
      ...state.items.map((t) => ({ id: t.id, label: t.title, type: "ticket" })),
      ...state.documents.map((d) => ({
        id: d.id,
        label: d.title,
        type: docKindLabel(d.kind).toLowerCase(),
      })),
    ];
  }
  function openDocumentEditor({ mode, kind, document }: EditorOptions) {
    const scope = currentScope();
    if (!scope() || state.view !== "documents") return;
    if (mode === "edit" && (!document?.id || !document.revision)) {
      throw new Error("Missing document revision");
    }
    const reader = byId("doc-reader"),
      draft: DocumentDraft = {
        mode,
        kind: kind || "goals",
        id: document?.id || null,
        revision: document?.revision || null,
        links: [...(document?.links || [])],
        dirty: false,
        preview: false,
        leaveArmed: false,
        saving: false,
      };
    state.documentRequest++;
    state.docDraft = draft;
    const valid = () =>
      scope() && state.view === "documents" && state.docDraft === draft;
    const statuses = [
        ...new Set([...(boot.statuses || []), document?.status || "todo"]),
      ],
      options = entityOptions();
    reader.innerHTML =
      '<form class="doc-form" id="doc-form" novalidate><p class="eyebrow">' +
      (mode === "create"
        ? "New planning document"
        : "Edit " + esc(docKindLabel(draft.kind).toLowerCase())) +
      "</p>" +
      (mode === "create"
        ? '<div class="form-field"><label for="doc-form-kind">Type</label><select id="doc-form-kind"><option value="goals">Goal</option><option value="plans">Plan</option><option value="decisions">Decision</option></select></div>'
        : "") +
      '<div class="form-field"><label for="doc-form-title">Title</label><input id="doc-form-title" required value="' +
      esc(document?.title || "") +
      '"></div><div class="form-field"><label for="doc-form-state">Status</label><select id="doc-form-state">' +
      statuses.map((s) =>
        '<option value="' + esc(s) + '"' +
        (s === (document?.status || "todo") ? " selected" : "") + ">" +
        esc(statusLabel(s)) + "</option>"
      ).join("") +
      '</select></div><div class="form-field"><div class="doc-form-tabs" role="group" aria-label="Body editor mode"><span class="doc-form-label" id="doc-form-body-label">Body (Markdown)</span><button type="button" class="button button-small" id="doc-form-write" aria-pressed="true">Write</button><button type="button" class="button button-small" id="doc-form-preview" aria-pressed="false">Preview</button></div><textarea id="doc-form-body" aria-labelledby="doc-form-body-label" rows="12">' +
      esc(document?.body || "") +
      '</textarea><div class="md doc-form-preview-box" id="doc-form-preview-box" hidden></div></div><fieldset class="doc-form-links"><legend>Linked tickets and documents</legend><ul id="doc-form-link-list"></ul><div class="doc-form-add"><input id="doc-form-link-input" list="doc-form-link-options" placeholder="Search tickets and documents to link" aria-label="Add a link"><datalist id="doc-form-link-options">' +
      options.map((o) =>
        '<option value="' + esc(o.id) + '" label="' +
        esc(o.label + " · " + o.type) + '"></option>'
      ).join("") +
      '</datalist><button type="button" class="button button-small" id="doc-form-link-add">Add link</button></div></fieldset><p class="form-status" id="doc-form-status" role="status" aria-live="polite"></p><div class="form-actions"><button class="button button-primary" type="submit" id="doc-form-save">' +
      (mode === "create" ? "Create document" : "Save changes") +
      '</button><button class="button" type="button" id="doc-form-cancel">Cancel</button></div></form>';
    if (mode === "create") control("doc-form-kind").value = draft.kind;
    const form = byId("doc-form"), status = byId("doc-form-status");
    function markDirty() {
      if (!valid() || draft.saving) return;
      draft.dirty = true;
      draft.leaveArmed = false;
      byId("doc-form-cancel").textContent = "Cancel";
    }
    function renderLinks() {
      const counts = new Map<string, number>(),
        seen = new Map<string, number>();
      for (const id of draft.links) counts.set(id, (counts.get(id) || 0) + 1);
      const list = byId("doc-form-link-list");
      list.innerHTML = draft.links.length
        ? draft.links.map((id, index) => {
          const hit = resolveEntity(id), n = (seen.get(id) || 0) + 1;
          seen.set(id, n);
          const dup = (counts.get(id) || 0) > 1 && n > 1;
          return '<li class="doc-form-link' + (dup ? " is-duplicate" : "") +
            '"><span>' + (hit
              ? esc(hit.label) + ' <span class="md-type">' + esc(hit.type) +
                "</span>"
              : '<span class="md-missing">Missing reference ' + esc(id) +
                "</span>") +
            (dup ? ' <span class="badge-warning">duplicate</span>' : "") +
            '</span><button type="button" class="button button-small" data-remove-link="' +
            index + '" aria-label="Remove link ' + esc(hit ? hit.label : id) +
            (dup ? " (duplicate)" : "") + '">Remove</button></li>';
        }).join("")
        : '<li class="lead">No links yet.</li>';
      list.querySelectorAll<HTMLElement>("[data-remove-link]").forEach((b) =>
        b.addEventListener("click", () => {
          const index = Number(b.dataset.removeLink);
          if (
            !valid() || draft.saving || !Number.isSafeInteger(index) ||
            index < 0 || index >= draft.links.length
          ) return;
          draft.links.splice(index, 1);
          markDirty();
          renderLinks();
          control("doc-form-link-input").focus();
        })
      );
    }
    renderLinks();
    form.querySelectorAll<HTMLElement>("input,textarea,select").forEach(
      (el) => {
        for (const event of ["input", "change"]) {
          el.addEventListener(event, () => {
            if (el.id !== "doc-form-link-input") {
              markDirty();
            }
          });
        }
      },
    );
    function setPreview(on: boolean) {
      if (!valid()) return;
      draft.preview = on;
      byId("doc-form-write").setAttribute("aria-pressed", String(!on));
      byId("doc-form-preview").setAttribute("aria-pressed", String(on));
      control("doc-form-body").hidden = on;
      const box = byId("doc-form-preview-box");
      box.hidden = !on;
      if (on) {
        const body = control("doc-form-body").value;
        box.innerHTML = body.trim()
          ? renderMarkdown(body, { resolve: resolveEntity, headingOffset: 2 })
          : '<p class="lead">Nothing to preview yet.</p>';
      }
    }
    byId("doc-form-write").addEventListener("click", () => {
      setPreview(false);
      if (valid()) control("doc-form-body").focus();
    });
    byId("doc-form-preview").addEventListener("click", () => setPreview(true));
    function addLink() {
      if (!valid() || draft.saving) return;
      const input = control("doc-form-link-input"),
        raw = input.value.trim(),
        matches = options.filter((o) =>
          o.label.toLocaleLowerCase() === raw.toLocaleLowerCase()
        ),
        match = options.find((o) => o.id === raw) ||
          (matches.length === 1 ? matches[0] : undefined);
      status.className = "form-status";
      if (!raw) return;
      if (!match) {
        status.className = "form-status error";
        status.textContent = matches.length > 1
          ? "More than one item matches. Pick a specific ID from the suggestions."
          : "No ticket or document matches “" + raw +
            "”. Pick one from the suggestions.";
        return;
      }
      if (match.id === draft.id) {
        status.className = "form-status error";
        status.textContent = "A document cannot link to itself.";
        return;
      }
      if (draft.links.includes(match.id)) {
        status.className = "form-status warning";
        status.textContent = "“" + match.label + "” is already linked.";
        return;
      }
      draft.links.push(match.id);
      input.value = "";
      markDirty();
      renderLinks();
      status.textContent = "Linked “" + match.label + "”.";
    }
    byId("doc-form-link-add").addEventListener("click", addLink);
    control("doc-form-link-input").addEventListener("keydown", (event) => {
      if (event instanceof KeyboardEvent && event.key === "Enter") {
        event.preventDefault();
        addLink();
      }
    });
    byId("doc-form-cancel").addEventListener("click", () => {
      if (!valid()) return;
      if (draft.saving) return;
      if (draft.dirty && !draft.leaveArmed) {
        draft.leaveArmed = true;
        byId("doc-form-cancel").textContent = "Discard changes";
        status.className = "form-status warning";
        status.textContent =
          "You have unsaved changes. Click “Discard changes” to drop them.";
        return;
      }
      state.docDraft = null;
      if (draft.id) void showDocument(draft.id);
      else {reader.innerHTML =
          '<p class="lead">Select a document from the list.</p>';}
    });
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (!valid() || draft.saving) return;
      const title = control("doc-form-title").value.trim();
      if (!title) {
        status.className = "form-status error";
        status.textContent = "A title is required.";
        control("doc-form-title").focus();
        return;
      }
      const kindValue = draft.mode === "create"
        ? control("doc-form-kind").value
        : draft.kind;
      if (
        kindValue !== "goals" && kindValue !== "plans" &&
        kindValue !== "decisions"
      ) {
        status.className = "form-status error";
        status.textContent = "Invalid document kind.";
        return;
      }
      const payload = {
        title,
        status: control("doc-form-state").value,
        body: control("doc-form-body").value,
        links: [...draft.links],
      };
      if (!payload.status) {
        status.textContent = "Select a status.";
        return;
      }
      if (draft.mode === "edit" && (!draft.id || !draft.revision)) {
        status.textContent = "Reload the document to get its current revision.";
        return;
      }
      draft.saving = true;
      status.className = "form-status";
      status.textContent = "Saving …";
      const controls = [
        ...form.querySelectorAll<
          | HTMLInputElement
          | HTMLTextAreaElement
          | HTMLSelectElement
          | HTMLButtonElement
        >("input,textarea,select,button"),
      ].filter((el) => !el.disabled);
      controls.forEach((el) => el.disabled = true);
      try {
        const path = "/api/documents/" + encodeURIComponent(kindValue) +
          (draft.mode === "edit" ? "/" + encodeURIComponent(draft.id!) : "");
        const raw = await api(path, {
          method: draft.mode === "edit" ? "PATCH" : "POST",
          body: JSON.stringify(
            draft.mode === "edit"
              ? { ...payload, expectedRevision: draft.revision }
              : payload,
          ),
        });
        if (!valid()) return;
        const saved = decode.document(raw);
        if (draft.mode === "edit" && saved.id !== draft.id) {
          throw new Error("Document response mismatch");
        }
        state.docDraft = null;
        state.documentCache.set(saved.id, saved);
        const meta = state.documents.find((d) => d.id === saved.id);
        // Cache only typed metadata on the list, retaining the canonical body separately.
        const entry: import("./browser-documents.ts").BrowserDocumentMeta = {
          schemaVersion: 1 as const,
          id: saved.id,
          title: saved.title,
          status: saved.status,
          links: saved.links,
          createdAt: saved.createdAt,
          updatedAt: saved.updatedAt,
          kind: kindValue,
        };
        if (meta) Object.assign(meta, entry);
        else state.documents.push(entry);
        renderDocumentList();
        await showDocument(saved.id, { push: draft.mode === "create" });
        if (
          scope() && state.view === "documents" &&
          state.currentDocumentId === saved.id && !state.docDraft
        ) {
          reader.querySelector(".doc-reader-head")?.insertAdjacentHTML(
            "afterend",
            '<p class="form-status success" role="status">' +
              (saved.changed === false ? "No changes to save." : "Saved.") +
              "</p>",
          );
        }
      } catch (error) {
        if (valid()) {
          draft.dirty = true;
          draft.leaveArmed = false;
          if (
            typeof error === "object" && error !== null && "code" in error &&
            error.code === "CONFLICT"
          ) {
            status.className = "form-status error";
            status.innerHTML =
              'This document was changed elsewhere since you opened it. Your draft is kept below. <button type="button" class="button button-small" id="doc-form-reload">Load current version (discards your draft)</button>';
            doc.getElementById("doc-form-reload")?.addEventListener(
              "click",
              () => {
                if (valid() && draft.id && !draft.saving) {
                  state.docDraft = null;
                  state.documentCache.delete(draft.id);
                  void showDocument(draft.id);
                }
              },
            );
          } else {
            status.className = "form-status error";
            status.textContent = (draft.mode === "create"
              ? "The document could not be created: "
              : "Saving failed: ") + message(error);
          }
        }
      } finally {
        draft.saving = false;
        controls.forEach((el) => el.disabled = false);
      }
    });
    control("doc-form-title").focus();
  }
  function installDocumentEditor(win: Pick<Window, "addEventListener">) {
    byId("doc-create").addEventListener("click", async () => {
      if (!confirmLeaveDraft()) return;
      const scope = currentScope(), sequence = state.documentRequest;
      if (
        !await loadDocuments() || !scope() || state.view !== "documents" ||
        sequence !== state.documentRequest
      ) return;
      state.currentDocumentId = null;
      renderDocumentList();
      openDocumentEditor({ mode: "create", kind: "goals" });
    });
    win.addEventListener("beforeunload", (event) => {
      if (state.docDraft?.dirty || state.docDraft?.saving) {
        event.preventDefault();
        (event as BeforeUnloadEvent).returnValue = "";
      }
    });
  }
  return { openDocumentEditor, confirmLeaveDraft, installDocumentEditor };
}
export function browserDocumentEditorScript() {
  return createDocumentEditor.toString();
}
