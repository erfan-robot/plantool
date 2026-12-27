/// <reference lib="dom" />
import type { BrowserInitialState } from "./browser-foundation.ts";
import type { CodePlan, Diagnostic, Schema } from "./planning-types.ts";
import type { ProjectChecks } from "./project-config.ts";
import type { ContextOmissions, ContextReadiness } from "./agent-context.ts";
type Contract = { version: number; input: Schema; output: Schema };
type Provider = { id: string; title: string; status: string };
type Entry = {
  name: string;
  kind: string | null;
  contract: Contract | null;
  requires?: string[];
  provides?: string[];
  providerTickets?: Provider[];
};
type Plan = Partial<Record<keyof CodePlan, Entry[]>>;
type Diag = Pick<Diagnostic, "code" | "message">;
type Usage = { ticketId: string; title: string; relation: keyof CodePlan };
type Design = {
  components: {
    qualifiedName: string;
    kind: string;
    contract: Contract | null;
    tickets: Usage[];
  }[];
  types: { name: string; version: number; schema: Schema }[];
  check: {
    valid: boolean;
    errors: Diag[];
    warnings: Diag[];
    counts: { contracts: number; ticketsWithCodePlan: number };
  };
};
type ContextView = {
  ancestors: unknown[];
  descendants: unknown[];
  relationships: unknown[];
  comments: unknown[];
  documents: unknown[];
  omitted: ContextOmissions;
  readiness: ContextReadiness;
  checks?: ProjectChecks;
  budget: number;
  truncated: boolean;
  codePlan: unknown;
};
export function designPanelDecoders() {
  function obj(x: unknown): Record<string, unknown> {
    if (typeof x !== "object" || x === null || Array.isArray(x)) {
      throw new Error("Invalid design record");
    }
    return x as Record<string, unknown>;
  }
  function str(x: unknown): string {
    if (typeof x !== "string") throw new Error("Invalid design text");
    return x;
  }
  function num(x: unknown): number {
    if (typeof x !== "number" || !Number.isFinite(x) || x < 0) {
      throw new Error("Invalid design number");
    }
    return x;
  }
  function bool(x: unknown): boolean {
    if (typeof x !== "boolean") throw new Error("Invalid design flag");
    return x;
  }
  function arr(x: unknown): unknown[] {
    if (!Array.isArray(x)) throw new Error("Invalid design array");
    return x;
  }
  const strings = (x: unknown) => arr(x).map(str);
  const optionalStrings = (x: unknown) =>
    x === undefined ? undefined : strings(x);
  function schema(x: unknown, depth = 0): Schema {
    if (depth > 32) throw new Error("Schema nesting too deep");
    const o = obj(x), s: Schema = {};
    if (o.$ref !== undefined) s.$ref = str(o.$ref);
    if (o.type !== undefined) {
      const t = o.type;
      if (
        t !== "string" && t !== "number" && t !== "integer" &&
        t !== "boolean" && t !== "null" && t !== "any" && t !== "array" &&
        t !== "object"
      ) throw new Error("Invalid schema type");
      s.type = t;
    }
    if (o.required !== undefined) s.required = strings(o.required);
    if (o.items !== undefined) s.items = schema(o.items, depth + 1);
    if (o.properties !== undefined) {
      s.properties = Object.fromEntries(
        Object.entries(obj(o.properties)).map((
          [k, v],
        ) => [k, schema(v, depth + 1)]),
      );
    }
    if (o.enum !== undefined) s.enum = arr(o.enum);
    return s;
  }
  function contract(x: unknown): Contract | null {
    if (x === null) return null;
    const o = obj(x);
    return {
      version: num(o.version),
      input: schema(o.input),
      output: schema(o.output),
    };
  }
  function diag(x: unknown): Diag {
    const o = obj(x);
    return { code: str(o.code), message: str(o.message) };
  }
  const diags = (x: unknown) => arr(x).map(diag);
  function ready(x: unknown): ContextReadiness {
    const o = obj(x);
    return { ready: bool(o.ready), reasons: strings(o.reasons) };
  }
  function entry(x: unknown): Entry {
    const o = obj(x);
    return {
      name: str(o.name),
      kind: o.kind === null ? null : str(o.kind),
      contract: contract(o.contract),
      requires: optionalStrings(o.requires),
      provides: optionalStrings(o.provides),
      providerTickets: o.providerTickets === undefined
        ? undefined
        : arr(o.providerTickets).map((v) => {
          const p = obj(v);
          return { id: str(p.id), title: str(p.title), status: str(p.status) };
        }),
    };
  }
  function plan(x: unknown): Plan | null {
    if (x === null) return null;
    const o = obj(x), out: Plan = {};
    for (const k of ["implements", "consumes", "changes"] as const) {
      if (o[k] !== undefined) out[k] = arr(o[k]).map(entry);
    }
    return out;
  }
  function ticketPlan(x: unknown) {
    const o = obj(x);
    return {
      readiness: ready(o.readiness),
      codePlan: plan(o.codePlan),
      errors: diags(o.errors),
      warnings: diags(o.warnings),
    };
  }
  function design(x: unknown): Design {
    const o = obj(x), c = obj(o.check), counts = obj(c.counts);
    return {
      components: arr(o.components).map((v) => {
        const p = obj(v);
        return {
          qualifiedName: str(p.qualifiedName),
          kind: str(p.kind),
          contract: contract(p.contract),
          tickets: arr(p.tickets).map((v) => {
            const t = obj(v), r = t.relation;
            if (r !== "implements" && r !== "consumes" && r !== "changes") {
              throw new Error("Invalid design relation");
            }
            return {
              ticketId: str(t.ticketId),
              title: str(t.title),
              relation: r,
            };
          }),
        };
      }),
      types: arr(o.types).map((v) => {
        const t = obj(v);
        return {
          name: str(t.name),
          version: num(t.version),
          schema: schema(t.schema),
        };
      }),
      check: {
        valid: bool(c.valid),
        errors: diags(c.errors),
        warnings: diags(c.warnings),
        counts: {
          contracts: num(counts.contracts),
          ticketsWithCodePlan: num(counts.ticketsWithCodePlan),
        },
      },
    };
  }
  function context(x: unknown): ContextView {
    const o = obj(x), m = obj(o.omitted);
    if (m.codePlan !== undefined && m.codePlan !== true) {
      throw new Error("Invalid omitted plan flag");
    }
    let checks: ProjectChecks | undefined;
    if (o.checks !== undefined) {
      const c = obj(o.checks);
      if (
        !Object.keys(c).length ||
        Object.keys(c).some((k) => k !== "quick" && k !== "full")
      ) throw new Error("Invalid project checks");
      checks = {};
      for (const k of ["quick", "full"] as const) {
        if (!Object.hasOwn(c, k)) continue;
        const v = str(c[k]);
        if (!v.trim() || v.length > 512 || /[\u0000-\u001f\u007f]/.test(v)) {
          throw new Error("Invalid project check command");
        }
        checks[k] = v;
      }
    }
    return {
      ancestors: arr(o.ancestors),
      checks,
      descendants: arr(o.descendants),
      relationships: arr(o.relationships),
      comments: arr(o.comments),
      documents: arr(o.documents),
      readiness: ready(o.readiness),
      budget: num(o.budget),
      truncated: bool(o.truncated),
      codePlan: o.codePlan,
      omitted: {
        ancestors: num(m.ancestors),
        descendants: num(m.descendants),
        relationships: num(m.relationships),
        comments: num(m.comments),
        documents: num(m.documents),
        descriptionBytes: num(m.descriptionBytes),
        titleBytes: m.titleBytes === undefined ? undefined : num(m.titleBytes),
        codePlanTypes: m.codePlanTypes === undefined
          ? undefined
          : num(m.codePlanTypes),
        codePlan: m.codePlan,
      },
    };
  }
  return { design, ticketPlan, context };
}
interface Ports {
  api(path: string, options?: RequestInit): Promise<unknown>;
  esc(v: unknown): string;
  statusLabel(v: unknown): string;
  appPath(
    projectId: string | null,
    view: string,
    resourceId: string | null,
  ): string;
  findTicket(id: string): { title: string } | undefined;
  openTicket(id: string, options: { push: boolean }): unknown;
}
export function createDesignPanels(
  state: BrowserInitialState,
  doc: Document,
  p: Ports,
  decode: ReturnType<typeof designPanelDecoders>,
) {
  const { api, esc, statusLabel, appPath, openTicket } = p;
  const byId = (id: string) => doc.getElementById(id);
  const errorMessage = (e: unknown) =>
    e instanceof Error ? e.message : String(e);
  function scope(view: string) {
    const generation = state.projectGeneration, project = state.projectId;
    return () =>
      project !== null && state.projectId === project &&
      state.projectGeneration === generation && state.view === view;
  }
  function ticketScope(id: string, sequence: number) {
    const live = scope("tickets");
    return () =>
      live() && state.activeId === id && state.detailRequest === sequence;
  }
  function wire(host: HTMLElement, live: () => boolean) {
    host.querySelectorAll<HTMLElement>("[data-ticket-id]").forEach((link) =>
      link.addEventListener("click", (event) => {
        if (
          !live() || event.button !== 0 || event.metaKey || event.ctrlKey ||
          !link.dataset.ticketId
        ) return;
        event.preventDefault();
        openTicket(link.dataset.ticketId, { push: true });
      })
    );
  }
  function schemaText(schema: Schema | undefined, depth = 0): string {
    if (!schema) return "unknown";
    if (depth > 32) return "…";
    if (schema.$ref) return schema.$ref;
    if (schema.type === "array") {
      return schemaText(schema.items, depth + 1) + "[]";
    }
    if (schema.type === "object") {
      const props = Object.entries(schema.properties || {});
      if (!props.length) return "{}";
      if (depth > 1) return "{…}";
      const req = new Set(schema.required || []);
      return "{ " + props.map(([k, v]) =>
        k + (req.has(k) ? "" : "?") + ": " + schemaText(v, depth + 1)
      ).join(", ") + " }";
    }
    return (schema.type || "unknown") +
      (schema.enum ? " (" + schema.enum.map(String).join(" | ") + ")" : "");
  }
  function humanize(text: unknown) {
    return String(text).replace(
      /[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/gi,
      (id) => {
        const t = p.findTicket(id);
        return t ? "“" + t.title + "”" : id;
      },
    );
  }
  function diagHtml(list: Diag[], kind: "error" | "warning") {
    return list.map((d) =>
      '<li class="diag diag-' + kind + '"><span class="diag-code">' +
      esc(d.code) + "</span> " + esc(humanize(d.message)) + "</li>"
    ).join("");
  }
  function codePlanHtml(plan: Plan | null) {
    if (!plan) return "";
    const rows = [];
    for (
      const [key, label]
        of ([["implements", "Implements"], ["consumes", "Consumes"], [
          "changes",
          "Changes",
        ]] as const)
    ) {
      for (const e of plan[key] || []) {
        rows.push(
          '<li class="plan-entry"><span class="plan-rel">' + label +
            "</span> <code>" + esc(e.name) + '</code> <span class="md-type">' +
            esc(e.kind || "?") + "</span>" + (e.requires && e.requires.length
              ? '<div class="plan-meta">requires ' + e.requires.map((r) =>
                "<code>" + esc(r) + "</code>"
              ).join(" ") + "</div>"
              : "") +
            (e.provides
              ? '<div class="plan-meta">provides ' + (e.provides.length
                ? e.provides.map((r) =>
                  "<code>" + esc(r) + "</code>"
                ).join(" ")
                : "nothing") +
                "</div>"
              : "") +
            (e.contract
              ? '<div class="plan-meta">contract v' + e.contract.version +
                ": <code>" + esc(schemaText(e.contract.input)) +
                "</code> → <code>" + esc(schemaText(e.contract.output)) +
                "</code></div>"
              : (["method", "function"].includes(e.kind || "")
                ? '<div class="plan-meta diag-error-text">no contract defined yet</div>'
                : "")) +
            (e.providerTickets && e.providerTickets.length
              ? '<div class="plan-meta">provided by ' +
                e.providerTickets.map((t) =>
                  '<a href="' + appPath(state.projectId, "ticket", t.id) +
                  '" data-ticket-id="' + esc(t.id) + '">' + esc(t.title) +
                  "</a> (" + esc(statusLabel(t.status)) + ")"
                ).join(", ") + "</div>"
              : "") +
            "</li>",
        );
      }
    }
    return rows.length
      ? '<ul class="plan-list">' + rows.join("") + "</ul>"
      : "";
  }
  async function loadContextPacket(id: string, sequence: number) {
    const host = byId("context-body"), live = ticketScope(id, sequence);
    if (!host || !live()) return;
    try {
      const raw = await api("/api/context/" + encodeURIComponent(id));
      if (!live() || byId("context-body") !== host) return;
      const c = decode.context(raw);
      const o = c.omitted;
      const rows: [string, number, number][] = [
        ["Ancestors", c.ancestors.length, o.ancestors],
        ["Child tickets", c.descendants.length, o.descendants],
        ["Relationships", c.relationships.length, o.relationships],
        ["Comments", c.comments.length, o.comments],
        ["Linked documents", c.documents.length, o.documents],
      ];
      const missing = rows.filter((r) => r[2] > 0).map((r) =>
        r[2] + " " + r[0].toLowerCase()
      );
      const extra = [];
      if (o.descriptionBytes) {
        extra.push(
          "the description was shortened by " + o.descriptionBytes + " bytes",
        );
      }
      if (o.codePlan) extra.push("the code plan was left out");
      else if (o.codePlanTypes) {
        extra.push(o.codePlanTypes + " referenced types were left out");
      }
      const note = c.truncated
        ? '<p class="readiness is-waiting" role="status">This packet is incomplete (budget ' +
          Math.round(c.budget / 1024 * 10) / 10 + " KB): " +
          esc([
            ...missing.map((m) => m + " not included"),
            ...extra,
          ].join("; ")) +
          ". The full lists are in the sections above; agents can request a larger <code>--budget</code>.</p>"
        : '<p class="readiness is-ready" role="status">Complete within the ' +
          Math.round(c.budget / 1024 * 10) / 10 + " KB budget.</p>";
      const checks = c.checks
        ? '<h3 class="plan-heading">Project verification commands</h3><p class="lead">Project-declared instructions; review before running. Plantool does not execute them.</p>' +
          (["quick", "full"] as const).filter((k) => c.checks?.[k]).map((k) =>
            "<p><strong>" + esc(k) + ":</strong> <code>" + esc(c.checks?.[k]) +
            "</code></p>"
          ).join("")
        : "";
      host.innerHTML = note + checks +
        '<table class="context-table"><thead><tr><th scope="col">Part</th><th scope="col">Included</th><th scope="col">Omitted</th></tr></thead><tbody>' +
        rows.map((r) =>
          '<tr><th scope="row">' + r[0] + "</th><td>" + r[1] + "</td><td>" +
          (r[2] ? "<strong>" + r[2] + "</strong>" : "0") + "</td></tr>"
        ).join("") + '<tr><th scope="row">Readiness</th><td colspan="2">' +
        (c.readiness.ready
          ? "ready"
          : esc(humanize(c.readiness.reasons.join("; ")))) +
        '</td></tr><tr><th scope="row">Code plan</th><td colspan="2">' +
        (c.codePlan
          ? "included"
          : (o.codePlan ? "<strong>omitted</strong>" : "none")) +
        '</td></tr></tbody></table><details class="context-raw"><summary>Raw JSON (technical detail)</summary><pre>' +
        esc(JSON.stringify(raw, null, 2)) + "</pre></details>";
    } catch (error) {
      if (live() && byId("context-body") === host) {
        host.innerHTML =
          '<p class="error-box" role="alert">The context packet could not be loaded: ' +
          esc(errorMessage(error)) + "</p>";
      }
    }
  }
  async function loadTicketPlan(id: string, sequence: number) {
    const host = byId("ticket-plan"), live = ticketScope(id, sequence);
    if (!host || !live()) return;
    try {
      const raw = await api("/api/tickets/" + encodeURIComponent(id) + "/plan");
      if (!live() || byId("ticket-plan") !== host) return;
      const r = decode.ticketPlan(raw);
      const ready = r.readiness;
      const readyHtml = '<p class="readiness ' +
        (ready.ready ? "is-ready" : "is-waiting") + '">' + (ready.ready
          ? "Ready to start"
          : "Not ready: " + esc(humanize(ready.reasons.join("; ")))) +
        "</p>";
      const plan = codePlanHtml(r.codePlan);
      const diags = diagHtml(r.errors, "error") +
        diagHtml(r.warnings, "warning");
      host.innerHTML = "<h2>Plan &amp; readiness</h2>" + readyHtml + (plan
        ? '<h3 class="plan-heading">Code plan</h3>' + plan
        : '<p class="lead">No code plan. Plain tasks do not need one.</p>') +
        (diags
          ? '<h3 class="plan-heading">Design check</h3><ul class="diag-list">' +
            diags + "</ul>"
          : (plan
            ? '<p class="readiness is-ready">Design check passed for this ticket.</p>'
            : ""));
      wire(host, live);
    } catch (error) {
      if (live() && byId("ticket-plan") === host) {
        host.innerHTML =
          '<h2>Plan &amp; readiness</h2><p class="error-box" role="alert">Could not load the plan: ' +
          esc(errorMessage(error)) + "</p>";
      }
    }
  }
  async function loadDesign() {
    const host = byId("design-content"), scopeLive = scope("design");
    if (!host || !scopeLive()) return;
    const request = ++state.designRequest,
      live = () =>
        scopeLive() && request === state.designRequest &&
        byId("design-content") === host;
    try {
      const raw = await api("/api/design");
      if (!live()) return;
      const d = decode.design(raw);
      const c = d.check;
      const summary = '<div class="design-summary ' +
        (c.valid ? "is-ready" : "is-waiting") + '" role="status"><strong>' +
        (c.valid
          ? "Design is consistent"
          : "Design has " + c.errors.length + " error" +
            (c.errors.length === 1 ? "" : "s")) +
        "</strong> · " + c.warnings.length + " warning" +
        (c.warnings.length === 1 ? "" : "s") + " · " + d.components.length +
        " component" + (d.components.length === 1 ? "" : "s") + " · " +
        c.counts.contracts + " contract" +
        (c.counts.contracts === 1 ? "" : "s") + " · " + d.types.length +
        " type" + (d.types.length === 1 ? "" : "s") + " · " +
        c.counts.ticketsWithCodePlan + " ticket" +
        (c.counts.ticketsWithCodePlan === 1 ? "" : "s") +
        " with a code plan</div>";
      const diags = (c.errors.length || c.warnings.length)
        ? '<section class="section"><h2>Check results</h2><ul class="diag-list">' +
          diagHtml(c.errors, "error") + diagHtml(c.warnings, "warning") +
          "</ul></section>"
        : "";
      const comps = d.components.length
        ? '<section class="section"><h2>Components</h2><ul class="component-list">' +
          d.components.map((x) => {
            const depth = x.qualifiedName.split(".").length - 1;
            return '<li class="component" style="--depth:' +
              Math.min(depth, 4) + '"><div><code class="component-name">' +
              esc(x.qualifiedName) + '</code> <span class="md-type">' +
              esc(x.kind) + "</span>" + (x.contract
                ? ' <span class="md-type">contract v' + x.contract.version +
                  "</span>"
                : "") +
              "</div>" + (x.contract
                ? '<div class="plan-meta"><code>' +
                  esc(schemaText(x.contract.input)) + "</code> → <code>" +
                  esc(schemaText(x.contract.output)) + "</code></div>"
                : "") +
              (x.tickets.length
                ? '<div class="plan-meta">' + x.tickets.map((t) =>
                  ({
                    implements: "implemented",
                    consumes: "consumed",
                    changes: "changed",
                  })[t.relation] + ' by <a href="' +
                  appPath(state.projectId, "ticket", t.ticketId) +
                  '" data-ticket-id="' + esc(t.ticketId) + '">' + esc(t.title) +
                  "</a>"
                ).join(" · ") + "</div>"
                : "") +
              "</li>";
          }).join("") + "</ul></section>"
        : '<section class="section"><h2>Components</h2><p class="lead">No components yet. Agents add them with <code>plantool component add</code>, then <code>plantool contract set</code> and <code>plantool codeplan add</code>.</p></section>';
      const types = d.types.length
        ? '<section class="section"><h2>Types</h2><ul class="component-list">' +
          d.types.map((x) =>
            '<li class="component"><div><code class="component-name">' +
            esc(x.name) + '</code> <span class="md-type">v' + x.version +
            '</span></div><div class="plan-meta"><code>' +
            esc(schemaText(x.schema)) + "</code></div></li>"
          ).join("") + "</ul></section>"
        : "";
      host.innerHTML = summary + diags + comps + types;
      wire(host, live);
    } catch (error) {
      if (live()) {
        host.innerHTML =
          '<p class="error-box" role="alert">The design could not be loaded: ' +
          esc(errorMessage(error)) + "</p>";
      }
    }
  }

  return { loadContextPacket, loadTicketPlan, loadDesign, schemaText };
}
export function browserDesignScript() {
  return [designPanelDecoders, createDesignPanels].map((fn) => fn.toString())
    .join("\n");
}
