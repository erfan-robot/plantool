import { labels, parse } from "./cli-arguments.ts";
import { lastOption, scalarOption } from "./cli-values.ts";
import type { createCliOutput } from "./cli-output.ts";
import type {
  BlueprintDescription,
  BlueprintExpectOptions,
} from "./blueprints.ts";
import type { ChecklistCoverage, ChecklistItemState } from "./checklists.ts";
import type { Project } from "./project-api-types.ts";
import { PlanError, ValidationError } from "./errors.ts";
type Host = Pick<Project, "blueprints" | "checklists">;
type Output = ReturnType<typeof createCliOutput>;
function required(v: string | undefined, message: string): string {
  if (!v?.trim()) throw new ValidationError(message);
  return v;
}
function fieldType(v: string | undefined): BlueprintExpectOptions["type"] {
  if (
    v === undefined || v === "text" || v === "list" || v === "number" ||
    v === "bool" || v === "enum"
  ) return v;
  throw new ValidationError(
    "Custom field type must be text, number, bool, list or enum",
  );
}
function requireCoverage(c: ChecklistCoverage | undefined): ChecklistCoverage {
  if (!c) throw new PlanError("Checklist application returned no coverage");
  return c;
}
export async function methodsCommand(
  project: Host,
  command: string,
  sub: string | undefined,
  args: readonly string[],
  out: Output,
): Promise<boolean> {
  if (command === "blueprint") {
    const defaultList = sub?.startsWith("--");
    const { opts, positional } = parse(
      sub?.startsWith("--") ? [sub, ...args] : args,
    );
    const action = defaultList ? undefined : sub;
    const fmt = opts.format;
    if (action === "list" || action === undefined) {
      const all = await project.blueprints.list();
      if (fmt === "json") {
        out(all, "json");
        return true;
      }
      for (const b of all) {
        console.log(
          `${b.kind.padEnd(9)} expects ${b.expects.join(", ")}${
            b.optional.length ? "; optional " + b.optional.join(", ") : ""
          }${b.template ? "; has a description template" : ""}${
            b.source === "project" ? "  [project]" : ""
          }`,
        );
      }
      return true;
    }
    if (sub === "show") {
      const b = await project.blueprints.get(positional[0]);
      if (fmt === "json") {
        out(b, "json");
        return true;
      }
      console.log(
        `${b.kind} — ${b.title ?? ""}${
          b.source === "project" ? "  [project]" : ""
        }\n${b.description ?? ""}\n`,
      );
      for (const e of b.expects) {
        console.log(
          `  ${e.field.padEnd(13)} ${e.optional ? "optional" : "expected"}${
            e.when === "leaf" ? " (tickets without children)" : ""
          }  ${e.hint ?? ""}`,
        );
      }
      if (b.template) console.log(`\nDescription template:\n${b.template}`);
      return true;
    }
    if (sub === "status") {
      const e = await project.blueprints.expected(positional[0]);
      if (fmt === "json") {
        out(e, "json");
        return true;
      }
      if (!e.blueprint) {
        console.log(`No blueprint for kind ${e.kind}.`);
        return true;
      }
      console.log(`Blueprint ${e.kind}`);
      for (const i of e.items) {
        console.log(
          `  ${i.filled ? "✓" : i.optional ? "–" : "○"} ${i.field.padEnd(13)} ${
            i.filled ? "" : i.optional ? "optional, empty: " : "missing: "
          }${i.filled ? "" : i.hint + "  [" + i.flag + "]"}`,
        );
      }
      return true;
    }
    if (sub === "check") {
      const rows = await project.blueprints.check();
      if (fmt === "json") {
        out(rows, "json");
        return true;
      }
      console.log(
        rows.length
          ? rows.map((r) =>
            `! ${r.key ?? r.ticketId} (${r.kind}) "${r.title}" lacks ${
              r.missing.join(", ")
            }`
          ).join("\n")
          : "Every open ticket has what its blueprint expects.",
      );
      return true;
    }
    if (sub === "init") {
      const r = await project.blueprints.init(positional[0]);
      out(
        fmt === "json"
          ? r
          : `Wrote ${r.file}; edit expects and template to fit this project.`,
        fmt,
      );
      return true;
    }
    const sections = (b: BlueprintDescription) =>
      b.expects.map((e) =>
        `  ${e.field.padEnd(13)} ${e.optional ? "optional" : "expected"}${
          e.leaf ? " (tickets without children)" : ""
        }  ${e.hint}`
      ).join("\n");
    if (sub === "expect") {
      if (!positional[1]) {
        throw new Error(
          "Usage: plantool blueprint expect KIND FIELD [--hint TEXT] [--optional|--required] [--leaf] [--before FIELD] [--type text|list|number|bool|enum] [--values a,b] [--label TEXT]",
        );
      }
      const r = await project.blueprints.expect(positional[0], positional[1], {
        hint: lastOption(opts, "hint"),
        optional: opts.optional ? true : opts.required ? false : undefined,
        leaf: opts.leaf ? true : undefined,
        before: lastOption(opts, "before"),
        type: fieldType(lastOption(opts, "type")),
        values: labels(opts.values),
        label: lastOption(opts, "label"),
      });
      if (fmt === "json") {
        out(r, "json");
        return true;
      }
      console.log(
        `${
          r.created ? `Created the project field ${positional[1]}. ` : ""
        }A ${r.kind} now has these sections:\n${sections(r)}`,
      );
      return true;
    }
    if (sub === "drop") {
      if (!positional[1]) {
        throw new Error("Usage: plantool blueprint drop KIND FIELD");
      }
      const r = await project.blueprints.drop(positional[0], positional[1]);
      if (fmt === "json") {
        out(r, "json");
        return true;
      }
      console.log(`A ${r.kind} now has these sections:\n${sections(r)}`);
      return true;
    }
    if (sub === "template") {
      const { readFile } = await import("node:fs/promises");
      const text = opts.clear
        ? ""
        : opts.file !== undefined && opts.file !== true
        ? await readFile(
          required(lastOption(opts, "file"), "Template file is required"),
          "utf8",
        )
        : lastOption(opts, "text");
      if (text === undefined) {
        throw new Error(
          "Usage: plantool blueprint template KIND --text TEXT | --file PATH | --clear",
        );
      }
      const r = await project.blueprints.save(positional[0], {
        template: text,
      });
      if (fmt === "json") {
        out(r, "json");
        return true;
      }
      console.log(
        r.template
          ? `New ${r.kind} tickets start with this description:\n${r.template}`
          : `New ${r.kind} tickets start with an empty description.`,
      );
      return true;
    }
    if (sub === "reset") {
      const r = await project.blueprints.reset(positional[0]);
      if (fmt === "json") {
        out(r, "json");
        return true;
      }
      console.log(
        r.reset
          ? `The built-in ${r.kind} blueprint applies again.`
          : `The ${r.kind} blueprint was not changed in this project; nothing to reset.`,
      );
      return true;
    }
    throw new Error(
      "Usage: plantool blueprint list|show KIND|status TICKET|check|init KIND|expect KIND FIELD|drop KIND FIELD|template KIND|reset KIND",
    );
  }
  if (command === "checklist") {
    const { opts, positional } = parse(args);
    const fmt = opts.format;
    const icon: Record<ChecklistItemState, string> = {
      done: "✓",
      planned: "•",
      answered: "✓",
      skipped: "–",
      cancelled: "×",
      open: "○",
    };
    const statusText = (c: ChecklistCoverage) => {
      if (!c.checklist) {
        return "No checklist on this ticket. Try: plantool checklist suggest " +
          positional[0];
      }
      const lines = [
        `Checklist ${c.checklist.name}${
          c.checklist.title ? " (" + c.checklist.title + ")" : ""
        }`,
      ];
      for (const i of c.items) {
        lines.push(
          `  ${icon[i.state]} ${i.id.padEnd(18)} ${i.title}${
            i.optional ? " (optional)" : ""
          }${i.ticket ? "  → " + (i.ticket.key ?? i.ticket.id) : ""}${
            i.reason ? "  — skipped: " + i.reason : ""
          }${i.answer ? "  — on the ticket: " + i.answer : ""}`,
        );
      }
      if (c.missing.length) lines.push(`Missing: ${c.missing.join(", ")}`);
      if (c.undecided.length) {
        lines.push(
          `Undecided optional items: ${
            c.undecided.join(", ")
          } (apply with --only, or skip with a reason)`,
        );
      }
      return lines.join("\n");
    };
    if (sub === "list") {
      const all = await project.checklists.list();
      if (fmt === "json") {
        out(all, "json");
        return true;
      }
      for (const b of all) {
        console.log(
          `${b.name.padEnd(14)} ${String(b.items).padStart(2)} items  ${
            b.source === "project" ? "[project] " : ""
          }${b.description}${b.extends ? " (extends " + b.extends + ")" : ""}`,
        );
      }
      return true;
    }
    if (sub === "show") {
      const b = await project.checklists.get(positional[0]);
      if (fmt === "json") {
        out(b, "json");
        return true;
      }
      console.log(`${b.name} — ${b.title ?? ""}\n${b.description ?? ""}\n`);
      for (const i of b.items) {
        console.log(
          `  ${i.id.padEnd(18)} ${i.title}${i.optional ? " (optional)" : ""}${
            i.from !== b.name ? "  [from " + i.from + "]" : ""
          }`,
        );
      }
      return true;
    }
    if (sub === "suggest") {
      const s = await project.checklists.suggest(positional[0]);
      if (fmt === "json") {
        out(s, "json");
        return true;
      }
      console.log(
        s.length
          ? s.map((x) => `${x.name}  (${x.title})`).join("\n")
          : "No checklist matches this ticket. See plantool checklist list.",
      );
      return true;
    }
    if (sub === "apply") {
      const r = await project.checklists.apply(positional[0], positional[1], {
        only: opts.only ? labels(opts.only) : undefined,
        includeOptional: !!opts.optional,
        dryRun: !!opts["dry-run"],
      });
      if (fmt === "json") {
        out(r, "json");
        return true;
      }
      if (opts["dry-run"]) {
        console.log(
          (r.create ?? []).length
            ? `Would create ${(r.create ?? []).length} child ticket(s):\n` +
              (r.create ?? []).map((c) =>
                `  ${c.item.padEnd(18)} ${c.title}${
                  c.optional ? " (optional)" : ""
                }`
              ).join("\n")
            : "Nothing to create; all chosen items are covered.",
        );
        return true;
      }
      console.log(
        r.created.length
          ? `Created ${r.created.length} child ticket(s):\n` +
            r.created.map((c) => `  ${c.key ?? c.id}  ${c.title}`).join("\n")
          : "Nothing to create; all chosen items are covered.",
      );
      if ((r.coverage?.undecided ?? []).length) {
        console.log(
          `Undecided optional items: ${
            (r.coverage?.undecided ?? []).join(", ")
          }`,
        );
      }
      return true;
    }
    if (sub === "attach") {
      const r = await project.checklists.apply(positional[0], positional[1], {
        only: [],
      });
      if (fmt === "json") {
        out(r, "json");
        return true;
      }
      console.log(statusText(requireCoverage(r.coverage)));
      return true;
    }
    if (sub === "answer" || sub === "unanswer") {
      const c = await project.checklists.answer(
        positional[0],
        positional[1],
        sub === "unanswer" ? null : (scalarOption(opts, "note") ?? ""),
      );
      if (fmt === "json") {
        out(c, "json");
        return true;
      }
      console.log(statusText(c));
      return true;
    }
    if (sub === "status") {
      const c = await project.checklists.coverage(positional[0]);
      if (fmt === "json") {
        out(c, "json");
        return true;
      }
      console.log(statusText(c));
      return true;
    }
    if (sub === "skip" || sub === "unskip") {
      const c = await project.checklists.skip(
        positional[0],
        positional[1],
        sub === "unskip" ? null : required(
          scalarOption(opts, "reason"),
          "Give a short reason why the item does not apply",
        ),
      );
      if (fmt === "json") {
        out(c, "json");
        return true;
      }
      console.log(statusText(c));
      return true;
    }
    if (sub === "check") {
      const w = await project.checklists.check();
      if (fmt === "json") {
        out(w, "json");
        return true;
      }
      console.log(
        w.length
          ? w.map((x) => `! ${x.message}`).join("\n")
          : "All checklist items are covered.",
      );
      return true;
    }
    if (sub === "init") {
      const r = await project.checklists.init(positional[0], {
        from: scalarOption(opts, "from"),
      });
      out(
        fmt === "json" ? r : `Wrote ${r.file}; edit it to fit this project.`,
        fmt,
      );
      return true;
    }
    throw new Error(
      "Usage: plantool checklist list|show|suggest|apply|status|skip|unskip|check|init",
    );
  }
  return false;
}
