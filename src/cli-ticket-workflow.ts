import {
  type CliOptions,
  type FlagValue,
  items,
  labels,
  one,
  parse,
} from "./cli-arguments.ts";
import {
  applyLinks,
  customFlags,
  fieldFlags,
  resolveLinks,
} from "./cli-metadata.ts";
import { createCliOutput, ticketText } from "./cli-output.ts";
import { gitFiles } from "./git-changed-files.ts";
import { PlanError, ValidationError } from "./errors.ts";
import { nextBatch } from "./next-batch.ts";
import {
  type Priority,
  type Ticket,
  TICKET_KINDS,
  type TicketKind,
  type TicketPatch,
} from "./planning-types.ts";
import type { Project } from "./project-api-types.ts";
import type { SemanticProjectHost } from "./semantic-api-types.ts";
import { relatedByEmbedding } from "./semantic-bridge.ts";

type Host =
  & SemanticProjectHost
  & Pick<
    Project,
    | "tickets"
    | "relations"
    | "fields"
    | "blueprints"
    | "context"
    | "next"
    | "decisions"
    | "claim"
    | "release"
    | "finish"
  >;
type Output = ReturnType<typeof createCliOutput>;

function text(
  value: FlagValue | undefined,
  flag: string,
  last = false,
): string | undefined {
  const candidate = last ? one(value) : value;
  if (candidate === undefined || typeof candidate === "string") {
    return candidate;
  }
  throw new ValidationError(`Expected a single text value for ${flag}`);
}
const scalar = (opts: CliOptions, name: string) =>
  text(opts[name], "--" + name);
const last = (opts: CliOptions, name: string) =>
  text(opts[name], "--" + name, true);
function kind(raw: string | undefined): TicketKind | undefined {
  if (raw === undefined) return undefined;
  const result = TICKET_KINDS.find((k) => k === raw);
  if (!result) throw new ValidationError(`Invalid ticket kind: ${raw}`);
  return result;
}
function priority(raw: string | undefined): Priority | undefined {
  if (
    raw === undefined || raw === "low" || raw === "normal" || raw === "high" ||
    raw === "urgent"
  ) return raw;
  throw new ValidationError(`Invalid priority: ${raw}`);
}
function ref(value?: string): string {
  if (!value?.trim()) {
    throw new ValidationError(
      "A ticket id or key is required, for example POKE-12",
    );
  }
  return value;
}
function numeric(
  opts: CliOptions,
  name: string,
  fallback?: number,
): number | undefined {
  const raw = scalar(opts, name);
  return raw === undefined ? fallback : Number(raw);
}
const agentName = (opts: CliOptions) =>
  scalar(opts, "agent") ?? Deno.env.get("PLANTOOL_AGENT");

async function relatedHints(
  project: Host,
  t: Ticket,
  opts: CliOptions,
): Promise<void> {
  if (opts.format === "json") return;
  const norm = (x: string) => x.toLocaleLowerCase().replace(/\s+/g, " ").trim();
  const words = (x: string) =>
    new Set(
      x.toLocaleLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) =>
        w.length >= 3
      ),
    );
  const mine = words(t.title);
  const others = (await project.tickets.list({ limit: Infinity })).filter((x) =>
    x.id !== t.id
  );
  const related = others.map((x) => {
    const w = words(x.title),
      common = [...mine].filter((v) => w.has(v)).length,
      union = new Set([...mine, ...w]).size;
    return {
      x,
      score: union ? common / union : 0,
      same: norm(x.title) === norm(t.title),
    };
  }).filter((r) => r.same || (r.score >= 0.5 && mine.size >= 2)).sort((a, b) =>
    Number(b.same) - Number(a.same) || b.score - a.score
  ).slice(0, 3);
  const label = (x: Ticket) => project.ticketKey(x) ?? x.id;
  if (
    Deno.env.get("PLANTOOL_SIMILAR") !== "off" && !related.some((r) => r.same)
  ) {
    const byMeaning = await relatedByEmbedding(project, t, others).catch(
      () => [],
    );
    for (const r of byMeaning) {
      if (!related.some((x) => x.x.id === r.ticket.id)) {
        related.push({ x: r.ticket, score: r.score, same: false });
      }
    }
  }
  if (related.length) {
    const twin = related.find((r) => r.same);
    console.error(
      twin
        ? `Note: a ticket with the same title exists: ${
          label(twin.x)
        }. If it is the same work, link it instead: plantool relation add ${
          label(t)
        } ${label(twin.x)} duplicates`
        : `Possibly related: ${
          related.map((r) => label(r.x)).join(", ")
        }. If one of them is the same work or a dependency, link it: plantool ticket update KEY --relates OTHER (or --blocked-by / --blocks), or plantool relation add ... implements|blocks|relates_to.`,
    );
  }
  const e = await project.blueprints.expected(t.id);
  if (e.missing.length) {
    console.error(
      `Expected for a ${e.kind}, still empty: ${
        e.items.filter((i) => !i.filled && !i.optional).map((i) =>
          `${i.field} (${i.flag})`
        ).join(", ")
      }. Add with plantool ticket update ${
        label(t)
      } …; plantool blueprint show ${e.kind} explains them.`,
    );
  }
}

export async function ticketCommand(
  project: Host,
  sub: string | undefined,
  args: readonly string[],
  out: Output,
): Promise<boolean> {
  if (
    sub === undefined ||
    !["create", "list", "show", "update", "move", "todo", "check"].includes(sub)
  ) return false;
  const { opts, positional } = parse(args);
  if (sub === "create") {
    const links = await resolveLinks(project, opts);
    const ticketKind = kind(last(opts, "kind")) ?? "task";
    const props = customFlags(project, ticketKind, opts);
    const title = last(opts, "title");
    if (!title?.trim()) throw new ValidationError("Ticket title is required");
    const t = await project.tickets.create({
      title,
      description: last(opts, "description"),
      status: scalar(opts, "status"),
      kind: ticketKind,
      priority: priority(scalar(opts, "priority")),
      labels: labels(opts.labels),
      parentId: scalar(opts, "parent") ?? null,
      createdBy: Deno.env.get("PLANTOOL_AGENT") || undefined,
      ...fieldFlags(opts),
      ...(props ? { properties: props } : {}),
    });
    await applyLinks(project, t.id, links, opts.format);
    await relatedHints(project, t, opts);
    out(t, opts.format, "ticket");
  } else if (sub === "list") {
    out(
      await project.tickets.list({
        status: scalar(opts, "status"),
        parentId: scalar(opts, "parent"),
        limit: numeric(opts, "limit", 5000),
      }),
      opts.format,
    );
  } else if (sub === "show") {
    const t = await project.tickets.get(ref(positional[0]));
    if (opts.format === "json") out(t, "json");
    else console.log(await ticketText(project, t));
  } else if (sub === "update") {
    const id = ref(positional[0]);
    const links = await resolveLinks(project, opts);
    const patch: TicketPatch = fieldFlags(opts);
    if (opts.title !== undefined) patch.title = last(opts, "title");
    if (opts.status !== undefined) patch.status = last(opts, "status");
    if (opts.description !== undefined) {
      patch.description = last(opts, "description");
    }
    if (opts.priority !== undefined) {
      patch.priority = priority(last(opts, "priority"));
    }
    if (opts.kind !== undefined) patch.kind = kind(last(opts, "kind"));
    if (opts.labels !== undefined) patch.labels = labels(opts.labels);
    // Appends/custom changes depend on a specific prior record; do not overwrite
    // intervening changes from another cooperating writer.
    const current = (opts.set !== undefined || opts.add_accept !== undefined ||
        opts.add_todo !== undefined)
      ? await project.tickets.getVersioned(id)
      : undefined;
    if (current) {
      const t = current.ticket;
      if (opts.set !== undefined) {
        patch.properties = customFlags(
          project,
          patch.kind ?? t.kind ?? "task",
          opts,
          t.properties,
        );
      }
      if (opts.add_accept !== undefined) {
        patch.acceptance = [
          ...(t.acceptance ?? []),
          ...(items(opts.add_accept) ?? []).map((text) => ({
            text,
            met: false,
          })),
        ];
      }
      if (opts.add_todo !== undefined) {
        patch.todos = [
          ...(t.todos ?? []),
          ...(items(opts.add_todo) ?? []).map((text) => ({ text, met: false })),
        ];
      }
    }
    const updated = await project.tickets.update(id, patch, {
      force: !!opts.force,
      expectedRevision: current?.revision,
    });
    if (links.length) await applyLinks(project, updated.id, links, opts.format);
    out(updated, opts.format, "ticket");
  } else if (sub === "move") {
    out(
      await project.tickets.move(
        ref(positional[0]),
        scalar(opts, "parent") ?? null,
      ),
      opts.format,
      "ticket",
    );
  } else {
    const current = await project.tickets.getVersioned(ref(positional[0]));
    const t = current.ticket, n = Number(positional[1]);
    const todo = sub === "todo";
    const list = [...(todo ? t.todos ?? [] : t.acceptance ?? [])];
    if (!Number.isInteger(n) || n < 1 || n > list.length) {
      throw new Error(
        todo
          ? `Usage: plantool ticket todo TICKET N [--undone | --text TEXT] (N from 1 to ${list.length})`
          : `Usage: plantool ticket check TICKET N [--unmet] (N from 1 to ${list.length})`,
      );
    }
    if (todo && opts.text !== undefined) {
      const label = scalar(opts, "text")?.trim();
      if (!label) throw new Error("A to-do needs text");
      list[n - 1] = { ...list[n - 1], text: label };
    } else {list[n - 1] = {
        ...list[n - 1],
        met: todo ? !opts.undone : !opts.unmet,
      };}
    await project.tickets.update(
      t.id,
      todo ? { todos: list } : { acceptance: list },
      { expectedRevision: current.revision },
    );
    console.log(
      list.map((a, i) => `${a.met ? "[x]" : "[ ]"} ${i + 1}. ${a.text}`).join(
        "\n",
      ),
    );
  }
  return true;
}

export async function workflowCommand(
  project: Host,
  command: string,
  args: readonly string[],
  out: Output,
): Promise<boolean> {
  if (!["next", "claim", "release", "done"].includes(command)) return false;
  const { opts, positional } = parse(args);
  if (command === "next") {
    if (positional[0] === "batch") {
      if (positional.length !== 1) throw new ValidationError("Usage: plantool next batch [--limit N] [--budget BYTES] [--parent ID] [--exclude IDS]");
      const result = await nextBatch(project, {
        limit: numeric(opts, "limit", 5),
        budget: numeric(opts, "budget", 24000),
        parentId: scalar(opts, "parent"),
        exclude: labels(opts.exclude),
      });
      if (opts.format === "json") out(result, "json");
      else {
        for (const [i, batch] of result.batches.entries()) {
          console.log(`Batch ${i+1} (${result.batchBytes[i]}/${result.budget} bytes, serial): ${batch.items.map(x => x.row.key ?? x.row.id).join(", ")}`);
        }
        if (!result.batches.length) console.log("No batches available.");
        for (const {row,reason} of result.deferred) console.log(`Deferred ${row.key ?? row.id}: ${reason}`);
        if (result.excluded.length) console.log(`Excluded: ${result.excluded.map(x=>x.key ?? x.id).join(", ")}`);
        if (result.unmatchedExclusions.length) console.log(`Unmatched exclusions: ${result.unmatchedExclusions.join(", ")}`);
        if (result.remainingReady) console.log(`${result.remainingReady} ready beyond candidate limit`);
      }
      return true;
    }
    const rows = await project.next({
      limit: numeric(opts, "limit", 5),
      parentId: scalar(opts, "parent"),
    });
    if (opts.format === "json") {
      out(rows, "json");
      return true;
    }
    const human = (await project.decisions.list()).filter((d) =>
      d.owner === "human" && d.status === "open"
    );
    if (!rows.length) console.log("No ready tickets.");
    rows.forEach((r, i) =>
      console.log(
        `${i + 1}. [${r.effectivePriority}] ${
          r.key ? r.key + " " : ""
        }${r.title}\n   ${r.id}  ${r.kind}${
          r.path.length ? "  in: " + r.path.join(" > ") : ""
        }\n   ${r.reasons.join("; ")}`,
      )
    );
    if (human.length) {
      console.log(
        `\n${human.length} decision(s) need a person: ${
          human.slice(0, 3).map((d) => (d.key ?? d.id) + " " + d.question).join(
            "; ",
          )
        }${human.length > 3 ? " …" : ""} (plantool decisions)`,
      );
    }
  } else if (command === "claim") {
    const agent = agentName(opts);
    if (!agent?.trim()) {
      throw new ValidationError("An agent name is required to claim a ticket");
    }
    const t = await project.claim(ref(positional[0]), {
      agent,
      leaseMinutes: numeric(opts, "lease"),
      force: !!opts.force,
    });
    if (!t.assignee) throw new PlanError("Claim succeeded without an assignee");
    out(
      opts.format === "json"
        ? t
        : `Claimed ${t.id} for ${t.assignee.agent} until ${t.assignee.expiresAt}`,
      opts.format,
    );
  } else if (command === "release") {
    const t = await project.release(ref(positional[0]), {
      agent: agentName(opts),
      force: !!opts.force,
    });
    out(opts.format === "json" ? t : `Released ${t.id}`, opts.format);
  } else {
    const changed = opts.changed !== undefined
      ? labels(opts.changed)
      : opts.files || opts.commit
      ? gitFiles(project.root, last(opts, "commit"))
      : undefined;
    const outcome: TicketPatch["outcome"] =
      (opts.note || opts.verified || changed || opts.commit)
        ? {
          ...(opts.note ? { summary: last(opts, "note") } : {}),
          ...(opts.verified ? { verifiedBy: last(opts, "verified") } : {}),
          ...(changed?.length ? { changedFiles: changed } : {}),
          ...(opts.commit ? { commits: labels(opts.commit) } : {}),
        }
        : undefined;
    if (!opts.note && opts.format !== "json") {
      console.error(
        "Note: no --note. A short note on what changed and how it was verified helps whoever picks this up next.",
      );
    }
    const r = await project.finish(ref(positional[0]), {
      note: last(opts, "note"),
      agent: agentName(opts),
      force: !!opts.force,
      outcome,
    });
    if (opts.format === "json") {
      out(r, "json");
      return true;
    }
    console.log(`Done ${r.ticket.id}  ${r.ticket.title}`);
    if (r.unblocked.length) {
      console.log("Now ready:");
      for (const x of r.unblocked) console.log(`  ${x.id}  ${x.title}`);
    }
  }
  return true;
}
