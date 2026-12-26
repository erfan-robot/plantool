/// <reference lib="dom" />
import type {
  BrowserInitialState,
  TicketHistoryOptions,
} from "./browser-foundation.ts";
import type { SemanticStatus } from "./semantic-api-types.ts";
import type { AppView } from "./ui.ts";
import type { createSharedUi } from "./browser-shared-ui.ts";

type SearchType =
  | "ticket"
  | "comment"
  | "goal"
  | "plan"
  | "decision"
  | "goals"
  | "plans"
  | "decisions";
interface SearchRef {
  id: string;
  title: string;
  key?: string | null;
  status?: string;
}
interface SearchHit extends SearchRef {
  type: SearchType;
  kind?: string;
  snippet?: string | null;
  ticketId?: string | null;
  ticket?: SearchRef | null;
  parent?: SearchRef | null;
  matchedBy?: string[];
}
type SearchMode = "keyword" | "hybrid" | "semantic";
export interface BrowserSearchState {
  query: string;
  items: SearchHit[];
  total: number;
  nextOffset: number | null;
  snapshot: string | null;
  loading: boolean;
  notice: string;
  mode?: SearchMode;
}

export function browserSearchDecoders() {
  const obj = (v: unknown): v is Record<string, unknown> =>
    typeof v === "object" && v !== null && !Array.isArray(v);
  const str = (v: unknown): v is string => typeof v === "string";
  const optional = (v: unknown) => v === undefined || v === null || str(v);
  const num = (v: unknown): v is number =>
    typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
  const ref = (v: unknown): v is SearchRef =>
    obj(v) && str(v.id) && str(v.title) && optional(v.key) &&
    (v.status === undefined || str(v.status));
  const type = (v: unknown) =>
    str(v) &&
    [
      "ticket",
      "comment",
      "goal",
      "plan",
      "decision",
      "goals",
      "plans",
      "decisions",
    ].includes(v);
  const hit = (v: unknown): v is SearchHit =>
    obj(v) && ref(v) && type(v.type) && (v.kind === undefined || str(v.kind)) &&
    optional(v.snippet) && optional(v.ticketId) &&
    (v.ticket == null || ref(v.ticket)) &&
    (v.parent == null || ref(v.parent)) &&
    (v.matchedBy === undefined ||
      (Array.isArray(v.matchedBy) && v.matchedBy.every(str)));
  function page(v: unknown) {
    if (
      !obj(v) || !Array.isArray(v.items) || !v.items.every(hit) ||
      !str(v.query) || !num(v.total) || !num(v.offset) || !num(v.limit) ||
      !(v.nextOffset === null || num(v.nextOffset)) || !str(v.snapshot) ||
      (v.mode !== "keyword" && v.mode !== "hybrid" && v.mode !== "semantic")
    ) throw new Error("Invalid search page");
    const mode: SearchMode = v.mode;
    return {
      query: v.query,
      items: v.items,
      total: v.total,
      offset: v.offset,
      limit: v.limit,
      nextOffset: v.nextOffset,
      snapshot: v.snapshot,
      mode,
    };
  }
  function semantic(v: unknown): SemanticStatus {
    if (
      !obj(v) || typeof v.available !== "boolean" ||
      (v.mode !== "keyword" && v.mode !== "hybrid") ||
      (v.indexing !== undefined && typeof v.indexing !== "boolean") ||
      (v.generation !== undefined && !num(v.generation)) || !optional(v.error)
    ) throw new Error("Invalid semantic status");
    return {
      available: v.available,
      mode: v.mode,
      ...(typeof v.indexing === "boolean" ? { indexing: v.indexing } : {}),
      ...(num(v.generation) ? { generation: v.generation } : {}),
      ...(str(v.error) ? { error: v.error } : {}),
    };
  }
  return { page, semantic };
}
interface SearchPorts {
  api(path: string, options?: RequestInit): Promise<unknown>;
  esc(v: unknown): string;
  ui: ReturnType<typeof createSharedUi>;
  openTicket(
    id: string,
    options: { push: true; commentId?: string },
  ): Promise<unknown>;
  loadDocuments(): Promise<unknown>;
  showDocument(id: string, options: { push: true }): Promise<unknown>;
  setView(view: AppView): void;
  updateTicketUrl(
    id: string | null,
    commentId: string | null,
    mode: "push" | "replace",
    extra: TicketHistoryOptions,
  ): void;
  loadSimilar(id: string, sequence: number): unknown;
  confirmLeaveDraft(): boolean;
}
export function createBrowserSearch(
  state: BrowserInitialState,
  doc: Document,
  p: SearchPorts,
  decode: ReturnType<typeof browserSearchDecoders>,
) {
  const { esc, api } = p, { typeIcon, uiIcon, lozenge, flash } = p.ui;
  let debounce = 0, semanticRequest = 0, watching: number | null = null;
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
  function highlight(text: unknown, query: string) {
    const s = String(text || "").replace(/\s+/g, " ").trim(),
      lower = s.toLowerCase(),
      words = [
        ...new Set(query.toLowerCase().split(" ").filter((w) => w.length >= 2)),
      ],
      marks: [number, number][] = [];
    for (const w of words) {
      let at = lower.indexOf(w);
      while (at >= 0) {
        marks.push([at, at + w.length]);
        at = lower.indexOf(w, at + w.length);
      }
    }
    marks.sort((a, b) => a[0] - b[0]);
    let out = "", pos = 0;
    for (const [a, b] of marks) {
      if (a < pos) continue;
      out += esc(s.slice(pos, a)) + "<mark>" + esc(s.slice(a, b)) + "</mark>";
      pos = b;
    }
    return out + esc(s.slice(pos));
  }
  function searchHitHtml(hit: SearchHit) {
    const q = state.search?.query || "",
      labels: Record<SearchType, string> = {
        ticket: "Ticket",
        comment: "Comment",
        goal: "Goal",
        plan: "Plan",
        decision: "Decision",
        goals: "Goal",
        plans: "Plan",
        decisions: "Decision",
      },
      label = labels[hit.type];
    const icon = hit.type === "ticket"
      ? typeIcon(hit.kind || "task")
      : '<span class="hit-type-icon">' +
        uiIcon(hit.type === "comment" ? "comment" : "document") + "</span>";
    const title = hit.type === "comment"
      ? (hit.ticket
        ? (hit.ticket.key ? hit.ticket.key + " " : "") + hit.ticket.title
        : hit.title)
      : (hit.key ? hit.key + " " : "") + hit.title;
    const where = hit.type === "ticket"
      ? (hit.parent
        ? "in " + (hit.parent.key ? hit.parent.key + " " : "") +
          hit.parent.title
        : "Top-level ticket")
      : hit.type === "comment"
      ? "on this ticket"
      : "document";
    const meaning = hit.matchedBy && !hit.matchedBy.includes("keyword")
      ? ' · <span class="hit-why" title="Found by meaning, not by the exact words">similar meaning</span>'
      : "";
    const snippet = hit.snippet && hit.snippet.trim()
      ? '<span class="search-result-snippet">' + highlight(hit.snippet, q) +
        "</span>"
      : "";
    return '<button class="search-result" type="button" role="option" aria-label="' +
      esc(label + ": " + title) + '" data-hit-id="' + esc(hit.id) +
      '" data-hit-type="' + esc(hit.type) + '" data-hit-title="' +
      esc(hit.title) + '" data-hit-ticket="' + esc(hit.ticketId || "") +
      '"><span class="search-result-head">' + icon +
      '<span class="search-result-title">' + highlight(title, q) + "</span>" +
      (hit.type === "ticket" && hit.status ? lozenge(hit.status) : "") +
      "</span>" + snippet + '<span class="search-result-meta">' + esc(label) +
      " · " + esc(where) + meaning + "</span></button>";
  }
  function searchModeHtml() {
    const st = state.semantic, s = state.search;
    if (s?.mode === "hybrid") {
      return '<div class="search-mode"><span>Hybrid search · meaning + keywords</span></div>';
    }
    if (st?.indexing) {
      return '<div class="search-mode"><span>Keyword search · building semantic index …</span></div>';
    }
    if (st && !st.available && !st.generation) {
      return '<div class="search-mode"><span>Keyword search</span><button type="button" class="link-button" id="enable-semantic">Enable semantic search</button></div>';
    }
    return '<div class="search-mode"><span>Keyword search</span></div>';
  }
  function dismiss() {
    clearTimeout(debounce);
    state.searchRequest++;
    if (state.search) state.search.loading = false;
    const box = byId("search-results");
    box.hidden = true;
    box.removeAttribute("aria-busy");
    byId("global-search").setAttribute("aria-expanded", "false");
  }
  async function openSearchHit(hit: SearchHit) {
    if (!p.confirmLeaveDraft()) return;
    const current = currentScope();
    if (!current()) return;
    dismiss();
    if (hit.type === "ticket") {
      await p.openTicket(hit.id, { push: true });
      return;
    }
    if (hit.type === "comment") {
      const target = hit.ticketId ||
        (/Comment on ([0-9a-f-]{36})/i.exec(hit.title) || [])[1];
      if (target) {
        await p.openTicket(target, { push: true, commentId: hit.id });
        return;
      }
    }
    if (hit.type !== "comment") {
      await p.loadDocuments();
      if (!current()) return;
      state.activeId = null;
      state.detailRequest++;
      p.setView("documents");
      await p.showDocument(hit.id, { push: true });
      return;
    }
    state.activeId = null;
    state.detailRequest++;
    p.setView("documents");
    p.updateTicketUrl(null, null, "push", { view: "documents" });
  }
  function renderSearch() {
    const box = byId("search-results"), s = state.search;
    if (!s) return;
    const current = currentScope(), sequence = state.searchRequest;
    const status = s.total === 0
      ? "No results for “" + esc(s.query) + "”."
      : "Showing " + s.items.length + " of " + s.total + " result" +
        (s.total === 1 ? "" : "s") + (s.notice ? " · " + esc(s.notice) : "");
    box.innerHTML = s.items.map(searchHitHtml).join("") + searchModeHtml() +
      '<div class="search-status" role="status" aria-live="polite">' + status +
      "</div>" +
      (s.nextOffset !== null
        ? '<button class="search-more" type="button" id="search-more"' +
          (s.loading ? " disabled" : "") + ">" + (s.loading
            ? "Loading …"
            : "Show more results (" + (s.total - s.items.length) +
              " remaining)") +
          "</button>"
        : "");
    box.hidden = false;
    byId("global-search").setAttribute("aria-expanded", "true");
    box.querySelectorAll<HTMLElement>("[data-hit-id]").forEach((button) =>
      button.addEventListener("click", () => {
        if (!current() || sequence !== state.searchRequest) return;
        const hit = s.items.find((h) =>
          h.id === button.dataset.hitId && h.type === button.dataset.hitType
        );
        if (hit) void openSearchHit(hit);
      })
    );
    doc.getElementById("search-more")?.addEventListener("click", (event) => {
      event.stopPropagation();
      if (current() && sequence === state.searchRequest) void loadSearchPage();
    });
    doc.getElementById("enable-semantic")?.addEventListener(
      "click",
      (event) => {
        event.stopPropagation();
        if (
          current() && sequence === state.searchRequest
        ) void enableSemantic();
      },
    );
  }
  function initial(query: string, notice = ""): BrowserSearchState {
    return {
      query,
      items: [],
      total: 0,
      nextOffset: 0,
      snapshot: null,
      loading: false,
      notice,
    };
  }
  async function loadSearchPage(
    { restart = false, staleRetried = false } = {},
  ): Promise<void> {
    const s = state.search, current = currentScope();
    if (!s || !current() || s.nextOffset === null || s.loading) return;
    const sequence = state.searchRequest,
      valid = () =>
        current() && sequence === state.searchRequest && state.search === s;
    s.loading = true;
    if (!restart) renderSearch();
    const focusIndex = s.items.length;
    try {
      const params = new URLSearchParams({
        q: s.query,
        limit: "20",
        offset: String(s.nextOffset),
      });
      if (state.semantic?.available) params.set("mode", "hybrid");
      if (s.snapshot) params.set("snapshot", s.snapshot);
      const raw = await api("/api/search?" + params);
      if (!valid()) return;
      const page = decode.page(raw);
      if (page.query !== s.query || page.offset !== s.nextOffset) {
        throw new Error("Search response does not match the query and page");
      }
      const seen = new Set(s.items.map((x) => x.type + ":" + x.id));
      for (const hit of page.items) {
        const key = hit.type + ":" + hit.id;
        if (!seen.has(key)) {
          s.items.push(hit);
          seen.add(key);
        }
      }
      s.total = page.total;
      s.nextOffset = page.nextOffset;
      s.snapshot = page.snapshot;
      s.mode = page.mode;
      s.loading = false;
      renderSearch();
      if (!restart) {
        byId("search-results").querySelectorAll<HTMLElement>(
          ".search-result",
        )[focusIndex]?.focus();
      }
    } catch (error) {
      if (!valid()) return;
      s.loading = false;
      if (
        typeof error === "object" && error !== null && "code" in error &&
        error.code === "STALE_SEARCH" && !staleRetried
      ) {
        state.search = initial(s.query, "Results were updated");
        return loadSearchPage({ restart: true, staleRetried: true });
      }
      const box = byId("search-results");
      box.innerHTML =
        '<div class="search-result-meta" role="alert" style="padding:10px">Search failed: ' +
        esc(message(error)) + "</div>";
      box.hidden = false;
    }
  }
  async function runSearch(raw: unknown) {
    const query = String(raw || "").trim(),
      box = byId("search-results"),
      sequence = ++state.searchRequest,
      current = currentScope();
    if (!query || !current()) {
      state.search = null;
      dismiss();
      box.innerHTML = "";
      return;
    }
    state.search = initial(query);
    box.setAttribute("aria-busy", "true");
    box.innerHTML = '<div class="search-status" role="status">Searching for “' +
      esc(query) + "” …</div>";
    box.hidden = false;
    byId("global-search").setAttribute("aria-expanded", "true");
    await loadSearchPage({ restart: true });
    if (current() && sequence === state.searchRequest) {
      box.removeAttribute("aria-busy");
    }
  }
  async function loadSemanticStatus() {
    const current = currentScope(), sequence = ++semanticRequest;
    if (!current()) return null;
    try {
      const raw = await api("/api/search/status");
      if (!current() || sequence !== semanticRequest) return null;
      state.semantic = decode.semantic(raw);
    } catch {
      if (current() && sequence === semanticRequest) state.semantic = null;
    }
    return current() && sequence === semanticRequest ? state.semantic : null;
  }
  async function watchIndexing() {
    const generation = state.projectGeneration, current = currentScope();
    if (watching === generation) return;
    watching = generation;
    try {
      for (let i = 0; i < 600; i++) {
        await new Promise<void>((r) => setTimeout(r, 2000));
        if (!current()) return;
        const st = await loadSemanticStatus();
        if (!current()) return;
        if (st && !st.indexing) {
          if (state.search && !byId("search-results").hidden) {
            renderSearch();
            if (st.available) void runSearch(state.search.query);
          }
          if (state.activeId && doc.getElementById("ticket-similar")) {
            p.loadSimilar(state.activeId, state.detailRequest);
          }
          if (st.error) flash("Indexing failed: " + st.error, "error");
          return;
        }
      }
    } finally {
      if (watching === generation) watching = null;
    }
  }
  async function enableSemantic() {
    const current = currentScope();
    if (!current()) return;
    try {
      await api("/api/index/update", { method: "POST", body: "{}" });
      if (!current()) return;
      state.semantic = {
        available: false,
        mode: "keyword",
        ...(state.semantic || {}),
        indexing: true,
      };
      if (state.search && !byId("search-results").hidden) renderSearch();
      flash(
        "Building the semantic index. The first run downloads the embedding model.",
      );
      void watchIndexing();
    } catch (error) {
      if (current()) {
        flash("Could not start indexing: " + message(error), "error");
      }
    }
  }
  function installSearch() {
    const input = byId("global-search");
    input.addEventListener("input", () => {
      if (!(input instanceof HTMLInputElement)) return;
      const value = input.value, current = currentScope();
      clearTimeout(debounce);
      state.searchRequest++;
      if (state.search) state.search.loading = false;
      debounce = Number(setTimeout(() => {
        if (current()) void runSearch(value);
      }, 180));
    });
    input.addEventListener("keydown", (event) => {
      if (event.key === "Escape") dismiss();
    });
    doc.addEventListener("click", (event) => {
      if (
        event.target instanceof Element &&
        !event.target.closest(".header-search")
      ) dismiss();
    });
  }
  return {
    runSearch,
    loadSearchPage,
    renderSearch,
    loadSemanticStatus,
    enableSemantic,
    installSearch,
  };
}
export function browserSearchScript() {
  return [browserSearchDecoders, createBrowserSearch].map((fn) => fn.toString())
    .join("\n");
}
