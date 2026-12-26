import { labels, parse } from "./cli-arguments.ts";
import { lastOption, numberOption, scalarOption } from "./cli-values.ts";
import { contextCutLine, type createCliOutput } from "./cli-output.ts";
import { ValidationError } from "./errors.ts";
import { type KeywordSearchType, SEARCH_TYPES } from "./keyword-search.ts";
import type { Project } from "./project-api-types.ts";
import { TICKET_KINDS } from "./planning-types.ts";
import process from "node:process";

type Host = Pick<
  Project,
  | "semantic"
  | "tickets"
  | "fields"
  | "ticketKey"
  | "searchPage"
  | "context"
  | "validate"
  | "check"
>;
type Output = ReturnType<typeof createCliOutput>;
const record = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v);
const paths = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
function typesOf(
  values: string[] | undefined,
): KeywordSearchType[] | undefined {
  return values?.map((v) => {
    const type = SEARCH_TYPES.find((t) => t === v);
    if (!type) throw new ValidationError(`Unknown search type: ${v}`);
    return type;
  });
}
function ref(value?: string): string {
  if (!value?.trim()) {
    throw new ValidationError(
      "A ticket id or key is required, for example POKE-12",
    );
  }
  return value;
}
export async function readCommand(
  project: Host,
  command: string,
  sub: string | undefined,
  rest: readonly string[],
  out: Output,
): Promise<boolean> {
  if (
    ![
      "fields",
      "which",
      "check",
      "index",
      "similar",
      "search",
      "context",
      "validate",
    ].includes(command)
  ) return false;
  const args = [sub, ...rest].filter((x): x is string => !!x);
  if (command === "index") {
    // Support both index status --format json and the documented default-status form.
    const action = sub && !sub.startsWith("--") ? sub : "status";
    const { opts } = parse(sub && !sub.startsWith("--") ? rest : args);
    if (action === "status") {
      const s = await project.semantic.status();
      if (opts.format === "json") out(s, "json");
      else {console.log(
          s.available
            ? `Semantic index ready (${s.sources} sources, ${s.chunks} chunks, generation ${s.generation}${
              s.indexing ? ", updating" : ""
            }).`
            : `Semantic search unavailable: ${s.reason ?? s.error ?? s.status}`,
        );}
      return true;
    }
    if (action === "update" || action === "rebuild") {
      let last = 0;
      const r = await project.semantic
        [action === "rebuild" ? "rebuild" : "update"]({
          onProgress: ({ done, total }) => {
            if (process.stderr.isTTY && Date.now() - last > 500) {
              last = Date.now();
              process.stderr.write(`\rIndexing ${done}/${total} …`);
            }
          },
        });
      if (process.stderr.isTTY) process.stderr.write("\r");
      if (opts.format === "json") out(r, "json");
      else {console.log(
          `Index up to date: ${r.sources} sources, ${r.chunks} chunks (${r.changed} changed, ${r.embedded} texts embedded) with ${r.model}.`,
        );}
      return true;
    }
    throw new Error(`Unknown index command: ${action}`);
  }
  const { opts, positional } = parse(args);
  if (command === "fields") {
    const kinds = positional.length ? positional : TICKET_KINDS;
    const rows = Object.fromEntries(kinds.map((k) => [k, project.fields(k)]));
    if (opts.format === "json") {
      out(rows, "json");
      return true;
    }
    for (const k of kinds) {
      console.log(`${k}:`);
      for (const f of rows[k]) {
        console.log(
          `  ${f.name.padEnd(13)} ${
            (f.type + (f.values ? " (" + f.values.join("|") + ")" : "")).padEnd(
              22,
            )
          } ${f.help ?? f.label}${f.custom ? "  [project]" : ""}`,
        );
      }
    }
  } else if (command === "which") {
    const q = positional[0];
    if (!q) throw new Error("Usage: plantool which PATH");
    const norm = (x: string) =>
      x.replaceAll("\\", "/").replace(/^\.\//, "").replace(/\/+$/, "");
    const target = norm(q),
      hit = (f: string) => {
        const x = norm(f);
        return x === target || target.startsWith(x + "/") ||
          x.startsWith(target + "/");
      };
    const rows = (await project.tickets.list({ limit: Infinity })).map((t) => ({
      t,
      planned: paths(t.files).filter(hit),
      changed: paths(record(t.outcome) ? t.outcome.changedFiles : undefined)
        .filter(hit),
    }))
      .filter((r) => r.planned.length || r.changed.length).map((
        { t, planned, changed },
      ) => ({
        id: t.id,
        key: project.ticketKey(t),
        title: t.title,
        status: t.status,
        planned,
        changed,
      }));
    if (opts.format === "json") {
      out(rows, "json");
      return true;
    }
    console.log(
      rows.length
        ? rows.map((r) =>
          `${r.key ?? r.id}  ${r.status.padEnd(11)} ${r.title}${
            r.planned.length ? "  planned: " + r.planned.join(", ") : ""
          }${r.changed.length ? "  changed: " + r.changed.join(", ") : ""}`
        ).join("\n")
        : `No ticket mentions ${q}.`,
    );
  } else if (command === "check") {
    const r = await project.check();
    if (opts.format === "json") out(r, "json");
    else {
      for (const e of r.errors) console.log(`✗ ${e.code}  ${e.message}`);
      for (const w of r.warnings) console.log(`! ${w.code}  ${w.message}`);
      console.log(
        r.valid
          ? `Design is consistent (${r.warnings.length} warning(s)).`
          : `Design has ${r.errors.length} error(s) and ${r.warnings.length} warning(s).`,
      );
    }
    if (!r.valid) process.exitCode = 1;
  } else if (command === "similar") {
    const common = {
      limit: numberOption(opts, "limit", 5),
      minScore: numberOption(opts, "min", 0),
      minStrength: numberOption(opts, "strength", -Infinity),
    };
    const query = scalarOption(opts, "text");
    const rows = query !== undefined
      ? await project.semantic.similarText(query, common)
      : await project.semantic.similar(ref(positional[0]), common);
    if (opts.format === "json") {
      out(rows, "json");
      return true;
    }
    if (!rows.length) console.log("No similar tickets above the threshold.");
    for (const r of rows) {
      console.log(
        `${r.score.toFixed(2)}  z ${r.strength.toFixed(1).padStart(4)}  ${
          (r.key ?? r.id).padEnd(10)
        } ${r.title}${r.likelyOverlap ? "  ← likely overlap" : ""}${
          r.relation ? `  [${r.relation}]` : ""
        }`,
      );
    }
  } else if (command === "search") {
    const query = positional.join(" "),
      mode = scalarOption(opts, "mode") ?? "keyword",
      types = typesOf(labels(opts.type)),
      limit = numberOption(opts, "limit", 20);
    if (mode === "semantic" || mode === "hybrid") {
      const r = mode === "semantic"
        ? {
          mode: "semantic" as const,
          ...await project.semantic.search(query, { types, limit }),
        }
        : await project.semantic.hybrid(query, { types });
      const hits = r.hits.slice(0, limit);
      if (opts.format === "json") {
        out({ ...r, hits }, "json");
        return true;
      }
      if ("fallbackReason" in r && r.fallbackReason) {
        console.log(`(keyword only: ${r.fallbackReason})`);
      }
      if (!hits.length) console.log("No results.");
      for (const h of hits) {
        const t = h.type === "ticket"
          ? await project.tickets.get(h.id).then((x) => project.ticketKey(x))
            .catch(() => null)
          : null;
        const similarity = typeof h.similarity === "number"
          ? h.similarity.toFixed(2) + " "
          : "";
        console.log(
          `${(t ?? h.id.slice(0, 8)).padEnd(10)}  ${
            h.type.padEnd(8)
          }  ${similarity}${h.title}`,
        );
      }
    } else {
      if (mode !== "keyword") {
        throw new ValidationError(`Unknown search mode: ${mode}`);
      }
      const page = await project.searchPage(query, {
        offset: numberOption(opts, "offset", 0),
        limit,
        types,
      });
      if (opts.format === "json") {
        out(page, "json");
        return true;
      }
      if (!page.items.length) {
        console.log("No results.");
        return true;
      }
      for (const h of page.items) {
        console.log(
          `${("key" in h ? h.key ?? h.id : h.id).padEnd(10)}  ${
            h.type.padEnd(8)
          }  ${h.title}`,
        );
      }
      console.log(
        `${page.offset + 1}-${
          page.offset + page.items.length
        } of ${page.total}${
          page.nextOffset !== null ? `; next: --offset ${page.nextOffset}` : ""
        }`,
      );
    }
  } else if (command === "context") {
    const result = await project.context(ref(positional[0]), {
      budget: numberOption(opts, "budget", 24000),
    });
    if (result.truncated) console.error(contextCutLine(result));
    out(result, opts.format);
  } else {
    const result = await project.validate();
    out(result, opts.format);
    if (!result.valid) process.exitCode = 1;
  }
  return true;
}
