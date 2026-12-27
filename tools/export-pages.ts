// Public dashboard: deliberately project only an allowlist from the validated
// canonical roadmap. Never serialize or copy a raw ticket, config, or .plan file.
import { openProject } from "../src/project.ts";
import type {
  NextTicket,
  RoadmapStructureRow,
  TimelineItem,
} from "../src/planning-types.ts";
import type { Project } from "../src/project-api-types.ts";

const privateLabels = new Set(["private", "no-public", "confidential"]);
const cap = 10_000;
const html = (value: string | number) =>
  String(value).replace(
    /[&<>"']/g,
    (
      c,
    ) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    }[c]!),
  );

interface PublicTicket {
  anchor: string;
  key: string;
  title: string;
  status: string;
  kind: string;
  priority: string;
  rollup: string;
  depth: number;
  ready: boolean;
  blockers: string[];
  hiddenBlockers: number;
  reasons: string[];
  unblocks: string[];
}
interface PublicNext {
  anchor: string;
  effectivePriority: NextTicket["effectivePriority"];
  inherited: boolean;
}
interface PublicCompletion {
  anchor: string;
  completedAt: string;
  estimated: boolean;
}
interface PublicSnapshot {
  tickets: PublicTicket[];
  next: PublicNext[];
  timeline: PublicCompletion[];
  statuses: string[];
  revision: string | null;
  builtAt: string;
}

export async function collectRoadmap(
  project: Project,
): Promise<RoadmapStructureRow[]> {
  const validated = await project.validate();
  if (!validated.valid) {
    throw Error("Invalid Plantool project: refusing publication.");
  }
  let offset = 0;
  let snapshot: string | undefined;
  const rows: RoadmapStructureRow[] = [];
  do {
    const page = await project.roadmap.structure(null, {
      fields: "plan",
      limit: 200,
      offset,
      snapshot,
    });
    if (page.total > cap) throw Error("Roadmap exceeds public export limit.");
    if (snapshot !== undefined && page.snapshot !== snapshot) {
      throw Error("Roadmap changed during export.");
    }
    rows.push(...page.items);
    snapshot = page.snapshot;
    if (page.nextOffset === null) {
      if (rows.length !== page.total) throw Error("Incomplete roadmap.");
      break;
    }
    if (page.nextOffset <= offset) throw Error("Invalid roadmap pagination.");
    offset = page.nextOffset;
  } while (rows.length <= cap);
  return rows;
}

/** Same paginated canonical timeline used by the CLI; never expose its raw outcomes. */
export async function collectTimeline(
  project: Project,
): Promise<TimelineItem[]> {
  const rows: TimelineItem[] = [];
  let offset = 0, snapshot: string | undefined;
  do {
    const page = await project.timeline({
      order: "desc",
      limit: 200,
      offset,
      snapshot,
    });
    if (page.total > cap) throw Error("Timeline exceeds public export limit.");
    if (snapshot !== undefined && page.snapshot !== snapshot) {
      throw Error("Timeline changed during export.");
    }
    rows.push(...page.items);
    snapshot = page.snapshot;
    if (page.nextOffset === null) {
      if (rows.length !== page.total) throw Error("Incomplete timeline.");
      return rows;
    }
    if (page.nextOffset <= offset) throw Error("Invalid timeline pagination.");
    offset = page.nextOffset;
  } while (rows.length <= cap);
  throw Error("Incomplete timeline.");
}
// The canonical graph explains readiness with human-readable strings that may
// contain private titles, ids and agent names. Only fixed labels leave this
// boundary; unknown reasons fail closed to a generic label, never raw text.
function publicReasons(row: RoadmapStructureRow): string[] {
  if (row.ready || row.status === "done" || row.status === "cancelled") {
    return [];
  }
  const labels = row.readyReasons.map((reason) => {
    if (
      reason.startsWith("blocked by ") ||
      /^(ancestor [^ ]+ is blocked by |waits for provider ticket)/.test(reason)
    ) return "Dependency";
    if (
      /^(ticket is still in planning|ancestor [^ ]+ is in planning)/.test(
        reason,
      )
    ) return "Planning";
    if (/^\d+ open child ticket/.test(reason)) return "Open child work";
    if (reason.startsWith("waits for the decision")) return "Decision required";
    if (reason.startsWith("a person has to make")) {
      return "Human decision required";
    }
    if (reason.startsWith("options are answers")) {
      return "Decision option (not work)";
    }
    if (reason.startsWith("claimed by ")) return "Active reservation";
    if (reason.includes("decision transition requires recovery")) {
      return "Decision recovery required";
    }
    if (/^ancestor [^ ]+ is cancelled/.test(reason)) return "Cancelled parent";
    if (reason === "parent cycle detected") return "Invalid hierarchy";
    return "Other readiness requirement";
  });
  return [...new Set(labels.length ? labels : ["Other readiness requirement"])];
}
// The API produces preorder rows. Excluding a parent excludes descendants.
// Public anchors are generated, so even hidden/legacy identifiers never leak.
export function publicSnapshot(
  rows: readonly RoadmapStructureRow[],
  revision: string | null,
  builtAt: Date,
  ranked: readonly NextTicket[],
  completed: readonly TimelineItem[] = [],
): PublicSnapshot {
  if (revision !== null && !/^[a-f0-9]{40,64}$/i.test(revision)) {
    throw Error("Invalid Git revision.");
  }
  if (!Number.isFinite(builtAt.getTime())) throw Error("Invalid build time.");
  const hidden = new Set<string>();
  const visible = [];
  for (const row of rows) {
    if (
      row.parentId && hidden.has(row.parentId) ||
      row.labels.some((label) => privateLabels.has(label.toLowerCase().trim()))
    ) {
      hidden.add(row.id);
      continue;
    }
    visible.push(row);
  }
  const anchors = new Map(
    visible.map((row, i) => [row.id, "ticket-" + (i + 1)]),
  );
  const tickets = visible.map((row): PublicTicket => {
    const blockers = row.blockedBy.map(({ id }) => anchors.get(id)).filter((
      v,
    ): v is string => !!v);
    return {
      anchor: anchors.get(row.id)!,
      key: row.key ?? "Unnumbered",
      title: row.title,
      status: row.status,
      kind: row.kind,
      priority: row.priority,
      rollup: row.rollup,
      depth: row.depth,
      ready: row.ready,
      blockers: [...new Set(blockers)],
      hiddenBlockers: row.blockedBy.filter(({ id }) => !anchors.has(id)).length,
      reasons: publicReasons(row),
      unblocks: [],
    };
  });
  const byAnchor = new Map(tickets.map((t) => [t.anchor, t]));
  for (const ticket of tickets) {
    if (ticket.status === "done" || ticket.status === "cancelled") continue;
    for (const anchor of ticket.blockers) {
      byAnchor.get(anchor)?.unblocks.push(ticket.anchor);
    }
  }
  // Only public anchors and allowed ranking metadata survive. Raw reasons, paths,
  // private ranks, agent names and IDs from next() must never reach the artifact.
  const next = ranked.flatMap((item): PublicNext[] => {
    const anchor = anchors.get(item.id);
    return anchor
      ? [{
        anchor,
        effectivePriority: item.effectivePriority,
        inherited: item.effectivePriority !== item.priority,
      }]
      : [];
  });
  // Preserve the canonical order but filter private tickets and inconsistent
  // rows; never use timeline title, parent information or outcome in the artifact.
  const timeline = completed.flatMap((item): PublicCompletion[] => {
    const anchor = anchors.get(item.id);
    if (
      !anchor || byAnchor.get(anchor)?.status !== "done" ||
      !Number.isFinite(Date.parse(item.completedAt))
    ) return [];
    return [{
      anchor,
      completedAt: new Date(item.completedAt).toISOString(),
      estimated: item.completionSource === "updatedAt",
    }];
  });
  return {
    tickets,
    next,
    timeline,
    statuses: [...new Set(tickets.map((t) => t.status))].sort(),
    revision,
    builtAt: builtAt.toISOString(),
  };
}

export function renderPage(snapshot: PublicSnapshot): string {
  const { tickets, next, timeline, statuses, revision, builtAt } = snapshot;
  const byAnchor = new Map(tickets.map((t) => [t.anchor, t]));
  const done = tickets.filter((t) => t.status === "done").length;
  const active = tickets.filter((t) => t.status === "in_progress").length;
  const ready = tickets.filter((t) => t.ready).length;
  const blocked =
    tickets.filter((t) =>
      t.reasons.length && (t.blockers.length || t.hiddenBlockers)
    ).length;
  const number = (n: number) => html(n);
  const knownClass = (status: string) =>
    ["done", "todo", "in_progress", "in_planning", "cancelled"].includes(status)
      ? status
      : "other";
  const rows = tickets.map((t) => {
    const dependencyLinks = t.blockers.map((a) =>
      '<a href="#' + html(a) + '">' +
      html(byAnchor.get(a)?.key ?? "Blocked ticket") + "</a>"
    ).join(", ");
    const hidden = t.hiddenBlockers
      ? (dependencyLinks ? " · " : "") + number(t.hiddenBlockers) +
        " nonpublic blocker(s)"
      : "";
    const blockers = dependencyLinks + hidden;
    const impact = t.unblocks.slice(0, 5).map((a) =>
      '<a href="#' + html(a) + '">' + html(byAnchor.get(a)?.key ?? "Ticket") +
      "</a>"
    ).join(", ");
    const waiting = t.reasons.length > 0;
    const dependencyBlocked = waiting &&
      !!(t.blockers.length || t.hiddenBlockers);
    return '<li id="' + html(t.anchor) + '" class="ticket" data-status="' +
      html(t.status) + '" data-ready="' + html(String(t.ready)) +
      '" data-blocked="' + String(dependencyBlocked) +
      '" data-waiting="' + String(waiting) +
      '" style="--depth:' + Math.min(Math.max(0, t.depth), 6) + '">' +
      '<div class="primary"><a class="key" href="#' + html(t.anchor) + '">' +
      html(t.key) + "</a><h2>" + html(t.title) + '</h2><span class="kind">' +
      html(t.kind) + "</span></div>" +
      '<div class="meta"><span class="badge ' + knownClass(t.status) + '">' +
      html(t.status.replaceAll("_", " ")) + '</span><span class="priority">' +
      html(t.priority) + "</span>" +
      (t.rollup !== t.status
        ? "<span>Rollup: " + html(t.rollup.replaceAll("_", " ")) + "</span>"
        : "") +
      (t.ready ? '<span class="ready">Ready</span>' : "") + (dependencyBlocked
        ? '<span class="blockers">Blocked by ' + blockers + "</span>"
        : "") +
      (waiting
        ? '<span class="waiting-reason">Not ready: ' +
          html(t.reasons.join(" · ")) + "</span>"
        : "") +
      (impact
        ? '<span class="impact">Unblocks ' + impact + (t.unblocks.length > 5
          ? " + " + number(t.unblocks.length - 5) + " more"
          : "") +
          "</span>"
        : "") +
      "</div></li>";
  }).join("\n");
  const nextRows = next.slice(0, 10).map((entry) => {
    const ticket = byAnchor.get(entry.anchor);
    if (!ticket) throw Error("Next queue references an unknown public ticket.");
    return '<li class="next-item"><a href="#' + html(entry.anchor) +
      '"><span class="next-key">' + html(ticket.key) + "</span> " +
      html(ticket.title) + '</a><span class="next-priority">' +
      html(entry.effectivePriority) + (entry.inherited ? " · inherited" : "") +
      "</span></li>";
  }).join("\n");
  const nextSection = nextRows
    ? '<ol class="next-list">' + nextRows + "</ol>" +
      (next.length > 10
        ? '<p class="next-note">Showing the first 10 of ' +
          number(next.length) + " public candidates.</p>"
        : "")
    : '<p class="next-empty">No public tickets are currently ready to start.</p>';
  const completionList = (entries: PublicCompletion[]) =>
    entries.length
      ? '<ol class="completion-list">' + entries.map((entry) => {
        const t = byAnchor.get(entry.anchor);
        if (!t) throw Error("Timeline references an unknown public ticket.");
        return '<li><time datetime="' + html(entry.completedAt) + '">' +
          html(entry.completedAt.slice(0, 10)) + "</time>" +
          (entry.estimated
            ? ' <span class="estimate" title="Estimated from last update">estimated</span>'
            : "") +
          ' <a href="#' + html(entry.anchor) + '">' + html(t.key) + " · " +
          html(t.title) + "</a></li>";
      }).join("") + "</ol>"
      : '<p class="lead">No public completions yet.</p>';
  const milestones = timeline.filter((t) =>
    byAnchor.get(t.anchor)?.kind === "feature"
  );
  const timelineSection =
    '<section class="next-panel timeline-panel" aria-label="Public completion timeline"><div class="next-heading"><h2>Progress over time</h2><span>' +
    number(timeline.length) +
    ' public completions</span></div><p>Canonical completion dates, newest first. Legacy dates marked estimated. Only visible tickets are included.</p><div class="timeline-columns"><div><h3>Completed milestones</h3>' +
    completionList(milestones.slice(0, 6)) +
    "</div><div><h3>Recent completions</h3>" +
    completionList(timeline.slice(0, 8)) + "</div></div></section>";
  // No dynamic project data enters a script or CSS expression.
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Plantool · Roadmap</title><style>
:root{color-scheme:dark;--bg:#101317;--panel:#1a2028;--line:#303946;--text:#e9edf4;--muted:#a3afbf;--accent:#82dfbc;--blue:#8ebeff}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:15px/1.5 system-ui,sans-serif}main{max-width:1120px;padding:32px 18px 56px;margin:auto}header{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap}h1{font-size:clamp(28px,5vw,40px);margin:0;letter-spacing:-.03em}p{color:var(--muted);margin:6px 0 16px}.label{letter-spacing:.14em;text-transform:uppercase;font-size:12px;color:var(--accent);font-weight:700}.source{text-align:right;font-size:12px;color:var(--muted)}code{color:var(--blue)}.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(125px,1fr));gap:10px;margin:18px 0}.card{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:14px;color:var(--muted)}.card strong{display:block;color:var(--text);font-size:26px}.filters{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:20px 0}input,select{background:var(--panel);color:var(--text);border:1px solid var(--line);border-radius:8px;padding:10px;font:inherit}input{flex:1;min-width:170px}.filters label{font-size:12px;color:var(--muted)}ul{list-style:none;padding:0;margin:0}.ticket{margin:0 0 7px calc(var(--depth)*min(15px,2vw));padding:12px 14px;background:var(--panel);border:1px solid var(--line);border-left:3px solid #53667c;border-radius:8px;overflow-wrap:anywhere;scroll-margin-top:12px}.ticket:target{outline:2px solid var(--accent)}.primary,.meta{display:flex;align-items:center;gap:8px;flex-wrap:wrap}.primary h2{flex:1;font-size:15px;font-weight:600;margin:0}.key,a{color:var(--blue);text-decoration:none}.key:hover,a:hover{text-decoration:underline}.key,.kind,.meta{font-size:12px}.kind,.priority,.meta{color:var(--muted)}.meta{margin-top:7px}.badge{display:inline-block;padding:2px 8px;border-radius:99px;background:#313b48;color:#e3e9f1}.badge.done{background:#1d4437;color:#9be8c7}.badge.in_progress{background:#243e60;color:#a8cdff}.badge.cancelled{opacity:.7}.badge.in_planning{background:#454027;color:#f1d98e}.ready{color:var(--accent)}.blockers{color:#f2c08a}.waiting-reason{color:#f2c08a}.impact{color:var(--accent)}.bottom{border-top:1px solid var(--line);margin-top:24px;padding-top:12px;color:var(--muted);font-size:12px}[hidden]{display:none!important}@media(max-width:600px){main{padding-top:20px}.source{text-align:left}.ticket{margin-left:calc(var(--depth)*5px)}.primary h2{flex-basis:100%}}
.next-panel{border:1px solid var(--line);border-radius:12px;padding:18px 20px;margin:18px 0;background:var(--panel)}.next-heading{display:flex;align-items:baseline;gap:12px;flex-wrap:wrap}.next-heading h2{margin:0;font-size:21px}.next-heading span{color:var(--accent);font-size:12px;font-weight:600}.next-panel p{margin:7px 0 12px;font-size:13px}.next-list{margin:0;padding-left:23px}.next-item{padding:9px 0;border-top:1px solid var(--line)}.next-item::marker{color:var(--accent);font-weight:700}.next-item a{overflow-wrap:anywhere}.next-key{font-family:ui-monospace,monospace;font-size:12px}.next-priority{display:inline-block;margin-left:10px;font-size:12px;background:#313b48;border-radius:20px;padding:2px 8px;color:var(--text)}.next-panel .next-note,.next-panel .next-empty{margin-bottom:0}.timeline-columns{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,290px),1fr));gap:18px}.timeline-columns h3{margin:8px 0;font-size:15px}.completion-list{list-style:none;padding:0;margin:0}.completion-list li{padding:7px 0;border-top:1px solid var(--line);overflow-wrap:anywhere}.completion-list time,.estimate{font-size:12px;color:var(--muted)}
</style></head><body><main>
<header><div><div class="label">Plantool · Public snapshot</div><h1>Roadmap</h1><p>Read-only view of the committed plan. Changes are made in the local Plantool CLI or UI.</p></div><div class="source">Build <time datetime="${
    html(builtAt)
  }">${html(builtAt)}</time><br>Git <code data-revision="${
    html(revision ?? "")
  }">${html(revision?.slice(0, 7) ?? "local")}</code></div></header>
<section class="cards" aria-label="Roadmap overview"><div class="card"><strong>${
    number(tickets.length)
  }</strong>Tickets</div><div class="card"><strong>${
    number(done)
  }</strong>Done</div><div class="card"><strong>${
    number(active)
  }</strong>In progress</div><div class="card"><strong>${
    number(ready)
  }</strong>Ready</div><div class="card"><strong>${
    number(blocked)
  }</strong>Blocked</div></section>
<section class="next-panel" aria-label="Next actionable tickets"><div class="next-heading"><h2>Next up</h2><span>Agent queue · ${
    number(next.length)
  } public ready</span></div><p>Same ranking as <code>plantool next</code>: effective priority, unblocking impact, active work and age. Public candidates from the committed plan, evaluated at build time (not local worktree claims).</p>${nextSection}</section>
${timelineSection}
<div class="filters"><input id="search" aria-label="Search tickets" type="search" placeholder="Find ticket or title…"><select id="status" aria-label="Filter tickets"><option value="">All statuses</option>${
    statuses.map((status) =>
      '<option value="' + html(status) + '">' +
      html(status.replaceAll("_", " ")) + "</option>"
    ).join("")
  }<option value="__ready">Ready</option><option value="__blocked">Dependency blocked</option><option value="__waiting">Not ready (all reasons)</option></select><span id="count" aria-live="polite">${
    number(tickets.length)
  } shown</span></div>
<ul id="rows" aria-label="Tickets">${rows}</ul>
<div class="bottom">Snapshot contains only public ticket summaries, fixed readiness categories, public dependency references and completion dates. It does not expose descriptions, comments, assignees, code plans, logs, project paths, or editable records.</div>
</main><script>
(()=>{const q=document.getElementById('search'),s=document.getElementById('status'),count=document.getElementById('count'),rows=Array.from(document.querySelectorAll('.ticket'));function filter(){let n=0;const query=q.value.trim().toLowerCase(),state=s.value;for(const row of rows){const ok=(!query||row.textContent.toLowerCase().includes(query))&&(!state||state==='__ready'&&row.dataset.ready==='true'||state==='__blocked'&&row.dataset.blocked==='true'||row.dataset.status===state);row.hidden=!ok;if(ok)n++;}count.textContent=n+' shown';}q.addEventListener('input',filter);s.addEventListener('change',filter);window.addEventListener('hashchange',()=>{const row=document.getElementById(location.hash.slice(1));if(row&&row.hidden){q.value='';s.value='';filter();row.scrollIntoView();}});})();
</script></body></html>`;
}

export async function writePublicPage(
  project: Project,
  output: string,
  revision: string | null,
  builtAt: Date,
): Promise<number> {
  const rows = await collectRoadmap(project);
  const ranked = await project.next({
    limit: Infinity,
    now: builtAt.getTime(),
    includeSharedClaims: false,
  });
  const completed = await collectTimeline(project);
  const data = publicSnapshot(rows, revision, builtAt, ranked, completed);
  // A fixed artifact directory cannot contain unrelated files or symlinks.
  await Deno.mkdir(output, { recursive: true });
  const dir = await Deno.lstat(output);
  if (!dir.isDirectory || dir.isSymlink) {
    throw Error("Unsafe output directory.");
  }
  for await (const entry of Deno.readDir(output)) {
    if (
      !entry.isFile || entry.isSymlink ||
      !["index.html", ".nojekyll"].includes(entry.name)
    ) {
      throw Error(
        "Unexpected file in public artifact directory: " + entry.name,
      );
    }
  }
  await Deno.writeTextFile(output + "/index.html", renderPage(data));
  await Deno.writeTextFile(output + "/.nojekyll", "");
  return data.tickets.length;
}

if (import.meta.main) {
  const project: Project = await openProject({ cwd: Deno.cwd() });
  if (project.root !== Deno.cwd()) {
    throw Error("Run the exporter at the project root.");
  }
  const count = await writePublicPage(
    project,
    "dist/plantool-pages",
    Deno.env.get("GITHUB_SHA") ?? null,
    new Date(),
  );
  console.log(
    "Public roadmap exported: dist/plantool-pages (" + count + " tickets).",
  );
}
