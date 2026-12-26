import { labels, parse } from "./cli-arguments.ts";
import { lastOption, scalarOption } from "./cli-values.ts";
import type { createCliOutput } from "./cli-output.ts";
import { NotFoundError, ValidationError } from "./errors.ts";
import { RELATION_TYPES, type RelationType } from "./planning-types.ts";
import type { DocumentKind, DocumentPatch } from "./document-api.ts";
import type { Project } from "./project-api-types.ts";
import process from "node:process";

type Host = Pick<
  Project,
  "documents" | "comments" | "tickets" | "relations" | "resolveTicket"
>;
type Output = ReturnType<typeof createCliOutput>;
function documentKind(command: string): DocumentKind | undefined {
  if (command === "goal") return "goals";
  if (command === "plan") return "plans";
  if (command === "decision") return "decisions";
  return undefined;
}
function relationshipType(raw: string | undefined): RelationType {
  const type = RELATION_TYPES.find((t) => t === raw);
  if (!type) throw new ValidationError(`Unknown relationship type: ${raw}`);
  return type;
}
function required(raw: string | undefined, message: string): string {
  if (!raw?.trim()) throw new ValidationError(message);
  return raw;
}
export async function recordsCommand(
  project: Host,
  command: string,
  sub: string | undefined,
  args: readonly string[],
  out: Output,
): Promise<boolean> {
  const kind = documentKind(command);
  if (
    kind && sub !== undefined &&
    ["create", "list", "show", "update"].includes(sub)
  ) {
    const { opts, positional } = parse(args);
    if (sub === "create") {
      const title = required(
        scalarOption(opts, "title"),
        "Document title is required",
      );
      const links = scalarOption(opts, "links");
      out(
        await project.documents.create(kind, {
          title,
          body: scalarOption(opts, "body") ?? "",
          links: links ? links.split(",").filter(Boolean) : [],
        }),
        opts.format,
      );
    } else if (sub === "list") {
      const all = await project.documents.list(kind, { body: false });
      if (opts.format === "json") out(all, "json");
      else {
        if (!all.length) console.log("No documents.");
        for (const d of all) console.log(`${d.id}  ${d.status}  ${d.title}`);
      }
    } else if (sub === "show") {
      const r = await project.documents.getVersioned(
        kind,
        required(positional[0], "Document id is required"),
      );
      if (opts.format === "json") {
        out({ ...r.document, revision: r.revision }, "json");
      } else {console.log(
          `${command} ${r.document.id}  ${r.document.status}  ${r.document.title}\nlinks: ${
            (r.document.links ?? []).join(", ") || "none"
          }\n\n${r.document.body ?? ""}`,
        );}
    } else {
      const patch: DocumentPatch = {};
      for (const k of ["title", "status", "body"] as const) {
        if (opts[k] !== undefined) patch[k] = scalarOption(opts, k);
      }
      if (opts.links !== undefined) patch.links = labels(opts.links);
      const r = await project.documents.update(
        kind,
        required(positional[0], "Document id is required"),
        patch,
      );
      out(
        opts.format === "json"
          ? { ...r.document, revision: r.revision, changed: r.changed }
          : r.changed
          ? `Updated ${command} ${r.document.id}`
          : "No changes.",
        opts.format,
      );
    }
    return true;
  }
  if (command === "comment" && (sub === "add" || sub === "list")) {
    const { opts, positional } = parse(args);
    const id = required(positional[0], "Ticket reference must be text");
    if (sub === "add") {
      out(
        await project.comments.add(id, {
          body: positional.slice(1).join(" "),
          author: lastOption(opts, "author") ?? process.env.PLANTOOL_AGENT ??
            undefined,
        }),
        opts.format,
      );
    } else {
      const all = await project.comments.list(
        (await project.tickets.get(id)).id,
      );
      if (opts.format === "json") out(all, "json");
      else {console.log(
          all.length
            ? all.map((c) =>
              `${c.author ?? "local"} · ${c.createdAt}\n  ${
                String(c.body).split("\n").join("\n  ")
              }`
            ).join("\n\n")
            : "No comments yet.",
        );}
    }
    return true;
  }
  if (
    command === "relation" &&
    (sub === "add" || sub === "list" || sub === "remove")
  ) {
    const { opts, positional } = parse(args);
    if (sub === "add") {
      if (positional.length !== 3) {
        throw new Error(
          "Usage: plantool relation add SOURCE_ID TARGET_ID TYPE",
        );
      }
      out(
        await project.relations.add(
          required(positional[0], "Ticket reference must be text"),
          required(positional[1], "Ticket reference must be text"),
          relationshipType(positional[2]),
        ),
      );
    } else if (sub === "list") {
      out(await project.relations.list(positional[0]), opts.format);
    } else {
      if (positional.length !== 1 && positional.length !== 3) {
        throw new Error(
          "Usage: plantool relation remove RELATION_ID | SOURCE_ID TARGET_ID TYPE",
        );
      }
      let id = positional[0];
      if (positional.length === 3) {
        const source = await project.resolveTicket(positional[0]),
          target = await project.resolveTicket(positional[1]),
          type = relationshipType(positional[2]);
        const match = (await project.relations.list(source)).find((r) =>
          r.sourceId === source && r.targetId === target && r.type === type
        );
        if (!match) throw new NotFoundError("No matching relationship");
        id = match.id;
      }
      await project.relations.remove(id);
      out(`Removed relationship ${id}`);
    }
    return true;
  }
  return false;
}
