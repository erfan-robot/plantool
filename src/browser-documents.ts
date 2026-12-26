/// <reference lib="dom" />
import type { AppPath, BrowserInitialState } from "./browser-foundation.ts";
import type {
  DocumentKind,
  DocumentMetadata,
  PlanningDocument,
} from "./document-api.ts";
import type { MarkdownReference, renderMarkdown } from "./markdown.ts";
import type { AppView } from "./ui.ts";
export interface BrowserDocumentMeta extends DocumentMetadata {
  kind: DocumentKind;
}
export interface BrowserDocument extends PlanningDocument {
  revision: string;
  changed?: boolean;
}
export function browserDocumentDecoders() {
  const obj = (v: unknown): v is Record<string, unknown> =>
    typeof v === "object" && v !== null && !Array.isArray(v);
  const str = (v: unknown): v is string => typeof v === "string";
  const num = (v: unknown): v is number =>
    typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
  const metadata = (v: unknown): v is DocumentMetadata =>
    obj(v) && v.schemaVersion === 1 && str(v.id) && str(v.title) &&
    str(v.status) && str(v.createdAt) && str(v.updatedAt) &&
    (v.links === undefined || (Array.isArray(v.links) && v.links.every(str)));
  function page(v: unknown) {
    if (
      !obj(v) || !Array.isArray(v.items) || !v.items.every(metadata) ||
      !num(v.total) || !num(v.offset) || !num(v.limit)
    ) throw new Error("Invalid document list page");
    return { items: v.items, total: v.total, offset: v.offset, limit: v.limit };
  }
  function document(v: unknown): BrowserDocument {
    if (
      !metadata(v) || !str(v.body) || !str(v.revision) || !v.revision ||
      (v.changed !== undefined && typeof v.changed !== "boolean")
    ) throw new Error("Invalid document or revision");
    return {
      ...v,
      body: v.body,
      revision: v.revision,
      ...(typeof v.changed === "boolean" ? { changed: v.changed } : {}),
    };
  }
  return { page, document, metadata };
}
interface DocumentPorts {
  api(path: string, options?: RequestInit): Promise<unknown>;
  esc(v: unknown): string;
  statusLabel(v: unknown): string;
  appPath: AppPath;
  history: Pick<History, "pushState" | "replaceState">;
  renderMarkdown: typeof renderMarkdown;
  findTicket(id: string): { title: string } | undefined;
  openTicket(id: string, options: { push: true }): Promise<unknown>;
  confirmLeaveDraft(): boolean;
  openDocumentEditor(
    options: { mode: "edit"; kind: DocumentKind; document: BrowserDocument },
  ): void;
  setView(view: AppView): void;
}
export function createDocumentReader(
  state: BrowserInitialState,
  doc: Document,
  p: DocumentPorts,
  decode: ReturnType<typeof browserDocumentDecoders>,
) {
  const { api, esc, statusLabel, appPath } = p,
    kinds: DocumentKind[] = ["goals", "plans", "decisions"];
  let listRequest = 0,
    ongoing:
      | { generation: number; project: string; promise: Promise<boolean> }
      | null = null;
  function byId(id: string) {
    const el = doc.getElementById(id);
    if (!el) throw new Error("Missing UI element: " + id);
    return el;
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
  function docKindLabel(kind: string) {
    const labels: Record<string, string> = {
      goals: "Goal",
      plans: "Plan",
      decisions: "Decision",
      goal: "Goal",
      plan: "Plan",
      decision: "Decision",
    };
    return Object.hasOwn(labels, kind) ? labels[kind] : "Document";
  }
  function resolveEntity(id: string): MarkdownReference | null {
    const ticket = p.findTicket(id);
    if (ticket) {
      return {
        href: appPath(state.projectId, "ticket", id),
        label: ticket.title,
        type: "ticket",
      };
    }
    const document = state.documents.find((d) => d.id === id);
    return document
      ? {
        href: appPath(state.projectId, "document", id),
        label: document.title,
        type: docKindLabel(document.kind).toLowerCase(),
      }
      : null;
  }
  function updateDocumentUrl(id: string | null, mode: "push" | "replace") {
    const path = id
        ? appPath(state.projectId, "document", id)
        : appPath(state.projectId, "documents"),
      entry = { view: "documents", documentId: id || null };
    if (mode === "push") p.history.pushState(entry, "", path);
    else p.history.replaceState(entry, "", path);
  }
  function renderDocumentList() {
    const scope = currentScope(),
      list = byId("doc-list"),
      names: Record<DocumentKind, [string, string]> = {
        goals: ["Goals", "No goals yet."],
        plans: ["Plans", "No plans yet."],
        decisions: ["Decisions", "No decisions yet."],
      };
    list.innerHTML = kinds.map((kind) => {
      const docs = state.documents.filter((d) => d.kind === kind);
      return '<section class="doc-group" aria-labelledby="doc-group-' + kind +
        '"><h3 class="doc-group-title" id="doc-group-' + kind + '">' +
        names[kind][0] + ' <span class="count">' + docs.length +
        "</span></h3>" + (docs.length
          ? docs.map((d) =>
            '<button class="doc-link" type="button" data-document-id="' +
            esc(d.id) + '" data-document-kind="' + esc(kind) +
            '" aria-current="' + String(d.id === state.currentDocumentId) +
            '"><span class="doc-kind">' + esc(docKindLabel(kind)) + " · " +
            esc(statusLabel(d.status)) + (d.links?.length
              ? " · " + d.links.length + " link" +
                (d.links.length === 1 ? "" : "s")
              : "") +
            "</span>" + esc(d.title) + "</button>"
          ).join("")
          : '<p class="empty-list">' + names[kind][1] + "</p>") +
        "</section>";
    }).join("");
    list.querySelectorAll<HTMLElement>("[data-document-id]").forEach((button) =>
      button.addEventListener("click", () => {
        const id = button.dataset.documentId;
        if (scope() && id && p.confirmLeaveDraft()) {
          void showDocument(id, { push: true });
        }
      })
    );
  }
  function loadDocuments({ force = false } = {}): Promise<boolean> {
    const scope = currentScope(),
      project = state.projectId,
      generation = state.projectGeneration;
    if (!scope() || !project) return Promise.resolve(false);
    if (!force && state.documentsLoaded) return Promise.resolve(true);
    if (
      !force && ongoing?.generation === generation &&
      ongoing.project === project
    ) return ongoing.promise;
    const mine = ++listRequest,
      valid = () => scope() && mine === listRequest,
      list = byId("doc-list");
    list.innerHTML = '<p class="lead">Loading documents …</p>';
    const promise = (async () => {
      try {
        const groups = await Promise.all(kinds.map(async (kind) => {
          const items: BrowserDocumentMeta[] = [], seen = new Set<string>();
          for (let offset = 0;;) {
            if (!valid()) return items;
            const raw = await api(
              "/api/documents?kind=" + kind + "&limit=500&offset=" + offset,
            );
            if (!valid()) return items;
            const page = decode.page(raw);
            if (page.offset !== offset) {
              throw new Error("Document page offset mismatch");
            }
            for (const d of page.items) {
              if (seen.has(d.id)) {
                throw new Error("Document list changed while loading; retry.");
              }
              seen.add(d.id);
              items.push({ ...d, kind });
            }
            offset += page.items.length;
            if (offset >= page.total) return items;
            if (!page.items.length) {
              throw new Error("Document list changed while loading; retry.");
            }
          }
        }));
        if (!valid()) return false;
        state.documents = groups.flat();
        state.documentsLoaded = true;
        renderDocumentList();
        return true;
      } catch (error) {
        if (valid()) {
          state.documentsLoaded = false;
          list.innerHTML =
            '<p class="error-box" role="alert">Documents could not be loaded: ' +
            esc(message(error)) + "</p>";
        }
        return false;
      } finally {
        if (mine === listRequest) ongoing = null;
      }
    })();
    ongoing = { generation, project, promise };
    return promise;
  }
  function wireInternalLinks(
    host: HTMLElement,
    valid: () => boolean = currentScope(),
  ) {
    host.querySelectorAll<HTMLElement>("a[data-internal-id]").forEach((link) =>
      link.addEventListener("click", (event) => {
        const id = link.dataset.internalId;
        if (
          !valid() || !id || event.button !== 0 || event.metaKey ||
          event.ctrlKey || event.shiftKey || event.altKey
        ) return;
        event.preventDefault();
        if (!p.confirmLeaveDraft()) return;
        if (link.dataset.internalType === "ticket") {
          void p.openTicket(id, { push: true });
        } else void showDocument(id, { push: true });
      })
    );
  }
  async function showDocument(
    id: string,
    { push = false } = {},
  ): Promise<void> {
    const scope = currentScope();
    if (!scope() || !id) return;
    const request = ++state.documentRequest;
    state.docDraft = null;
    state.currentDocumentId = id;
    if (push) updateDocumentUrl(id, "push");
    const reader = byId("doc-reader"),
      meta = state.documents.find((d) => d.id === id);
    const valid = () =>
      scope() && request === state.documentRequest &&
      state.currentDocumentId === id && !state.docDraft;
    byId("doc-list").querySelectorAll<HTMLElement>("[data-document-id]")
      .forEach((button) =>
        button.setAttribute(
          "aria-current",
          String(button.dataset.documentId === id),
        )
      );
    reader.removeAttribute("aria-busy");
    if (!meta) {
      reader.innerHTML =
        '<p class="error-box" role="alert">This document no longer exists. Select another document from the list.</p>';
      return;
    }
    function render(d: BrowserDocument) {
      const links = (d.links || []).map((target) => {
        const hit = resolveEntity(target);
        return hit
          ? '<li><a class="md-internal" href="' + esc(hit.href) +
            '" data-internal-type="' + esc(hit.type) + '" data-internal-id="' +
            esc(target) + '">' + esc(hit.label) + ' <span class="md-type">' +
            esc(hit.type) + "</span></a></li>"
          : '<li><span class="md-missing">Missing reference ' + esc(target) +
            "</span></li>";
      }).join("");
      reader.innerHTML = '<div class="doc-reader-head"><p class="eyebrow">' +
        esc(docKindLabel(meta!.kind)) + " · " + esc(statusLabel(d.status)) +
        '</p><button class="button button-small" type="button" id="doc-edit">Edit</button></div><h2>' +
        esc(d.title) + '</h2><div class="md">' +
        (d.body.trim()
          ? p.renderMarkdown(d.body, {
            resolve: resolveEntity,
            headingOffset: 2,
          })
          : '<p class="lead">No content yet.</p>') +
        "</div>" +
        (links
          ? '<section class="doc-links" aria-labelledby="doc-links-title"><h3 id="doc-links-title">Linked tickets and documents</h3><ul>' +
            links + "</ul></section>"
          : "");
      wireInternalLinks(reader, valid);
      byId("doc-edit").addEventListener("click", () => {
        if (valid()) {
          p.openDocumentEditor({ mode: "edit", kind: meta!.kind, document: d });
        }
      });
    }
    const cached = state.documentCache.get(id);
    if (cached && cached.updatedAt === meta.updatedAt) {
      render(cached);
      return;
    }
    reader.setAttribute("aria-busy", "true");
    reader.innerHTML = '<p class="eyebrow">' + esc(docKindLabel(meta.kind)) +
      "</p><h2>" + esc(meta.title) +
      '</h2><p class="lead">Loading document …</p>';
    try {
      const raw = await api(
        "/api/documents/" + encodeURIComponent(meta.kind) + "/" +
          encodeURIComponent(id),
      );
      if (!valid()) return;
      const d = decode.document(raw);
      if (d.id !== id) throw new Error("Document response mismatch");
      state.documentCache.set(id, d);
      render(d);
    } catch (error) {
      if (valid()) {
        reader.innerHTML =
          typeof error === "object" && error !== null && "code" in error &&
            error.code === "NOT_FOUND"
            ? '<p class="error-box" role="alert">This document no longer exists. It may have been removed from .plan/.</p>'
            : '<p class="error-box" role="alert">The document could not be loaded: ' +
              esc(message(error)) + "</p>";
      }
    } finally {
      if (valid()) reader.removeAttribute("aria-busy");
    }
  }
  async function openDocumentView(id: string) {
    const scope = currentScope(),
      detail = state.detailRequest,
      view = state.view,
      selection = state.documentRequest;
    if (!scope() || !p.confirmLeaveDraft()) return;
    if (
      !await loadDocuments() || !scope() || state.detailRequest !== detail ||
      state.view !== view || state.documentRequest !== selection
    ) return;
    state.activeId = null;
    state.detailRequest++;
    p.setView("documents");
    if (id) await showDocument(id);
  }
  return {
    loadDocuments,
    renderDocumentList,
    resolveEntity,
    updateDocumentUrl,
    wireInternalLinks,
    docKindLabel,
    showDocument,
    openDocumentView,
  };
}
export function browserDocumentsScript() {
  return [browserDocumentDecoders, createDocumentReader].map((fn) =>
    fn.toString()
  ).join("\n");
}
