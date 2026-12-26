/// <reference lib="dom" />
import type { BrowserInitialState } from "./browser-foundation.ts";
import type {
  DecisionEvaluation,
  DecisionListRow,
  DecisionOptionRow,
} from "./decision-api.ts";

type Row = Pick<
  DecisionListRow,
  "id" | "key" | "question" | "owner" | "status"
>;
type Option = Pick<
  DecisionOptionRow,
  "id" | "title" | "status" | "score" | "why"
>;
type Detail =
  & Row
  & Pick<DecisionEvaluation, "chosen" | "rationale" | "decidedBy">
  & {
    options: Option[];
    suggested:
      | Pick<NonNullable<DecisionEvaluation["suggested"]>, "title">
      | null;
  };
export function decisionPanelDecoders() {
  const obj = (v: unknown): v is Record<string, unknown> =>
    typeof v === "object" && v !== null && !Array.isArray(v);
  const str = (v: unknown): v is string => typeof v === "string";
  const nullable = (v: unknown): v is string | null => v === null || str(v);
  function row(v: unknown): Row {
    if (
      !obj(v) || !str(v.id) || !nullable(v.key) || !str(v.question) ||
      (v.owner !== "human" && v.owner !== "agent") ||
      (v.status !== "open" && v.status !== "decided" &&
        v.status !== "cancelled")
    ) throw new Error("Invalid decision record");
    return {
      id: v.id,
      key: v.key,
      question: v.question,
      owner: v.owner,
      status: v.status,
    };
  }
  function option(v: unknown): Option {
    if (
      !obj(v) || !str(v.id) || !str(v.title) || !str(v.status) || !str(v.why) ||
      (v.score !== null &&
        (typeof v.score !== "number" || !Number.isFinite(v.score)))
    ) throw new Error("Invalid decision option");
    return {
      id: v.id,
      title: v.title,
      status: v.status,
      score: v.score,
      why: v.why,
    };
  }
  function detail(v: unknown): Detail {
    if (
      !obj(v) || !Array.isArray(v.options) || !nullable(v.chosen) ||
      !str(v.rationale) || !nullable(v.decidedBy) ||
      (v.suggested !== null && (!obj(v.suggested) || !str(v.suggested.title)))
    ) throw new Error("Invalid decision detail");
    return {
      ...row(v),
      options: v.options.map(option),
      chosen: v.chosen,
      rationale: v.rationale,
      decidedBy: v.decidedBy,
      suggested: v.suggested === null
        ? null
        : { title: v.suggested.title as string },
    };
  }
  function list(v: unknown): Row[] {
    if (!Array.isArray(v)) throw new Error("Invalid decision list");
    return v.map(row);
  }
  return { list, detail };
}
interface Ports {
  api(path: string, options?: RequestInit): Promise<unknown>;
  esc(v: unknown): string;
}
export function createDecisionPanel(
  state: BrowserInitialState,
  doc: Document,
  p: Ports,
  decode: ReturnType<typeof decisionPanelDecoders>,
) {
  const { api, esc } = p;
  let rows: Row[] = [],
    selected: Detail | null = null,
    sequence = 0,
    listRequest = 0,
    busy = false;
  let generation = -1, project: string | null = null;
  function get(id: string) {
    const node = doc.getElementById(id);
    if (!node) throw new Error("Missing UI element: " + id);
    return node;
  }
  function live() {
    return project !== null && project === state.projectId &&
      generation === state.projectGeneration && state.view === "decisions";
  }
  function errorMessage(e: unknown) {
    return e instanceof Error ? e.message : String(e);
  }
  function owner(row: Row) {
    return row.owner === "human" ? "Person decides" : "Agent decides";
  }
  function renderDecisionList() {
    if (!live()) return;
    const needs = (get("decision-needs-person") as HTMLInputElement).checked;
    const visible = rows.filter((r) =>
      !needs || (r.owner === "human" && r.status === "open")
    );
    get("decision-list").innerHTML = visible.length
      ? visible.map((r) =>
        '<button class="doc-link" type="button" data-decision-id="' +
        esc(r.id) + '"><span class="doc-kind">' + esc(r.key || "") + " · " +
        esc(owner(r)) + " · " + esc(r.status) + "</span><span>" +
        esc(r.question) + "</span></button>"
      ).join("")
      : '<p class="lead">' +
        (needs ? "Nothing needs a person right now." : "No decisions yet.") +
        "</p>";
  }
  async function refreshList() {
    const request = ++listRequest, scope = generation, id = project;
    try {
      const result = decode.list(await api("/api/decisions?all=1"));
      if (
        !live() || request !== listRequest || scope !== generation ||
        id !== project
      ) return false;
      rows = result;
      renderDecisionList();
      return true;
    } catch (e) {
      if (
        live() && request === listRequest && scope === generation &&
        id === project
      ) {
        get("decision-list").innerHTML =
          '<p class="error-box" role="alert">Decisions could not be loaded: ' +
          esc(errorMessage(e)) + "</p>";
      }
      return false;
    }
  }
  async function loadDecisions() {
    generation = state.projectGeneration;
    project = state.projectId;
    rows = [];
    selected = null;
    sequence++;
    busy = false;
    get("decision-list").innerHTML = '<p class="lead">Loading decisions …</p>';
    get("decision-reader").innerHTML =
      '<p class="lead">Select a decision from the list.</p>';
    return await refreshList();
  }
  async function showDecision(id: string) {
    if (!live() || !rows.some((r) => r.id === id)) return;
    const n = ++sequence, scope = generation;
    selected = null;
    busy = false;
    const reader = get("decision-reader");
    reader.innerHTML = '<p class="lead">Loading …</p>';
    try {
      const e = decode.detail(
        await api("/api/decisions/" + encodeURIComponent(id)),
      );
      if (!live() || n !== sequence || scope !== generation) return;
      if (e.id !== id) {
        throw new Error("Decision response did not match selection");
      }
      selected = e;
      const chosen = e.chosen, open = e.status === "open" && !chosen;
      const opts = e.options.map((o) =>
        "<li><strong>" + esc(o.title) + "</strong>" + (o.score !== null
          ? " · " + Math.round(o.score * 100) + "%"
          : " · not scored") +
        (o.id === chosen ? " · chosen" : "") +
        (o.why ? '<p class="lead">' + esc(o.why) + "</p>" : "") +
        (o.status !== "cancelled" && open
          ? ' <button class="button" type="button" data-decide-option="' +
            esc(o.id) + '" data-decide-of="' + esc(id) +
            '">Choose this</button>'
          : "") +
        "</li>"
      ).join("");
      reader.innerHTML = '<p class="eyebrow">' + esc(e.key || "") + " · " +
        esc(owner(e)) + "</p><h2>" + esc(e.question) + "</h2>" + (e.suggested
          ? '<p class="lead">Suggested: ' + esc(e.suggested.title) + "</p>"
          : "") +
        (chosen
          ? '<p class="lead">Decided' +
            (e.decidedBy ? " by " + esc(e.decidedBy) : "") +
            (e.rationale ? ": " + esc(e.rationale) : "") +
            '</p><button class="button" type="button" data-reopen-decision="' +
            esc(id) + '">Reopen</button>'
          : "") +
        (open
          ? '<label class="ef-hint" for="decision-reason">Why this choice? The reason is kept with the decision.</label><textarea id="decision-reason" rows="2"></textarea>'
          : "") +
        "<ul>" + opts +
        '</ul><p id="decision-status" class="form-status" role="status"></p>';
    } catch (e) {
      if (live() && n === sequence && scope === generation) {
        reader.innerHTML = '<p class="error-box" role="alert">' +
          esc(errorMessage(e)) + "</p>";
      }
    }
  }
  async function action(id: string, option?: string) {
    const e = selected;
    if (!live() || busy || !e || e.id !== id) return;
    const status = get("decision-status");
    let body: { by: "human"; option?: string; why?: string } = { by: "human" };
    if (option !== undefined) {
      if (
        e.status !== "open" || e.chosen ||
        !e.options.some((o) => o.id === option && o.status !== "cancelled")
      ) return;
      const why =
        (doc.getElementById("decision-reason") as HTMLTextAreaElement | null)
          ?.value.trim() || "";
      if (!why) {
        status.textContent =
          "Write a short reason first; it is kept with the decision.";
        return;
      }
      body = { ...body, option, why };
    } else if (!e.chosen) return;
    const n = sequence, scope = generation;
    const current = () =>
      live() && n === sequence && scope === generation && selected === e;
    busy = true;
    try {
      await api(
        "/api/decisions/" + encodeURIComponent(id) +
          (option === undefined ? "/reopen" : "/decide"),
        { method: "POST", body: JSON.stringify(body) },
      );
      if (!current()) return;
      await refreshList();
      if (current()) await showDecision(id);
    } catch (err) {
      if (current()) status.textContent = errorMessage(err);
    } finally {
      if (current()) busy = false;
    }
  }
  function install() {
    get("decision-needs-person").addEventListener("change", renderDecisionList);
    get("decision-list").addEventListener("click", (event) => {
      if (!(event.target instanceof Element)) return;
      const button = event.target.closest<HTMLElement>("[data-decision-id]");
      if (button?.dataset.decisionId) {
        void showDecision(button.dataset.decisionId);
      }
    });
    get("decision-reader").addEventListener("click", (event) => {
      if (!(event.target instanceof Element)) return;
      const choose = event.target.closest<HTMLElement>("[data-decide-option]"),
        reopen = event.target.closest<HTMLElement>("[data-reopen-decision]");
      if (choose?.dataset.decideOf && choose.dataset.decideOption) {
        return action(choose.dataset.decideOf, choose.dataset.decideOption);
      }
      if (reopen?.dataset.reopenDecision) {
        return action(reopen.dataset.reopenDecision);
      }
    });
  }
  return { loadDecisions, showDecision, renderDecisionList, install, action };
}
export function browserDecisionScript() {
  return [decisionPanelDecoders, createDecisionPanel].map((fn) => fn.toString())
    .join("\n");
}
