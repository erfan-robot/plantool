import type { ScopedMutationRoute } from "./http-record-routes.ts";
import type {
  DecisionAskOptions,
  DecisionOptionInput,
  DecisionReasonInput,
} from "./decision-api.ts";
import {
  type StoredDecisionCriterion,
  TICKET_SIZES,
  validateCriteria,
  validatePlanningFields,
} from "./decision-model.ts";
import { ValidationError } from "./errors.ts";
import { body, decodeSegment, send } from "./http-transport.ts";

function record(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new ValidationError(`${label} must be an object`);
  }
  return value as Record<string, unknown>;
}
function text(value: unknown, message: string): string {
  if (typeof value !== "string") throw new ValidationError(message);
  return value;
}
function optionalText(value: unknown, label: string): string | undefined {
  return value == null ? undefined : text(value, `${label} must be text`);
}
function textList(value: unknown, message: string): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || !value.every((x) => typeof x === "string")) {
    throw new ValidationError(message);
  }
  return value;
}
function criteria(value: unknown): string | StoredDecisionCriterion[] {
  if (typeof value === "string") return value;
  validateCriteria(value);
  return value;
}
function scoreMap(value: unknown): Record<string, string | number> {
  const input = record(value, "Scores"), entries: ObjectEntry[] = [];
  for (const [key, v] of Object.entries(input)) {
    if (typeof v !== "number" && typeof v !== "string") {
      throw new ValidationError("Scores go from 0 to 5");
    }
    entries.push([key, v]);
  }
  return Object.fromEntries(entries);
}
type ObjectEntry = [string, string | number];
function optionInput(value: unknown): DecisionOptionInput {
  const input = record(value, "Option");
  validatePlanningFields({
    option: { pros: input.pros, cons: input.cons, scores: input.scores },
  });
  const size = input.size === undefined
    ? undefined
    : TICKET_SIZES.find((x) => x === input.size);
  if (input.size !== undefined && size === undefined) {
    throw new ValidationError("Invalid option size");
  }
  let scores: Record<string, number> | undefined;
  if (input.scores !== undefined) {
    const pairs: Array<[string, number]> = [];
    for (const [k, v] of Object.entries(record(input.scores, "Scores"))) {
      if (typeof v !== "number") {
        throw new ValidationError(
          "option.scores must map criteria to numbers from 0 to 5",
        );
      }
      pairs.push([k, v]);
    }
    scores = Object.fromEntries(pairs);
  }
  return {
    title: text(input.title, "An option needs a title"),
    why: optionalText(input.why, "why"),
    createdBy: optionalText(input.createdBy, "createdBy"),
    pros: textList(input.pros, "option.pros must be a list of texts"),
    cons: textList(input.cons, "option.cons must be a list of texts"),
    scores,
    size,
    risks: textList(input.risks, "Option risks must be a list of texts"),
  };
}
function askOptions(i: Record<string, unknown>): DecisionAskOptions {
  const options = i.options ?? [];
  if (!Array.isArray(options)) {
    throw new ValidationError("Decision options must be a list");
  }
  const owner = i.owner;
  if (owner !== undefined && owner !== "human" && owner !== "agent") {
    throw new ValidationError("decision.owner must be human or agent");
  }
  const reversible = i.reversible;
  if (reversible !== undefined && typeof reversible !== "boolean") {
    throw new ValidationError("decision.reversible must be true or false");
  }
  return {
    parentId: optionalText(i.parentId, "Ticket parentId"),
    options: options.map((o) => typeof o === "string" ? o : optionInput(o)),
    criteria: criteria(i.criteria ?? []),
    owner,
    reversible,
    why: optionalText(i.why, "why"),
    blocks: textList(
      i.blocks ?? [],
      "Decision blocks must be a list of ticket references",
    ),
    createdBy: "web",
  };
}
function reason(
  i: Record<string, unknown>,
  message: string,
): DecisionReasonInput {
  return {
    why: text(i.why, message),
    by: optionalText(i.by, "Decision actor") ?? "human",
  };
}
export async function dispatchDecisionRoute(
  { method, pathname, url, context, res, req }: ScopedMutationRoute,
): Promise<boolean> {
  const api = context.project.decisions;
  if (pathname === "/api/decisions") {
    if (method === "GET") {
      send(
        res,
        200,
        await api.list({ all: url.searchParams.get("all") === "1" }),
      );
      return true;
    }
    if (method === "POST") {
      const i = await body(req);
      send(
        res,
        201,
        await api.ask(
          text(i.question, "A decision needs a question"),
          askOptions(i),
        ),
      );
      return true;
    }
  }
  const dm = /^\/api\/decisions\/([^/]+)(\/[a-z]+)?$/.exec(pathname);
  if (dm) {
    const ref = decodeSegment(dm[1]), action = dm[2] ?? "";
    if (method === "GET" && action === "") {
      send(res, 200, await api.evaluate(ref));
      return true;
    }
    if (method === "POST") {
      switch (action) {
        case "/options":
          send(
            res,
            201,
            await api.addOption(ref, optionInput(await body(req))),
          );
          return true;
        case "/criteria": {
          const i = await body(req);
          send(
            res,
            200,
            await api.setCriteria(ref, criteria(i.criteria ?? "")),
          );
          return true;
        }
        case "/recommend": {
          const i = await body(req);
          send(
            res,
            200,
            await api.recommend(
              ref,
              text(i.option, "An option reference is required"),
              reason(i, "Explain the recommendation with --why"),
            ),
          );
          return true;
        }
        case "/decide": {
          const i = await body(req);
          send(
            res,
            200,
            await api.decide(
              ref,
              text(i.option, "An option reference is required"),
              reason(
                i,
                "Say why with --why; the reason is kept with the decision",
              ),
            ),
          );
          return true;
        }
        case "/reopen": {
          const i = await body(req);
          send(
            res,
            200,
            await api.reopen(ref, {
              by: optionalText(i.by, "Decision actor") ?? "human",
            }),
          );
          return true;
        }
      }
    }
  }
  const sm = /^\/api\/options\/([^/]+)\/score$/.exec(pathname);
  if (sm && method === "POST") {
    const i = await body(req);
    send(
      res,
      200,
      await api.score(decodeSegment(sm[1]), scoreMap(i.scores ?? {})),
    );
    return true;
  }
  return false;
}
