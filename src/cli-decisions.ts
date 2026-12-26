import { items, labels, parse } from "./cli-arguments.ts";
import { lastOption, scalarOption } from "./cli-values.ts";
import type { createCliOutput } from "./cli-output.ts";
import { ValidationError } from "./errors.ts";
import type { DecisionEvaluation, DecisionOutcome } from "./decision-api.ts";
import {
  type DecisionOwner,
  TICKET_SIZES,
  type TicketSize,
} from "./decision-model.ts";
import type { Priority } from "./planning-types.ts";
import type { Project } from "./project-api-types.ts";
import process from "node:process";

type Host = Pick<Project, "decisions" | "tickets" | "checklists" | "ticketKey">;
type Output = ReturnType<typeof createCliOutput>;
function ref(v?: string): string {
  if (!v?.trim()) {
    throw new ValidationError(
      "A ticket id or key is required, for example POKE-12",
    );
  }
  return v;
}
function owner(v?: string): DecisionOwner | undefined {
  if (v === undefined || v === "human" || v === "agent") return v;
  throw new ValidationError("Decision owner must be human or agent");
}
function priority(v?: string): Priority | undefined {
  if (
    v === undefined || v === "low" || v === "normal" || v === "high" ||
    v === "urgent"
  ) return v;
  throw new ValidationError(`Invalid priority: ${v}`);
}
function size(v?: string): TicketSize | undefined {
  if (v === undefined) return;
  const s = TICKET_SIZES.find((x) => x === v);
  if (!s) throw new ValidationError("Invalid option size");
  return s;
}
function show(e: DecisionEvaluation | DecisionOutcome): void {
  console.log(
    `${e.key ?? e.id}  ${e.question}\n  ${e.status}; ${
      e.owner === "human" ? "a person decides" : "an agent may decide"
    }${
      e.reversible === true
        ? ", reversible"
        : e.reversible === false
        ? ", hard to reverse"
        : ""
    }${e.decideBy ? ", decide by " + e.decideBy : ""}`,
  );
  if (e.why) console.log(`  why: ${e.why}`);
  if (e.criteria.length) {
    console.log(
      `  criteria: ${
        e.criteria.map((c) => c.name + " ×" + c.weight).join(", ")
      }`,
    );
  }
  for (const o of e.options) {
    console.log(
      `  ${o.chosen ? "✓" : o.status === "cancelled" ? "×" : "•"} ${
        (o.key ?? "").padEnd(8)
      } ${o.title}${
        o.score !== null ? "  score " + Math.round(o.score * 100) + "%" : ""
      }  effort ${o.effort}${o.planned ? " (" + o.planned + " planned)" : ""}`,
    );
    for (const x of o.pros) console.log(`        + ${x}`);
    for (const x of o.cons) console.log(`        - ${x}`);
  }
  if (e.suggested && !e.chosen) {
    console.log(`  suggested: ${e.suggested.title} (${e.suggested.reason})`);
  }
  if (e.recommendation) {
    console.log(
      `  recommended by ${e.recommendation.by}: ${
        e.options.find((o) => o.id === e.recommendation?.option)?.title
      } — ${e.recommendation.why}`,
    );
  }
  if (e.chosen) {
    console.log(
      `  chosen: ${
        e.options.find((o) => o.id === e.chosen)?.title
      } — ${e.rationale}`,
    );
  }
  if ("activated" in e && e.activated.length) {
    console.log(
      `  now part of the plan: ${
        e.activated.map((t) => (t.key ?? t.id) + " " + t.title).join("; ")
      }`,
    );
  }
}
export async function decisionsCommand(
  project: Host,
  command: string,
  sub: string | undefined,
  rest: readonly string[],
  out: Output,
): Promise<boolean> {
  if (
    !["new", "ask", "option", "criteria", "recommend", "decide", "decisions"]
      .includes(command) ||
    (command === "option" && sub !== "add" && sub !== "score")
  ) return false;
  const { opts, positional } = parse(
    command === "option"
      ? rest
      : [sub, ...rest].filter((x): x is string => !!x),
  );
  const createdBy = process.env.PLANTOOL_AGENT || undefined;
  if (command === "new") {
    const title = positional.join(" ").trim();
    if (!title) {
      throw new Error(
        'Usage: plantool new "What you want to build" [--why TEXT] [--checklist product]',
      );
    }
    const checklist = lastOption(opts, "checklist") ?? "product";
    await project.checklists.get(checklist);
    const t = await project.tickets.create({
      title,
      kind: "feature",
      why: lastOption(opts, "why"),
      description: lastOption(opts, "description"),
      createdBy,
    });
    const r = await project.checklists.apply(t.id, checklist);
    if (opts.format === "json") {
      out({ ticket: t, ...r }, "json");
      return true;
    }
    console.log(`${project.ticketKey(t) ?? t.id}  ${title}`);
    for (const c of r.created) {
      console.log(`  ${(c.key ?? c.id).padEnd(8)} ${c.title}`);
    }
    const undecided = r.coverage?.undecided ?? [];
    if (undecided.length) {
      console.log(
        `Optional, decide later: ${
          undecided.join(", ")
        } (plantool checklist status ${project.ticketKey(t) ?? t.id})`,
      );
    }
    console.log(
      "\nNext: fill in the goal, add options to the decisions, then show the person: plantool decisions\nMethod: plantool guide",
    );
  } else if (command === "ask") {
    const r = await project.decisions.ask(positional.join(" "), {
      parentId: scalarOption(opts, "parent"),
      options: items(opts.options) ?? [],
      criteria: lastOption(opts, "criteria"),
      owner: owner(scalarOption(opts, "owner")),
      reversible: opts.reversible
        ? true
        : opts.irreversible
        ? false
        : undefined,
      decideBy: lastOption(opts, "decide_by"),
      why: lastOption(opts, "why"),
      blocks: labels(opts.blocks) ?? [],
      priority: priority(scalarOption(opts, "priority")),
      createdBy,
    });
    if (opts.format === "json") {
      out(r, "json");
      return true;
    }
    console.log(
      `decision ${
        project.ticketKey(r.decision) ?? r.decision.id
      }  ${r.decision.title}  (decided by ${r.decision.decision?.owner})`,
    );
    for (const o of r.options) {
      console.log(`  option ${project.ticketKey(o) ?? o.id}  ${o.title}`);
    }
  } else if (command === "option") {
    const id = ref(positional[0]);
    if (sub === "add") {
      const o = await project.decisions.addOption(id, {
        title: lastOption(opts, "title") ?? positional.slice(1).join(" "),
        why: lastOption(opts, "why"),
        pros: items(opts.pros) ?? [],
        cons: items(opts.cons) ?? [],
        risks: items(opts.risks),
        size: size(lastOption(opts, "size")),
        createdBy,
      });
      out(
        opts.format === "json"
          ? o
          : `option ${project.ticketKey(o) ?? o.id}  ${o.title}`,
        opts.format,
      );
    } else {
      const scores: Record<string, string> = Object.create(null);
      for (const s of positional.slice(1)) {
        const i = s.lastIndexOf("=");
        if (i < 1) throw new Error("Use criterion=score, e.g. performance=4");
        scores[s.slice(0, i)] = s.slice(i + 1);
      }
      const o = await project.decisions.score(id, scores);
      out(
        opts.format === "json"
          ? o
          : `Scored ${o.title}: ${
            Object.entries(o.option?.scores ?? {}).map(([k, v]) => k + "=" + v)
              .join(", ")
          }`,
        opts.format,
      );
    }
  } else if (command === "criteria") {
    const d = await project.decisions.setCriteria(
      ref(positional[0]),
      positional.slice(1).join(" "),
    );
    out(
      opts.format === "json"
        ? d
        : `Criteria: ${
          (d.decision?.criteria ?? []).map((c) => c.name + " ×" + c.weight)
            .join(", ")
        }`,
      opts.format,
    );
  } else if (command === "recommend" || command === "decide") {
    const id = ref(positional[0]), why = lastOption(opts, "why") ?? "";
    let e: DecisionEvaluation | DecisionOutcome;
    if (command === "recommend" && positional[1]) {
      e = await project.decisions.recommend(id, positional[1], {
        why,
        by: createdBy ?? scalarOption(opts, "by"),
      });
    } else if (command === "decide" && opts.reopen) {
      e = await project.decisions.reopen(id, {
        by: lastOption(opts, "by") ?? createdBy,
      });
    } else if (command === "decide" && positional[1]) {
      e = await project.decisions.decide(id, positional[1], {
        why,
        by: lastOption(opts, "by") ?? createdBy,
      });
    } else e = await project.decisions.evaluate(id);
    if (opts.format === "json") out(e, "json");
    else show(e);
  } else {
    const rows = await project.decisions.list({ all: !!opts.all });
    if (opts.format === "json") {
      out(rows, "json");
      return true;
    }
    if (!rows.length) console.log("No open decisions.");
    for (const r of rows) {
      console.log(
        `${r.owner === "human" && r.status === "open" ? "? " : "  "}${
          (r.key ?? r.id).padEnd(8)
        } ${r.question}  [${r.status}, ${r.owner}${
          r.options ? ", " + r.options + " options" : ", no options yet"
        }${
          r.recommendation
            ? ", recommended: " + r.recommendation
            : r.suggested
            ? ", suggested: " + r.suggested
            : ""
        }]`,
      );
    }
  }
  return true;
}
