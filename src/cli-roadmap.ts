import { labels, parse } from "./cli-arguments.ts";
import { lastOption, numberOption, scalarOption } from "./cli-values.ts";
import type { createCliOutput } from "./cli-output.ts";
import { PlanError, ValidationError } from "./errors.ts";
import type { Project } from "./project-api-types.ts";
import type {
  RoadmapStructureOptions,
  TimelineOptions,
} from "./planning-types.ts";

type Host = Pick<
  Project,
  "tree" | "roadmap" | "timeline" | "relationGraph" | "deps"
>;
type Output = ReturnType<typeof createCliOutput>;
function pageTail(page: { nextOffset: number | null; snapshot: string }) {
  if (page.nextOffset !== null) {
    console.log(
      `More: --offset ${page.nextOffset} --snapshot ${page.snapshot}`,
    );
  }
}
function nodeLabel<
  T extends {
    id: string;
    key: string | null;
    title: string;
    contextOnly?: boolean;
  },
>(nodes: readonly T[], includeContext = false) {
  const map = new Map(nodes.map((n) => [n.id, n]));
  return (id: string): string => {
    const n = map.get(id);
    if (!n) throw new PlanError(`Graph references missing node ${id}`);
    return `${n.key ?? n.id} ${n.title}${
      includeContext && n.contextOnly ? " [context]" : ""
    }`;
  };
}
function fieldsOf(
  raw: string | undefined,
  fallback: NonNullable<RoadmapStructureOptions["fields"]>,
): NonNullable<RoadmapStructureOptions["fields"]> {
  const value = raw ?? fallback;
  if (value === "plan" || value === "row" || value === "full") return value;
  throw new ValidationError("fields must be 'plan', 'row', or 'full'");
}
function orderOf(
  raw: string | undefined,
): NonNullable<TimelineOptions["order"]> {
  const value = raw ?? "asc";
  if (value === "asc" || value === "desc") return value;
  throw new ValidationError("order must be 'asc' or 'desc'");
}
export async function roadmapCommand(
  project: Host,
  command: string,
  sub: string | undefined,
  rest: readonly string[],
  out: Output,
): Promise<boolean> {
  if (command === "roadmap" && sub === "backfill-completion") {
    const { opts } = parse(rest);
    out(
      await project.roadmap.backfillCompletion({ dryRun: !!opts["dry-run"] }),
      opts.format,
    );
    return true;
  }
  if (!["tree", "timeline", "graph", "deps"].includes(command)) return false;
  const { opts, positional } = parse(
    [sub, ...rest].filter((x): x is string => !!x),
  );
  if (command === "tree") {
    const enriched = opts.fields === "plan" ||
      [
        "status",
        "hide",
        "kind",
        "ready",
        "blocked",
        "query",
        "verbose",
        "snapshot",
      ].some((k) => opts[k] !== undefined);
    const options: RoadmapStructureOptions = {
      maxDepth: numberOption(opts, "max_depth", Infinity),
      limit: numberOption(opts, "limit", enriched ? 50 : 5000),
      offset: numberOption(opts, "offset", 0),
      fields: fieldsOf(
        scalarOption(opts, "fields"),
        enriched ? "plan" : "full",
      ),
    };
    if (!enriched) {
      out(await project.tree(positional[0] ?? null, options), opts.format);
      return true;
    }
    const page = await project.roadmap.structure(positional[0] ?? null, {
      ...options,
      status: labels(opts.status),
      hide: labels(opts.hide),
      kind: labels(opts.kind),
      ready: !!opts.ready,
      blocked: !!opts.blocked,
      query: lastOption(opts, "query"),
      snapshot: lastOption(opts, "snapshot"),
    });
    if (opts.format === "json") {
      out(page, "json");
      return true;
    }
    for (const row of page.items) {
      out([{
        ...row,
        title: row.title + (row.contextOnly ? " [context]" : ""),
      }]);
      if (opts.verbose) {
        for (const b of row.blockedBy ?? []) {
          console.log(
            `             ← ${
              b.via === "provider" ? "provider" : "blocked by"
            } ${b.key ?? b.id}  ${b.title}`,
          );
        }
      }
    }
    if (!page.items.length) console.log("No matching items.");
    pageTail(page);
  } else if (command === "timeline") {
    const page = await project.timeline({
      since: lastOption(opts, "since"),
      until: lastOption(opts, "until"),
      status: labels(opts.status),
      kind: labels(opts.kind),
      order: orderOf(lastOption(opts, "order")),
      limit: numberOption(opts, "limit", 50),
      offset: numberOption(opts, "offset", 0),
      snapshot: lastOption(opts, "snapshot"),
    });
    if (opts.format === "json") {
      out(page, "json");
      return true;
    }
    for (const row of page.items) {
      console.log(
        `${row.completedAt}  ${(row.key ?? row.id).padEnd(10)}  ${row.title}${
          row.completionSource === "updatedAt"
            ? " [estimated from updatedAt]"
            : ""
        }`,
      );
    }
    if (!page.items.length) console.log("No completed tickets in this range.");
    pageTail(page);
  } else if (command === "graph") {
    if (
      positional.length ||
      Object.keys(opts).some((k) => !["root", "limit", "format"].includes(k))
    ) {
      throw new PlanError(
        "Use graph [--root ID] [--limit N] [--format json]",
        "USAGE_ERROR",
      );
    }
    const result = await project.relationGraph({
      root: lastOption(opts, "root"),
      limit: numberOption(opts, "limit", 200, true),
    });
    if (opts.format === "json") {
      out(result, "json");
      return true;
    }
    const label = nodeLabel(result.nodes);
    for (const edge of result.edges) {
      console.log(
        `${label(edge.sourceId)} [${edge.type}] ${label(edge.targetId)}`,
      );
    }
    if (!result.edges.length) console.log("No relations to draw.");
    console.log(
      `${result.nodes.length}/${result.totalNodes} nodes, ${result.edges.length} edges, ${result.hidden} hidden tickets (no relation), ${result.layers} layers.`,
    );
  } else {
    if (
      positional.length ||
      Object.keys(opts).some((k) =>
        !["root", "include-finished", "limit", "snapshot", "format"].includes(k)
      )
    ) {
      throw new PlanError(
        "Use deps [--root ID] [--include-finished] [--limit N] [--snapshot TOKEN] [--format json]",
        "USAGE_ERROR",
      );
    }
    const result = await project.deps({
      root: lastOption(opts, "root"),
      includeFinished: !!opts["include-finished"],
      limit: numberOption(opts, "limit", 200, true),
      snapshot: lastOption(opts, "snapshot"),
    });
    if (opts.format === "json") {
      out(result, "json");
      return true;
    }
    const label = nodeLabel(result.nodes, true);
    for (const edge of result.edges) {
      console.log(
        `${label(edge.targetId)} ← ${label(edge.sourceId)} [${edge.via}${
          edge.inherited ? ", inherited" : ""
        }]${
          edge.components?.length
            ? " " +
              edge.components.map((c) => `${c.name} (${c.stage})`).join(", ")
            : ""
        }`,
      );
    }
    if (!result.edges.length) {
      console.log(
        result.truncated
          ? "No edges fit within the node limit."
          : "No matching dependencies.",
      );
    }
    console.log(
      `${result.nodes.length}/${result.totalNodes} nodes, ${result.edges.length}/${result.totalEdges} edges.`,
    );
    if (result.truncated) {
      console.log(
        `Omitted ${result.omittedNodes} nodes and ${result.omittedEdges} edges. Narrow with --root ID (maximum 200 nodes and 500 edges).`,
      );
    }
  }
  return true;
}
