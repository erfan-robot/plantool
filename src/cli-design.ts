import { json, labels, parse } from "./cli-arguments.ts";
import { lastOption, scalarOption } from "./cli-values.ts";
import {
  type createCliOutput,
  impactText,
  qname,
  qualifiedMap,
} from "./cli-output.ts";
import {
  CODE_PLAN_KEYS,
  CODE_STAGES,
  type CodePlanKey,
  type CodeStage,
  qualifiedNames,
} from "./design-model.ts";
import { ValidationError } from "./errors.ts";
import { normalizeSchema } from "./schema.ts";
import type { Project } from "./project-api-types.ts";
import type { Schema } from "./planning-types.ts";
import type { CliOptions } from "./cli-arguments.ts";

type Host = Pick<
  Project,
  "components" | "types" | "contracts" | "codePlan" | "context"
>;
type Output = ReturnType<typeof createCliOutput>;
function required(v: string | undefined, message: string): string {
  if (v === undefined || !v.trim()) throw new ValidationError(message);
  return v;
}
function role(v: string | undefined): CodePlanKey {
  const k = CODE_PLAN_KEYS.find((x) => x === v);
  if (!k) {
    throw new ValidationError(
      `Code plan entry must be one of: ${CODE_PLAN_KEYS.join(", ")}`,
    );
  }
  return k;
}
function stage(
  v: string | undefined,
  k: CodePlanKey,
  field: "stage" | "needs",
): CodeStage | undefined {
  if (v === undefined) return undefined;
  const s = CODE_STAGES.find((x) => x === v);
  if (!s) {
    throw new ValidationError(
      `codePlan.${k} ${field} must be mock or full (${
        field === "stage" ? "implements" : "consumes"
      } only)`,
    );
  }
  return s;
}
function contractSchema(
  opts: CliOptions,
  field: "input" | "output",
): Schema | undefined {
  if (opts[field] === undefined) return undefined;
  const raw = json(opts[field], "--" + field);
  return raw == null ? undefined : normalizeSchema(raw, field);
}
export async function designCommand(
  project: Host,
  command: string,
  sub: string | undefined,
  args: readonly string[],
  out: Output,
): Promise<boolean> {
  if (
    !sub ||
    !((command === "component" && ["add", "list", "show"].includes(sub)) ||
      (command === "type" && ["set", "list"].includes(sub)) ||
      (command === "contract" && ["set", "history", "show"].includes(sub)) ||
      (command === "codeplan" && ["add", "remove", "show"].includes(sub)))
  ) return false;
  const { opts, positional } = parse(args);
  if (command === "component") {
    if (sub === "add") {
      const c = await project.components.create({
        kind: required(
          scalarOption(opts, "kind"),
          "Component kind must be a nonempty string",
        ),
        name: required(
          scalarOption(opts, "name"),
          "Component name is required",
        ),
        parentId: scalarOption(opts, "parent"),
        description: scalarOption(opts, "description"),
      });
      out(
        opts.format === "json"
          ? c
          : `component ${c.id}  ${c.kind} ${await qname(project, c.id)}`,
        opts.format,
      );
    } else if (sub === "list") {
      const all = await project.components.list(),
        q = qualifiedNames(all),
        ks = new Map(
          (await project.contracts.list()).map((k) => [k.componentId, k]),
        );
      const rows = all.map((c) => ({
        ...c,
        qualifiedName: q.get(c.id) ?? c.name,
        contractVersion: ks.get(c.id)?.version ?? null,
      })).sort((a, b) => a.qualifiedName.localeCompare(b.qualifiedName));
      if (opts.format === "json") out(rows, "json");
      else {
        if (!rows.length) console.log("No components.");
        for (const r of rows) {
          console.log(
            `${r.id}  ${r.kind.padEnd(12)}  ${r.qualifiedName}${
              r.contractVersion ? `  (contract v${r.contractVersion})` : ""
            }`,
          );
        }
      }
    } else {
      const c = await project.components.resolve(
        required(positional[0], "A component id or name is required"),
      );
      const k = (await project.contracts.list()).find((x) =>
        x.componentId === c.id
      ) ?? null;
      out(
        { ...c, qualifiedName: await qname(project, c.id), contract: k },
        "json",
      );
    }
  } else if (command === "type") {
    if (sub === "set") {
      const name = required(positional[0], "A type name is required");
      const schema = normalizeSchema(json(opts.schema, "--schema"), name);
      const r = await project.types.set(name, schema, {
        description: scalarOption(opts, "description"),
        dryRun: !!opts["dry-run"],
      });
      if (opts.format === "json") out(r, "json");
      else {impactText(
          `type ${r.name} v${r.version}`,
          r.impact,
          !!opts["dry-run"],
          await qualifiedMap(project),
        );}
    } else {
      const all = await project.types.list();
      if (opts.format === "json") out(all, "json");
      else {
        if (!all.length) console.log("No types.");
        for (const x of all) {
          console.log(`${x.name}  ${JSON.stringify(x.schema)}`);
        }
      }
    }
  } else if (command === "contract") {
    const ref = required(positional[0], "A component id or name is required");
    if (sub === "set") {
      const k = await project.contracts.set(ref, {
        input: contractSchema(opts, "input"),
        output: contractSchema(opts, "output"),
        description: scalarOption(opts, "description"),
        dryRun: !!opts["dry-run"],
      });
      if (opts.format === "json") out(k, "json");
      else {impactText(
          `contract ${await qname(project, k.componentId)} v${k.version}`,
          k.impact,
          !!opts["dry-run"],
          await qualifiedMap(project),
        );}
    } else if (sub === "history") {
      const k = await project.contracts.get(ref),
        rows = [...(k.history ?? []), {
          version: k.version,
          input: k.input,
          output: k.output,
          updatedAt: k.updatedAt,
        }];
      if (opts.format === "json") out(rows, "json");
      else {for (const r of rows) {
          console.log(
            `v${r.version}  ${r.updatedAt}\n  input:  ${
              JSON.stringify(r.input)
            }\n  output: ${JSON.stringify(r.output)}`,
          );
        }}
    } else out(await project.contracts.get(ref), "json");
  } else {
    const id = required(
      positional[0],
      "A ticket id or key is required, for example POKE-12",
    );
    if (sub === "show") {
      out((await project.context(id, { budget: 1e9 })).codePlan ?? {}, "json");
      return true;
    }
    const k = role(positional[1]),
      component = required(positional[2], "A component id or name is required");
    if (sub === "remove") {
      await project.codePlan.remove(id, k, component);
      out(`Removed ${k} ${component} from ${id}`);
    } else {
      const allowed = k === "implements"
        ? ["stage"]
        : k === "consumes"
        ? ["needs", "requires", "provides"]
        : [];
      for (const field of ["requires", "provides", "stage", "needs"]) {
        if (opts[field] !== undefined && !allowed.includes(field)) {
          throw new ValidationError(
            `Code plan option ${field} does not apply to ${k}`,
          );
        }
      }
      const t = k === "implements"
        ? await project.codePlan.add(id, k, component, {
          stage: stage(lastOption(opts, "stage"), k, "stage"),
        })
        : k === "consumes"
        ? await project.codePlan.add(id, k, component, {
          needs: stage(lastOption(opts, "needs"), k, "needs"),
          requires: labels(opts.requires),
          provides: labels(opts.provides),
        })
        : await project.codePlan.add(id, k, component, {});
      out(
        opts.format === "json"
          ? t.codePlan
          : `codeplan ${t.id} ${k} ${component}`,
        opts.format,
      );
    }
  }
  return true;
}
