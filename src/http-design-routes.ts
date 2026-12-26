import type { ScopedHttpRoute } from "./http-read-routes.ts";
import { send } from "./http-transport.ts";
import { qualifiedNames } from "./design-model.ts";
import type { CodePlan, Diagnostic } from "./planning-types.ts";

interface Usage {
  ticketId: string;
  title: string;
  status: string;
  relation: keyof CodePlan;
  requires?: string[];
}
function mentionsTicket(d: Diagnostic, id: string): boolean {
  return d.ticketId === id ||
    (Array.isArray(d.tickets) && d.tickets.includes(id)) ||
    (Array.isArray(d.consumers) && d.consumers.includes(id));
}
export async function dispatchDesignRoute(
  { method, pathname, context, res }: ScopedHttpRoute,
): Promise<boolean> {
  if (method !== "GET") return false;
  const project = context.project;
  const match = /^\/api\/tickets\/([A-Za-z0-9-]+)\/plan$/.exec(pathname);
  if (match) {
    const id = await project.resolveTicket(match[1]);
    const packet = await project.context(id, { budget: 1e9 }),
      check = await project.check();
    send(res, 200, {
      readiness: packet.readiness,
      codePlan: packet.codePlan,
      errors: check.errors.filter((x) => mentionsTicket(x, id)),
      warnings: check.warnings.filter((x) => mentionsTicket(x, id)),
    });
    return true;
  }
  if (pathname !== "/api/design") return false;
  const [components, types, contracts, check, tickets] = await Promise.all([
    project.components.list(),
    project.types.list(),
    project.contracts.list(),
    project.check(),
    project.tickets.list({ limit: Infinity }),
  ]);
  const names = qualifiedNames(components),
    byComponent = new Map(contracts.map((c) => [c.componentId, c])),
    usage = new Map<string, Usage[]>();
  for (const t of tickets) {
    for (const relation of Object.keys(t.codePlan ?? {})) {
      if (
        relation !== "implements" && relation !== "consumes" &&
        relation !== "changes"
      ) continue;
      for (const e of t.codePlan?.[relation] ?? []) {
        const entries = usage.get(e.component) ?? [];
        entries.push({
          ticketId: t.id,
          title: t.title,
          status: t.status,
          relation,
          requires: e.requires,
        });
        usage.set(e.component, entries);
      }
    }
  }
  send(res, 200, {
    components: components.map((c) => {
      const contract = byComponent.get(c.id);
      return {
        ...c,
        qualifiedName: names.get(c.id) ?? c.name,
        contract: contract
          ? {
            version: contract.version,
            input: contract.input,
            output: contract.output,
          }
          : null,
        tickets: usage.get(c.id) ?? [],
      };
    }).sort((a, b) => a.qualifiedName.localeCompare(b.qualifiedName)),
    types: types.map((x) => ({
      name: x.name,
      version: x.version ?? 1,
      schema: x.schema,
      description: x.description,
    })),
    check,
  });
  return true;
}
