/// <reference lib="dom" />
import type { BrowserInitialState } from "./browser-foundation.ts";
import type { ProjectVersion, VersionParts } from "./server-context.ts";

export function decodeProjectVersion(raw: unknown): ProjectVersion {
  if (
    typeof raw !== "object" || raw === null || !("version" in raw) ||
    typeof raw.version !== "string" || !("parts" in raw)
  ) throw new Error("Invalid project version");
  const p = raw.parts;
  if (
    typeof p !== "object" || p === null || !("tree" in p) ||
    typeof p.tree !== "string" || !("documents" in p) ||
    typeof p.documents !== "string" || !("comments" in p) ||
    typeof p.comments !== "string" || !("config" in p) ||
    typeof p.config !== "string"
  ) throw new Error("Invalid project version parts");
  return {
    version: raw.version,
    parts: {
      tree: p.tree,
      documents: p.documents,
      comments: p.comments,
      config: p.config,
    },
  };
}
interface RefreshPorts {
  api(path: string): Promise<unknown>;
  loadTree(): Promise<unknown>;
  loadDocuments(options: { force: true }): Promise<unknown>;
  showDocument(id: string): Promise<unknown>;
  editingTicket(): boolean;
  hasTicket(id: string): boolean;
  openTicket(id: string, options: Record<string, never>): Promise<unknown>;
  runSearch(query: string): Promise<unknown>;
  loadRoadmap(): unknown;
  loadDesign(): unknown;
  loadSemanticStatus(): unknown;
  refreshNext?(): unknown;
}
export function createBrowserRefresh(
  state: BrowserInitialState & { semantic?: unknown },
  doc: Document,
  p: RefreshPorts,
  decode: typeof decodeProjectVersion,
) {
  let polling = false;
  let lastNextPoll = 0;
  function get(id: string) {
    const e = doc.getElementById(id);
    if (!e) throw new Error("Missing UI element: " + id);
    return e;
  }
  function setRefreshStatus(text: string, kind = "") {
    const el = get("refresh-status");
    el.textContent = text;
    el.className = "refresh-status" + (kind ? " " + kind : "");
  }
  function scope() {
    const project = state.projectId, generation = state.projectGeneration;
    return () =>
      project !== null && state.projectId === project &&
      state.projectGeneration === generation;
  }
  function property(x: unknown, key: string): unknown {
    return typeof x === "object" && x !== null && Object.hasOwn(x, key)
      ? (x as Record<string, unknown>)[key]
      : undefined;
  }
  async function refreshProject(
    { manual = false, parts = null }: {
      manual?: boolean;
      parts?: VersionParts | null;
    } = {},
  ): Promise<boolean> {
    if (state.refreshing || !state.projectId) return false;
    const current = scope();
    state.refreshing = true;
    const prev = state.versionParts,
      tree = !parts || parts.tree !== prev?.tree,
      documents = !parts || parts.documents !== prev?.documents,
      comments = !parts || parts.comments !== prev?.comments;
    if (manual) setRefreshStatus("Refreshing …");
    try {
      const notes: string[] = [];
      if (tree) {
        const scroll = get("ticket-nav").scrollTop;
        const loaded = await p.loadTree();
        if (!current()) return false;
        if (loaded === false) {
          throw new Error("Ticket list could not be refreshed");
        }
        get("ticket-nav").scrollTop = scroll;
        notes.push("tickets");
      }
      if (documents && state.documentsLoaded) {
        await p.loadDocuments({ force: true });
        if (!current()) return false;
        const id = state.currentDocumentId;
        if (id && !state.docDraft && state.view === "documents") {
          const meta = state.documents.find((d) => d.id === id),
            cached = state.documentCache.get(id);
          if (
            !meta || !cached || property(cached, "updatedAt") !== meta.updatedAt
          ) {
            await p.showDocument(id);
            if (!current()) return false;
          }
        }
        notes.push("documents");
      }
      if (
        state.activeId && (tree || comments) && state.view === "tickets"
      ) {
        if (p.editingTicket()) {
          notes.push(
            "the open ticket has changed on disk; your edit is kept and saving checks for conflicts",
          );
        } else if (!p.hasTicket(state.activeId)) {
          get("ticket-content").innerHTML =
            '<div class="welcome-card"><h2>Ticket removed</h2><p>This ticket no longer exists in .plan/. Select another ticket from the list.</p></div>';
          notes.push("the open ticket was removed");
        } else {
          await p.openTicket(state.activeId, {});
          if (!current()) return false;
        }
      }
      const query = property(state.search, "query");
      if (typeof query === "string" && !get("search-results").hidden) {
        await p.runSearch(query);
        if (!current()) return false;
      }
      if (tree && state.view === "roadmap") {
        await p.loadRoadmap();
        if (!current()) return false;
      }
      if (tree && state.view === "design") {
        await p.loadDesign();
        if (!current()) return false;
      }
      if (property(state.docDraft, "dirty") && documents) {
        notes.push("documents changed on disk; your draft is kept");
      }
      const warning = notes.some((n) =>
        n.includes("kept") || n.includes("removed")
      );
      setRefreshStatus(
        manual || notes.length
          ? (notes.length
            ? "Updated: " + notes.join(", ") + "."
            : "Up to date.")
          : "",
        warning ? "warning" : "",
      );
      clearTimeout(state.refreshTimer);
      if (!warning && notes.length) {
        state.refreshTimer = Number(setTimeout(() => {
          if (current()) setRefreshStatus("");
        }, 6000));
      }
      return true;
    } catch (error) {
      if (current()) {
        setRefreshStatus(
          "Refresh failed: " +
            (error instanceof Error ? error.message : String(error)),
          "error",
        );
      }
      return false;
    } finally {
      if (current()) state.refreshing = false;
    }
  }
  async function pollVersion(): Promise<void> {
    if (
      !state.projectId || doc.visibilityState !== "visible" ||
      state.refreshing || polling
    ) return;
    const current = scope();
    polling = true;
    try {
      const v = decode(await p.api("/api/version"));
      if (!current() || state.refreshing) return;
      if (!state.versionParts) {
        state.versionParts = v.parts;
        state.version = v.version;
        return;
      }
      if (v.version !== state.version) {
        if (!await refreshProject({ parts: v.parts }) || !current()) return;
        state.versionParts = v.parts;
        if (property(state.semantic, "generation")) p.loadSemanticStatus();
      }
      state.version = v.version;
      // Leases can expire (or be claimed in another worktree) without changing
      // this project's record-version hash. Refresh the visible queue separately.
      if (state.view === "overview" && Date.now() - lastNextPoll >= 15000) {
        lastNextPoll = Date.now();
        await p.refreshNext?.();
      }
    } catch {
      /* Retry at the next visible poll. */
    } finally {
      polling = false;
    }
  }
  async function manualRefresh(): Promise<void> {
    if (!state.projectId || state.refreshing) return;
    const current = scope();
    // Read the baseline before refreshing. A write during the refresh will
    // be picked up by the next poll rather than silently consumed.
    let version: ProjectVersion | null = null;
    try {
      version = decode(await p.api("/api/version"));
    } catch { /* Manual refresh still works. */ }
    if (!current()) return;
    if (await refreshProject({ manual: true }) && current() && version) {
      state.version = version.version;
      state.versionParts = version.parts;
    }
  }
  return { refreshProject, pollVersion, manualRefresh, setRefreshStatus };
}
export function browserRefreshScript() {
  return [decodeProjectVersion, createBrowserRefresh].map((fn) => fn.toString())
    .join("\n");
}
