/// <reference lib="dom" />
import type { AppPath, BrowserInitialState } from "./browser-foundation.ts";
import type { CommentRecord } from "./comment-relation-api.ts";
import type { RelationType } from "./planning-types.ts";
import type { SimilarHit } from "./semantic-api-types.ts";
import type { createSharedUi } from "./browser-shared-ui.ts";
import type { browserSearchDecoders } from "./browser-search.ts";

interface CommentPage {
  items: CommentRecord[];
  total: number;
  offset: number;
  limit: number;
  found?: boolean;
}
interface RelationTicket {
  id: string;
  key?: string | null;
  title?: string;
  status?: string;
  missing?: boolean;
}
interface RelationRow {
  id: string;
  type: RelationType;
  direction: "incoming" | "outgoing";
  ticket: RelationTicket;
}
export function ticketPanelDecoders() {
  const obj = (v: unknown): v is Record<string, unknown> =>
    typeof v === "object" && v !== null && !Array.isArray(v);
  const str = (v: unknown): v is string => typeof v === "string";
  const optional = (v: unknown) => v === undefined || v === null || str(v);
  const num = (v: unknown): v is number =>
    typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
  const kind = (v: unknown): v is RelationType =>
    str(v) &&
    [
      "blocks",
      "relates_to",
      "duplicates",
      "implements",
      "validates",
      "supersedes",
    ].includes(v);
  const comment = (v: unknown): v is CommentRecord =>
    obj(v) && v.schemaVersion === 1 && str(v.id) && str(v.ticketId) &&
    str(v.body) && optional(v.author) && str(v.createdAt);
  const relation = (v: unknown): v is RelationRow =>
    obj(v) && str(v.id) && kind(v.type) &&
    (v.direction === "incoming" || v.direction === "outgoing") &&
    obj(v.ticket) && str(v.ticket.id) &&
    (v.ticket.missing === true ||
      (str(v.ticket.title) && str(v.ticket.status) && optional(v.ticket.key)));
  const similar = (v: unknown): v is SimilarHit =>
    obj(v) && str(v.id) && optional(v.key) &&
    (v.title === undefined || str(v.title)) &&
    (v.status === undefined || str(v.status)) &&
    [v.score, v.strength, v.robust].every((x) =>
      typeof x === "number" && Number.isFinite(x)
    ) && typeof v.likelyOverlap === "boolean" &&
    (v.relation === null || str(v.relation));
  return {
    comments(v: unknown): CommentPage {
      if (
        !obj(v) || !Array.isArray(v.items) || !v.items.every(comment) ||
        !num(v.total) || !num(v.offset) || !num(v.limit) ||
        (v.found !== undefined && typeof v.found !== "boolean")
      ) throw new Error("Invalid comment page");
      return {
        items: v.items,
        total: v.total,
        offset: v.offset,
        limit: v.limit,
        ...(typeof v.found === "boolean" ? { found: v.found } : {}),
      };
    },
    relations(v: unknown): RelationRow[] {
      if (!Array.isArray(v) || !v.every(relation)) {
        throw new Error("Invalid relationships");
      }
      return v;
    },
    similar(v: unknown): { available: boolean; items: SimilarHit[] } {
      if (
        !obj(v) || typeof v.available !== "boolean" ||
        !Array.isArray(v.items) || !v.items.every(similar)
      ) throw new Error("Invalid similar tickets");
      return { available: v.available, items: v.items };
    },
  };
}
interface PanelPorts {
  api(path: string, options?: RequestInit): Promise<unknown>;
  esc(v: unknown): string;
  statusLabel(v: unknown): string;
  appPath: AppPath;
  ui: ReturnType<typeof createSharedUi>;
  openTicket(id: string, options?: { push?: boolean }): Promise<unknown>;
  loadTicketPlan(id: string, sequence: number): unknown;
  enableSemantic(): unknown;
}
export function createTicketPanels(
  state: BrowserInitialState,
  doc: Document,
  p: PanelPorts,
  decode: ReturnType<typeof ticketPanelDecoders>,
  search: ReturnType<typeof browserSearchDecoders>,
) {
  const { api, esc, statusLabel, appPath, openTicket } = p,
    { lozenge, uiIcon, flash } = p.ui;
  const relationLabels: Record<RelationType, [string, string]> = {
    blocks: ["Blocks", "Blocked by"],
    relates_to: ["Related to", "Related to"],
    duplicates: ["Duplicates", "Duplicated by"],
    implements: ["Implements", "Implemented by"],
    validates: ["Validates", "Validated by"],
    supersedes: ["Supersedes", "Superseded by"],
  };
  const choices: [RelationType, "out" | "in", string][] = [
    ["blocks", "out", "blocks"],
    ["blocks", "in", "is blocked by"],
    ["relates_to", "out", "relates to"],
    ["duplicates", "out", "duplicates"],
    ["duplicates", "in", "is duplicated by"],
    ["implements", "out", "implements"],
    ["implements", "in", "is implemented by"],
    ["validates", "out", "validates"],
    ["validates", "in", "is validated by"],
    ["supersedes", "out", "supersedes"],
    ["supersedes", "in", "is superseded by"],
  ];
  function get(id: string) {
    const el = doc.getElementById(id);
    if (!el) throw new Error("Missing UI element: " + id);
    return el;
  }
  function current(id: string, sequence: number) {
    const project = state.projectId, generation = state.projectGeneration;
    return () =>
      project !== null && state.projectId === project &&
      state.projectGeneration === generation && state.activeId === id &&
      state.detailRequest === sequence;
  }
  function message(error: unknown) {
    return error instanceof Error ? error.message : String(error);
  }
  function relationErrorText(error: unknown) {
    const code = typeof error === "object" && error !== null && "code" in error
      ? error.code
      : null;
    if (code === "CYCLE") {
      return "This would create a blocking cycle: the other ticket already depends on this one.";
    }
    if (code === "DUPLICATE_RELATION") {
      return "These tickets are already linked this way.";
    }
    if (code === "NOT_FOUND") {
      return "The other ticket or the relationship no longer exists. The list was refreshed.";
    }
    return message(error);
  }
  const ticketPath = (id: string) => "/api/tickets/" + encodeURIComponent(id);
  function wireLinks(host: HTMLElement, valid: () => boolean) {
    host.querySelectorAll<HTMLElement>("[data-ticket-id]").forEach((link) =>
      link.addEventListener("click", (event) => {
        const id = link.dataset.ticketId;
        if (
          !valid() || !id || event.button !== 0 || event.metaKey ||
          event.ctrlKey || event.shiftKey || event.altKey
        ) return;
        event.preventDefault();
        void openTicket(id, { push: true });
      })
    );
  }
  function commentHtml(c: CommentRecord) {
    return '<article class="comment" id="comment-' + esc(c.id) +
      '"><div class="comment-meta">' + esc(c.author || "plantool") + " · " +
      esc(c.createdAt || "") + '</div><div class="comment-body">' +
      esc(c.body) + "</div></article>";
  }
  function commentsHtml(page: CommentPage) {
    return page.total
      ? (page.offset > 0
        ? '<button type="button" class="button button-small comments-earlier" id="comments-earlier">Show earlier comments (' +
          page.offset + ")</button>"
        : "") +
        '<div id="comment-list">' + page.items.map(commentHtml).join("") +
        "</div>" + (page.offset + page.items.length < page.total
          ? '<button type="button" class="button button-small comments-earlier" id="comments-later">Show newer comments (' +
            (page.total - page.offset - page.items.length) + ")</button>"
          : "")
      : '<p class="lead">No comments yet.</p>';
  }
  function wireCommentPaging(id: string, sequence: number, page: CommentPage) {
    const valid = current(id, sequence);
    let start = page.offset,
      end = page.offset + page.items.length,
      total = page.total;
    const seen = new Set(page.items.map((c) => c.id));
    async function load(
      direction: "earlier" | "later",
      button: HTMLButtonElement,
    ) {
      if (!valid() || button.disabled) return;
      button.disabled = true;
      button.textContent = "Loading …";
      try {
        const offset = direction === "earlier" ? Math.max(0, start - 20) : end,
          limit = direction === "earlier" ? start - offset : 20;
        const raw = await api(
          ticketPath(id) + "/comments?limit=" + Math.max(1, limit) +
            "&offset=" + offset,
        );
        if (!valid()) return;
        const next = decode.comments(raw);
        if (
          next.offset !== offset ||
          next.items.some((c) => c.ticketId !== id || seen.has(c.id))
        ) throw new Error("Comments changed; reopen the ticket to refresh.");
        for (const c of next.items) seen.add(c.id);
        total = next.total;
        const list = get("comment-list");
        if (direction === "earlier") {
          const main = get("main"),
            anchor = list.firstElementChild,
            before = anchor ? anchor.getBoundingClientRect().top : 0;
          list.insertAdjacentHTML(
            "afterbegin",
            next.items.map(commentHtml).join(""),
          );
          if (anchor) {
            main.scrollTop += anchor.getBoundingClientRect().top - before;
          }
          start = offset;
          if (start > 0) {
            button.disabled = false;
            button.textContent = "Show earlier comments (" + start + ")";
          } else button.remove();
          const first = list.querySelector<HTMLElement>(".comment");
          first?.setAttribute("tabindex", "-1");
          first?.focus({ preventScroll: true });
        } else {
          const firstNew = next.items[0]?.id;
          list.insertAdjacentHTML(
            "beforeend",
            next.items.map(commentHtml).join(""),
          );
          end += next.items.length;
          if (end < total && next.items.length) {
            button.disabled = false;
            button.textContent = "Show newer comments (" + (total - end) + ")";
          } else button.remove();
          const el = firstNew && doc.getElementById("comment-" + firstNew);
          if (el) {
            el.tabIndex = -1;
            el.focus({ preventScroll: false });
          }
        }
      } catch (error) {
        if (valid()) {
          button.disabled = false;
          button.textContent = "Retry loading comments (" + message(error) +
            ")";
        }
      }
    }
    for (
      const [key, direction] of [["comments-earlier", "earlier"], [
        "comments-later",
        "later",
      ]] as const
    ) {
      const b = doc.getElementById(key);
      if (b instanceof HTMLButtonElement) {
        b.addEventListener("click", () => load(direction, b));
      }
    }
  }
  function wireCommentForm(id: string, sequence: number) {
    const valid = current(id, sequence),
      form = get("comment-form"),
      area = get("comment-body"),
      submit = get("comment-submit");
    if (
      !(area instanceof HTMLTextAreaElement) ||
      !(submit instanceof HTMLButtonElement)
    ) throw new Error("Invalid comment controls");
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (!valid() || submit.disabled) return;
      const text = area.value.trim();
      if (!text) {
        get("comment-state").textContent = "Write something first.";
        return;
      }
      submit.disabled = true;
      try {
        await api(ticketPath(id) + "/comments", {
          method: "POST",
          body: JSON.stringify({ body: text, author: "person" }),
        });
        if (valid()) await openTicket(id, {});
      } catch (error) {
        if (valid()) {
          get("comment-state").textContent = "The comment was not saved: " +
            message(error);
          submit.disabled = false;
        }
      }
    });
  }
  async function loadSimilar(id: string, sequence: number) {
    const host = doc.getElementById("ticket-similar"),
      valid = current(id, sequence);
    if (!host || !valid()) return;
    try {
      const raw = await api(ticketPath(id) + "/similar");
      if (!valid()) return;
      const r = decode.similar(raw);
      if (!r.available) {
        host.innerHTML = '<h2>Similar tickets</h2><p class="lead">' +
          (state.semantic?.indexing
            ? "The semantic index is being built …"
            : 'Semantic search is off for this project. <button type="button" class="button button-small" id="similar-enable">Enable semantic search</button>') +
          "</p>";
        doc.getElementById("similar-enable")?.addEventListener("click", () => {
          if (valid()) void p.enableSemantic();
        });
        return;
      }
      if (!r.items.length) {
        host.innerHTML =
          '<h2>Similar tickets</h2><p class="lead">No similar tickets found.</p>';
        return;
      }
      host.innerHTML = "<h2>Similar tickets (" + r.items.length +
        ')</h2><ul class="similar-list">' + r.items.map((x) =>
          '<li><span class="similar-title"><a href="' +
          appPath(state.projectId, "ticket", x.key || x.id) +
          '" data-ticket-id="' + esc(x.id) + '">' +
          (x.key ? '<span class="row-key">' + esc(x.key) + "</span> " : "") +
          esc(x.title || x.id) + '</a> <span class="row-meta-inline">' +
          esc(statusLabel(x.status)) + "</span></span>" + (x.likelyOverlap
            ? '<span class="lozenge lz-overlap" title="Much closer than the other tickets (strength ' +
              x.strength + ')">Likely overlap</span>'
            : "") +
          (x.relation
            ? '<span class="row-meta-inline">' +
              esc(x.relation.replace("_", " ")) + "</span>"
            : '<span class="similar-actions"><button type="button" class="button button-small" data-link="duplicates" data-target="' +
              esc(x.id) + '" title="Mark this ticket as a duplicate of ' +
              esc(x.key || x.title) +
              '">Duplicate</button><button type="button" class="button button-small" data-link="relates_to" data-target="' +
              esc(x.id) + '">Relate</button></span>') +
          "</li>"
        ).join("") + "</ul>";
      wireLinks(host, valid);
      host.querySelectorAll<HTMLButtonElement>("[data-link]").forEach(
        (button) =>
          button.addEventListener("click", async () => {
            const type = button.dataset.link, targetId = button.dataset.target;
            if (
              !valid() || button.disabled || !targetId ||
              (type !== "duplicates" && type !== "relates_to")
            ) {
              return;
            }
            button.disabled = true;
            try {
              await api("/api/relations", {
                method: "POST",
                body: JSON.stringify({ sourceId: id, targetId, type }),
              });
              if (valid()) {
                void loadTicketRelations(id, sequence);
                void loadSimilar(id, sequence);
              }
            } catch (error) {
              if (valid()) {
                button.disabled = false;
                flash("Could not link tickets: " + message(error), "error");
              }
            }
          }),
      );
    } catch (error) {
      if (valid()) {
        host.innerHTML =
          '<h2>Similar tickets</h2><p class="error-box" role="alert">Could not load similar tickets: ' +
          esc(message(error)) + "</p>";
      }
    }
  }
  async function loadTicketRelations(id: string, sequence: number) {
    const host = doc.getElementById("ticket-relations"),
      valid = current(id, sequence);
    if (!host || !valid()) return;
    try {
      const raw = await api(ticketPath(id) + "/relations");
      if (!valid()) return;
      const rels = decode.relations(raw);
      const head = '<div class="section-heading"><h2>Relationships (' +
        rels.length +
        ')</h2><button type="button" class="button button-small" id="relation-add-open" aria-expanded="false" aria-controls="relation-form">+ Link ticket</button></div><div id="relation-form-host"></div><p class="form-status" id="relation-status" role="status" aria-live="polite"></p>';
      if (!rels.length) {
        host.innerHTML = head + '<p class="lead">No relationships yet.</p>';
      } else {
        const groups = new Map<string, RelationRow[]>();
        for (const r of rels) {
          const label =
            relationLabels[r.type][r.direction === "outgoing" ? 0 : 1];
          if (!groups.has(label)) groups.set(label, []);
          groups.get(label)?.push(r);
        }
        const order = [
            "Blocked by",
            "Blocks",
            "Implements",
            "Implemented by",
            "Validates",
            "Validated by",
            "Supersedes",
            "Superseded by",
            "Duplicates",
            "Duplicated by",
            "Related to",
          ],
          labels = [...groups.keys()].sort((a, b) =>
            order.indexOf(a) - order.indexOf(b)
          );
        host.innerHTML = head + '<dl class="relation-groups">' +
          labels.map((label) =>
            "<dt>" + esc(label) + "</dt>" +
            (groups.get(label) || []).map((r) =>
              '<dd class="relation-row" data-relation-row="' + esc(r.id) +
              '"><span class="relation-target">' + (r.ticket.missing
                ? '<span class="md-missing">Missing ticket ' +
                  esc(r.ticket.id) + "</span>"
                : '<a href="' +
                  appPath(state.projectId, "ticket", r.ticket.id) +
                  '" data-ticket-id="' + esc(r.ticket.id) + '">' + (r.ticket.key
                    ? '<span class="row-key">' + esc(r.ticket.key) + "</span> "
                    : "") +
                  esc(r.ticket.title) + "</a> " + lozenge(r.ticket.status)) +
              '</span><span class="relation-actions"><button type="button" class="icon-button" data-remove-relation="' +
              esc(r.id) + '" aria-label="Remove relationship: ' +
              esc(label + " " + (r.ticket.title || r.ticket.id)) +
              '" title="Remove">' + uiIcon("close") + "</button></span></dd>"
            ).join("")
          ).join("") + "</dl>";
      }
      wireLinks(host, valid);
      const say = (text: string, kind = "") => {
        if (valid()) {
          const el = doc.getElementById("relation-status");
          if (el) {
            el.textContent = text;
            el.className = "form-status " + kind;
          }
        }
      };
      host.querySelectorAll<HTMLButtonElement>("[data-remove-relation]")
        .forEach((button) =>
          button.addEventListener("click", () => {
            if (!valid()) return;
            const rid = button.dataset.removeRelation,
              actions = button.parentElement;
            if (!rid || !actions || !rels.some((r) => r.id === rid)) return;
            actions.innerHTML =
              '<span class="confirm-text">Remove?</span><button type="button" class="button button-small danger" data-confirm>Remove</button><button type="button" class="button button-small" data-cancel>Keep</button>';
            actions.querySelector<HTMLButtonElement>("[data-confirm]")?.focus();
            actions.querySelector("[data-cancel]")?.addEventListener(
              "click",
              () => {
                if (valid()) void loadTicketRelations(id, sequence);
              },
            );
            actions.querySelector<HTMLButtonElement>("[data-confirm]")
              ?.addEventListener("click", async () => {
                if (!valid()) return;
                actions.querySelectorAll("button").forEach((b) =>
                  b.disabled = true
                );
                try {
                  await api("/api/relations/" + encodeURIComponent(rid), {
                    method: "DELETE",
                  });
                  if (!valid()) return;
                  await loadTicketRelations(id, sequence);
                  say("Relationship removed.", "success");
                  if (valid()) p.loadTicketPlan(id, sequence);
                } catch (error) {
                  if (valid()) {
                    await loadTicketRelations(id, sequence);
                    say(
                      "Could not remove: " + relationErrorText(error),
                      "error",
                    );
                  }
                }
              });
          })
        );
      const opener = get("relation-add-open");
      opener.addEventListener("click", () => {
        if (valid()) openRelationForm(id, sequence, opener, valid, say);
      });
    } catch (error) {
      if (valid()) {
        host.innerHTML =
          '<h2>Relationships</h2><p class="error-box" role="alert">Could not load relationships: ' +
          esc(message(error)) + "</p>";
      }
    }
  }
  function openRelationForm(
    id: string,
    sequence: number,
    opener: HTMLElement,
    valid: () => boolean,
    say: (text: string, kind?: string) => void,
  ) {
    const formHost = get("relation-form-host");
    if (formHost.firstChild) {
      formHost.innerHTML = "";
      opener.setAttribute("aria-expanded", "false");
      return;
    }
    opener.setAttribute("aria-expanded", "true");
    formHost.innerHTML =
      '<form class="relation-form" id="relation-form"><label class="sr-only" for="relation-type">Relationship</label><select id="relation-type">' +
      choices.map(([, , label], i) =>
        '<option value="' + i + '">This ticket ' + esc(label) + " …</option>"
      ).join("") +
      '</select><div class="relation-picker"><label class="sr-only" for="relation-target">Find a ticket</label><input id="relation-target" type="search" placeholder="Find a ticket by key or title" autocomplete="off" role="combobox" aria-expanded="false" aria-controls="relation-options" aria-autocomplete="list"><div id="relation-options" class="relation-options" role="listbox" hidden></div></div><p class="relation-summary" id="relation-summary"></p><div class="form-actions"><button type="submit" class="button button-primary button-small" id="relation-submit" disabled>Link</button><button type="button" class="button button-small" id="relation-cancel">Cancel</button></div></form>';
    const form = get("relation-form"),
      input = get("relation-target"),
      options = get("relation-options"),
      select = get("relation-type"),
      submit = get("relation-submit");
    if (
      !(input instanceof HTMLInputElement) ||
      !(select instanceof HTMLSelectElement) ||
      !(submit instanceof HTMLButtonElement)
    ) throw new Error("Invalid relationship controls");
    const alive = () => valid() && doc.getElementById("relation-form") === form;
    let target: { id: string; key?: string | null; title: string } | null =
        null,
      timer = 0,
      seq = 0;
    const summary = () => {
      const choice = choices[Number(select.value)];
      get("relation-summary").textContent = target && choice
        ? "This ticket " + choice[2] + " " +
          (target.key ? target.key + " " : "") + target.title + "."
        : "";
      submit.disabled = !target || !choice;
    };
    select.addEventListener("change", summary);
    input.focus();
    input.addEventListener("input", () => {
      if (!alive()) return;
      target = null;
      summary();
      clearTimeout(timer);
      const q = input.value.trim(), mine = ++seq;
      if (!q) {
        options.hidden = true;
        input.setAttribute("aria-expanded", "false");
        return;
      }
      timer = Number(setTimeout(async () => {
        if (!alive() || mine !== seq) return;
        try {
          const raw = await api(
            "/api/search?types=ticket&limit=8&q=" + encodeURIComponent(q),
          );
          if (!alive() || mine !== seq) return;
          const hits = search.page(raw).items.filter((h) =>
            h.type === "ticket" && h.id !== id
          );
          options.innerHTML = hits.length
            ? hits.map((h) =>
              '<button type="button" role="option" class="relation-option" data-id="' +
              esc(h.id) + '">' + (h.key
                ? '<span class="row-key">' + esc(h.key) + "</span> "
                : "") +
              esc(h.title) + "</button>"
            ).join("")
            : '<p class="lead" style="padding:6px 8px;margin:0">No matching tickets.</p>';
          options.hidden = false;
          input.setAttribute("aria-expanded", "true");
          options.querySelectorAll<HTMLElement>("[data-id]").forEach((b) =>
            b.addEventListener("click", () => {
              if (!alive() || mine !== seq) return;
              target = hits.find((h) => h.id === b.dataset.id) || null;
              if (!target) return;
              input.value = (target.key ? target.key + " " : "") + target.title;
              options.hidden = true;
              input.setAttribute("aria-expanded", "false");
              summary();
              submit.focus();
            })
          );
        } catch (error) {
          if (alive() && mine === seq) {
            options.innerHTML = '<p class="error-box" role="alert">' +
              esc(message(error)) + "</p>";
            options.hidden = false;
          }
        }
      }, 180));
    });
    input.addEventListener("keydown", (event) => {
      if (event.key === "ArrowDown") {
        const first = options.querySelector<HTMLElement>("[data-id]");
        if (first && !options.hidden) {
          event.preventDefault();
          first.focus();
        }
      }
      if (event.key === "Escape") {
        options.hidden = true;
        input.setAttribute("aria-expanded", "false");
      }
    });
    options.addEventListener("keydown", (event) => {
      const items = [...options.querySelectorAll<HTMLElement>("[data-id]")],
        i = items.findIndex((el) => el === doc.activeElement);
      if (event.key === "ArrowDown" && i < items.length - 1) {
        event.preventDefault();
        items[i + 1]?.focus();
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        (i > 0 ? items[i - 1] : input).focus();
      }
      if (event.key === "Escape") {
        options.hidden = true;
        input.focus();
      }
    });
    get("relation-cancel").addEventListener("click", () => {
      if (!alive()) return;
      clearTimeout(timer);
      formHost.innerHTML = "";
      opener.setAttribute("aria-expanded", "false");
      opener.focus();
    });
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const choice = choices[Number(select.value)];
      if (!alive() || !target || !choice || submit.disabled) return;
      const [type, dir] = choice;
      submit.disabled = true;
      submit.textContent = "Linking …";
      try {
        await api("/api/relations", {
          method: "POST",
          body: JSON.stringify(
            dir === "out"
              ? { sourceId: id, targetId: target.id, type }
              : { sourceId: target.id, targetId: id, type },
          ),
        });
        if (!alive()) return;
        await loadTicketRelations(id, sequence);
        say("Linked.", "success");
        if (valid()) {
          p.loadTicketPlan(id, sequence);
          void loadSimilar(id, sequence);
        }
      } catch (error) {
        if (alive()) {
          submit.disabled = false;
          submit.textContent = "Link";
          let el = doc.getElementById("relation-form-error");
          if (!el) {
            get("relation-summary").insertAdjacentHTML(
              "afterend",
              '<p class="form-status error" id="relation-form-error" role="alert"></p>',
            );
            el = doc.getElementById("relation-form-error");
          }
          if (el) el.textContent = relationErrorText(error);
        }
      }
    });
  }
  return {
    commentsHtml,
    wireCommentPaging,
    wireCommentForm,
    loadSimilar,
    loadTicketRelations,
  };
}
export function browserTicketPanelsScript() {
  return [ticketPanelDecoders, createTicketPanels].map((fn) => fn.toString())
    .join("\n");
}
