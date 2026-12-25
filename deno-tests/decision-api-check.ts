import type {
  DecisionEvaluation,
  DecisionOutcome,
  Project,
} from "../src/index.d.ts";
async function check(p: Project) {
  const { decision, options } = await p.decisions.ask("Which?", {
    owner: "human",
    criteria: "Speed:2",
    options: ["A"],
  });
  await p.decisions.score(options[0].id, { speed: "4" });
  const e: DecisionEvaluation = await p.decisions.evaluate(decision.id);
  const result: DecisionOutcome = await p.decisions.decide(
    decision.id,
    options[0].id,
    { why: "Approved", by: "human" },
  );
  // @ts-expect-error invalid decision owner
  await p.decisions.ask("Which?", { owner: "robot" });
  // @ts-expect-error score must be string or number
  await p.decisions.score(options[0].id, { speed: true });
  void [e, result];
}
void check;
