/// <reference lib="dom" />
import type { AppPath, BrowserInitialState } from "./browser-foundation.ts";
import type {
  ChecklistCoverage,
  ChecklistCoverageItem,
  ChecklistItemState,
} from "./checklists.ts";
interface ChecklistChoice {
  name: string;
  title: string;
}
interface ChecklistPanel {
  coverage: ChecklistCoverage;
  checklists: ChecklistChoice[];
}
export function checklistPanelDecoders() {
  const obj = (v: unknown): v is Record<string, unknown> =>
    typeof v === "object" && v !== null && !Array.isArray(v);
  const str = (v: unknown): v is string => typeof v === "string";
  const optional = (v: unknown) => v === undefined || str(v);
  const list = (v: unknown) => Array.isArray(v) && v.every(str);
  const choice = (v: unknown): v is ChecklistChoice =>
    obj(v) && str(v.name) && str(v.title);
  const item = (v: unknown): v is ChecklistCoverageItem =>
    obj(v) && str(v.id) && str(v.title) && str(v.why) &&
    typeof v.optional === "boolean" && str(v.from) && str(v.state) &&
    ["done", "cancelled", "planned", "skipped", "answered", "open"].includes(
      v.state,
    ) && optional(v.reason) && optional(v.answer) &&
    (v.ticket === null ||
      (obj(v.ticket) && str(v.ticket.id) &&
        (v.ticket.key === null || str(v.ticket.key)) && str(v.ticket.title) &&
        str(v.ticket.status)));
  function isCoverage(v: unknown): v is ChecklistCoverage {
    return !(
      !obj(v) || !str(v.ticketId) ||
      !(v.checklist === null ||
        (obj(v.checklist) && str(v.checklist.name) &&
          optional(v.checklist.title) &&
          (v.checklist.source === undefined ||
            v.checklist.source === "built-in" ||
            v.checklist.source === "project") &&
          (v.checklist.missing === undefined ||
            v.checklist.missing === true))) ||
      !optional(v.error) || !Array.isArray(v.items) || !v.items.every(item) ||
      !list(v.missing) || !list(v.undecided)
    );
  }
  function coverage(v: unknown): ChecklistCoverage {
    if (!isCoverage(v)) throw new Error("Invalid checklist coverage");
    return v;
  }
  function panel(v: unknown): ChecklistPanel {
    if (
      !obj(v) || !Array.isArray(v.checklists) || !v.checklists.every(choice)
    ) throw new Error("Invalid checklist choices");
    return { coverage: coverage(v.coverage), checklists: v.checklists };
  }
  function apply(v: unknown): ChecklistCoverage {
    if (!obj(v)) throw new Error("Invalid checklist application");
    return coverage(v.coverage);
  }
  return { coverage, panel, apply };
}
interface ChecklistPorts {
  api(path: string, options?: RequestInit): Promise<unknown>;
  esc(v: unknown): string;
  appPath: AppPath;
  openTicket(id: string, options?: { push?: boolean }): Promise<unknown>;
  loadTree(): Promise<unknown>;
  editingTicket(): boolean;
}
export function createChecklistPanel(
  state: BrowserInitialState,
  doc: Document,
  p: ChecklistPorts,
  decode: ReturnType<typeof checklistPanelDecoders>,
) {
  const { api, esc, appPath } = p;
  const labels: Record<ChecklistItemState, [string, string]> = {
    done: ["Done", "lz-done"],
    planned: ["Planned", "lz-progress"],
    skipped: ["Not needed", "lz-cancelled"],
    answered: ["Done", "lz-done"],
    cancelled: ["Cancelled", "lz-cancelled"],
    open: ["Missing", "lz-blocked"],
  };
  let request = 0;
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
  function checkPath(id: string) {
    return "/api/tickets/" + encodeURIComponent(id) + "/checklist";
  }
  async function loadChecklist(id: string, sequence: number) {
    const host = doc.getElementById("ticket-checklist"),
      scope = current(id, sequence);
    if (!host || !scope()) return;
    const mine = ++request, valid = () => scope() && request === mine;
    try {
      const raw = await api(checkPath(id));
      if (!valid()) return;
      const panel = decode.panel(raw);
      if (panel.coverage.ticketId !== id) {
        throw new Error("Checklist ticket mismatch");
      }
      renderChecklist(host, id, sequence, panel, valid);
    } catch (error) {
      if (valid()) {
        host.innerHTML =
          '<h2>Checklist</h2><p class="error-box" role="alert">Could not load the checklist: ' +
          esc(message(error)) + "</p>";
      }
    }
  }
  function renderChecklist(
    host: HTMLElement,
    id: string,
    sequence: number,
    r: ChecklistPanel,
    scope: () => boolean,
  ) {
    if (!scope()) return;
    const c = r.coverage,
      rendered = ++request;
    // scope may include a request guard from loadChecklist, so use a separate
    // project/detail guard with the new render version.
    const alive = current(id, sequence),
      active = () => alive() && request === rendered,
      items = new Map(c.items.map((i) => [i.id, i]));
    let busy = false;
    if (!c.checklist) {
      const options = r.checklists.map((b) =>
        '<button type="button" class="button button-small" data-checklist-tag="' +
        esc(b.name) + '">' + esc(b.title) + "</button>"
      ).join("");
      host.innerHTML =
        '<h2>Checklist</h2><p class="lead">Choose a reusable checklist to add a checklist tag. Its checks will appear here immediately; add ticket-specific checks under Individual checks.</p><div class="bp-choose">' +
        options + "</div>";
      host.querySelectorAll<HTMLButtonElement>("[data-checklist-tag]").forEach(
        (button) =>
          button.addEventListener("click", () => {
            if (
              !active() ||
              !r.checklists.some((b) => b.name === button.dataset.checklistTag)
            ) return;
            const input = doc.getElementById("edit-labels");
            if (!(input instanceof HTMLInputElement) || input.disabled) return;
            const tag = "checklist:" + button.dataset.checklistTag,
              values = input.value.split(",").map((x) => x.trim()).filter(
                Boolean,
              );
            if (!values.includes(tag)) {
              input.value = [
                ...values.filter((x) => !x.startsWith("checklist:")),
                tag,
              ].join(", ");
              input.dispatchEvent(new Event("input", { bubbles: true }));
              input.focus();
              input.blur();
            }
          }),
      );
      return;
    }
    const name = c.checklist.name,
      covered = c.items.filter((i) => i.state !== "open").length;
    host.innerHTML = '<div class="section-heading"><h2>Checklist · ' +
      esc(c.checklist.title || name) + '</h2><span class="bp-progress">' +
      covered + " of " + c.items.length + " covered</span></div>" +
      (c.error
        ? '<p class="error-box" role="alert">' + esc(c.error) + "</p>"
        : "") +
      '<ul class="bp-list">' + c.items.map((i) => {
        const [label, cls] = labels[i.state],
          target = i.ticket
            ? '<a href="' +
              appPath(state.projectId, "ticket", i.ticket.key || i.ticket.id) +
              '" data-ticket-id="' + esc(i.ticket.id) + '">' + (i.ticket.key
                ? '<span class="row-key">' + esc(i.ticket.key) + "</span> "
                : "") +
              esc(i.title) + "</a>"
            : "<span>" + esc(i.title) + "</span>";
        const actions = i.state === "open"
          ? '<span class="bp-actions"><button type="button" class="button button-small" data-bp-create="' +
            esc(i.id) +
            '">Create ticket</button><button type="button" class="button button-small" data-bp-skip="' +
            esc(i.id) + '" aria-label="Not needed: ' + esc(i.title) +
            '">Not needed</button></span>'
          : i.state === "skipped"
          ? '<span class="bp-actions"><button type="button" class="button button-small" data-bp-unskip="' +
            esc(i.id) + '">Undo</button></span>'
          : "";
        const check =
          '<label class="bp-check"><input type="checkbox" data-bp-check="' +
          esc(i.id) + '"' +
          (["done", "answered"].includes(i.state) ? " checked" : "") +
          ' aria-label="Check ' + esc(i.title) + '"></label>';
        return '<li class="bp-row" data-bp-row="' + esc(i.id) + '">' + check +
          '<span class="lozenge ' +
          (i.state === "open" && i.optional ? "lz-todo" : cls) + '">' +
          (i.state === "open" && i.optional ? "Decide" : label) +
          '</span><span class="bp-title">' + target +
          (i.optional ? ' <span class="bp-optional">optional</span>' : "") +
          ((i.reason || i.answer)
            ? '<span class="bp-reason">' + esc(i.reason || i.answer) + "</span>"
            : "") +
          (i.state === "open" && i.why
            ? '<span class="bp-reason">' + esc(i.why) + "</span>"
            : "") +
          "</span>" + actions + "</li>";
      }).join("") +
      '</ul><p class="form-status" id="bp-status" role="status" aria-live="polite"></p>';
    function say(text: string, kind = "") {
      if (alive()) {
        const el = doc.getElementById("bp-status");
        if (el) {
          el.className = "form-status " + kind;
          el.textContent = text;
        }
      }
    }
    function begin() {
      if (!active() || busy) return false;
      busy = true;
      return true;
    }
    function replace(next: ChecklistCoverage) {
      if (!active()) return;
      if (next.ticketId !== id) throw new Error("Checklist ticket mismatch");
      renderChecklist(
        host,
        id,
        sequence,
        { coverage: next, checklists: [] },
        alive,
      );
    }
    host.querySelectorAll<HTMLElement>("[data-ticket-id]").forEach((a) =>
      a.addEventListener("click", (e) => {
        const target = a.dataset.ticketId;
        if (
          !active() || !target || e.button !== 0 || e.metaKey || e.ctrlKey ||
          e.shiftKey || e.altKey
        ) return;
        e.preventDefault();
        void p.openTicket(target, { push: true });
      })
    );
    host.querySelectorAll<HTMLInputElement>("[data-bp-check]").forEach((box) =>
      box.addEventListener("change", async () => {
        const item = box.dataset.bpCheck, original = item && items.get(item);
        if (!original || !begin()) {
          box.checked = !!original &&
            ["done", "answered"].includes(original.state);
          return;
        }
        box.disabled = true;
        try {
          const raw = await api(checkPath(id) + "/answer", {
            method: "POST",
            body: JSON.stringify({
              item,
              note: box.checked ? "Checked" : null,
            }),
          });
          if (active()) replace(decode.coverage(raw));
        } catch (e) {
          if (active()) {
            box.checked = ["done", "answered"].includes(original.state);
            say(message(e), "error");
          }
        } finally {
          busy = false;
          box.disabled = false;
        }
      })
    );
    host.querySelectorAll<HTMLButtonElement>("[data-bp-create]").forEach(
      (button) =>
        button.addEventListener("click", async () => {
          const item = button.dataset.bpCreate;
          if (!item || items.get(item)?.state !== "open" || !begin()) return;
          button.disabled = true;
          try {
            const raw = await api(checkPath(id), {
              method: "POST",
              body: JSON.stringify({ name, only: [item] }),
            });
            if (!active()) return;
            const next = decode.apply(raw);
            if (next.ticketId !== id) {
              throw new Error("Checklist ticket mismatch");
            }
            await p.loadTree();
            if (!active()) return;
            if (p.editingTicket()) replace(next);
            else await p.openTicket(id, {});
          } catch (e) {
            if (active()) {
              say("Could not create the ticket: " + message(e), "error");
            }
          } finally {
            busy = false;
            button.disabled = false;
          }
        }),
    );
    async function skip(
      item: string,
      reason: string | null,
      button: HTMLButtonElement,
    ) {
      if (!items.has(item) || !begin()) return;
      button.disabled = true;
      try {
        const raw = await api(checkPath(id) + "/skip", {
          method: "POST",
          body: JSON.stringify({ item, reason }),
        });
        if (active()) {
          replace(decode.coverage(raw));
          if (reason) say("Marked as not needed.", "success");
        }
      } catch (e) {
        if (active()) say(message(e), "error");
      } finally {
        busy = false;
        button.disabled = false;
      }
    }
    host.querySelectorAll<HTMLButtonElement>("[data-bp-unskip]").forEach((b) =>
      b.addEventListener("click", () => {
        const item = b.dataset.bpUnskip;
        if (item && items.get(item)?.state === "skipped") {
          return skip(item, null, b);
        }
      })
    );
    host.querySelectorAll<HTMLButtonElement>("[data-bp-skip]").forEach((b) =>
      b.addEventListener("click", () => {
        const item = b.dataset.bpSkip;
        if (!active() || busy || !item || items.get(item)?.state !== "open") {
          return;
        }
        const actions = b.closest(".bp-row")?.querySelector(".bp-actions");
        if (!actions) return;
        actions.innerHTML =
          '<form class="bp-skip-form"><label class="sr-only" for="bp-reason-' +
          esc(item) + '">Why is it not needed?</label><input id="bp-reason-' +
          esc(item) +
          '" placeholder="Why not needed?" required><button type="submit" class="button button-small">Save</button><button type="button" class="button button-small" data-cancel>Cancel</button></form>';
        const form = actions.querySelector("form"),
          input = form?.querySelector("input"),
          submit = form?.querySelector<HTMLButtonElement>('[type="submit"]');
        if (!form || !input || !submit) return;
        input.focus();
        form.querySelector("[data-cancel]")?.addEventListener("click", () => {
          if (active() && !busy) renderChecklist(host, id, sequence, r, alive);
        });
        form.addEventListener("submit", (e) => {
          e.preventDefault();
          if (active() && input.value.trim()) {
            return skip(item, input.value.trim(), submit);
          }
        });
      })
    );
  }
  return { loadChecklist };
}
export function browserChecklistScript() {
  return [checklistPanelDecoders, createChecklistPanel].map((fn) =>
    fn.toString()
  ).join("\n");
}
