// `plantool agent onboard`: a briefing for agents. It only prints; what an agent keeps (instruction files, skills, its own tools) is its own decision.
import {
  DEFAULT_STATUSES,
  RELATION_TYPES,
  TICKET_KINDS,
} from "./planning-types.ts";
import { SEARCH_TYPES } from "./keyword-search.ts";
import { fieldsFor } from "./fields.ts";
import { DEFAULT_COMPONENT_KINDS } from "./design-model.ts";
import { BUILTIN_CHECKLISTS } from "./checklist-model.ts";
import { TICKET_SIZES } from "./decision-model.ts";
import { GUIDE, GUIDE_TOPICS } from "./guide.ts";

const list = (items: readonly string[]): string =>
  items.map((i) => `\`${i}\``).join(", ");

function kindLines() {
  return TICKET_KINDS.map((kind) => {
    const fields = fieldsFor(kind).map((f) => f.name).join(", ");
    return `- \`${kind}\`: fields ${fields || "none beyond the common ones"}`;
  }).join("\n");
}

export function onboardText(): string {
  return `# Onboarding: plantool

You are working in a project that plans its work with Plan. Plan keeps the plan in Git-tracked files under \`.plan/\`. It is the shared plan of people and agents: people make the decisions that are theirs, agents bring domain knowledge, carry out work and record what changed.

## How you reach Plan

- CLI: this fork runs on Deno and Git without a Node.js installation or package downloads. Use \`deno task plan\` in the Plantool checkout, or the Deno-backed \`plantool\` wrapper from the README in another project. \`plantool --help\` lists commands; list commands accept \`--format json\`.
- Programmatic API: import the typed \`openProject\` from \`src/project.ts\` in the cloned tool. Compatibility exports and public types are in \`src/index.js\` and \`src/index.d.ts\`.
- MCP server: plantool mcp --agent NAME serves this project's plan over stdio with curated read and work tools. The agent identity is fixed at startup; MCP cannot decide a person-owned decision.
- Local web view: \`plantool serve\` (or \`deno task serve\` in the tool checkout). Editing there changes the same data; GitHub Pages is read-only.
- Deno setup and MCP launch command: \`plantool guide setup\` or MCP \`plantool_guide\` with topic \`setup\`.
- Planning method: \`plantool guide\` (topics: ${
    list(GUIDE_TOPICS.filter((k) => k !== "overview"))
  }).

Never edit the plan's records under \`.plan/\` by hand (tickets, relationships, comments, decisions, components, contracts): the CLI and the API validate, number and lock, and they carry out what a change implies. Blueprints and checklists are settings; change them with \`plantool blueprint …\` or edit their files under \`.plan/blueprints/\` and \`.plan/checklists/\`.

## Language

Write everything that goes into the plan and the code in English: ticket titles and descriptions, decisions and options, rationales, checklists, commit messages, code and code comments. Talk to the person in whatever language they use.

## Node types

Ticket kinds: ${list(TICKET_KINDS)}.
${kindLines()}

Any ticket can have children, so features break into parts and parts into tasks. Decisions have options as children. Components (${
    list(DEFAULT_COMPONENT_KINDS)
  }), shared types and contracts describe the interfaces between parts. Documents and comments attach to tickets.

Sizes for effort: ${list(TICKET_SIZES)}.

## States

Ticket status: ${
    list(DEFAULT_STATUSES)
  }. New feature tickets start as \`in_planning\`; tasks start in the project's first status (\`todo\` by default). A parent is rolled up from its children; a parent cannot be done while children or blockers are open.
Move a feature to \`todo\` when its behavior, scope and acceptance criteria are planned well enough to implement. \`plantool next\` lists ready \`todo\` work (and eligible work with an expired lease) that is not blocked, has no open children, has made its decisions, and has finished providers for consumed contracts. Planning tickets stay out of \`next\`; list them with \`plantool ticket list --status in_planning\`.
Projects created before this status was added can enable it with \`plantool status add in_planning\`. Existing tickets are not changed automatically; move features that are still being planned with \`plantool ticket update KEY --status in_planning\`.
Blueprint completeness is advisory: missing fields appear in ticket context and \`plantool check\`, but do not automatically block a move to \`todo\`. Treat that move as the explicit readiness decision.
Optional project checks (quick/full) in \`.plan/config.json\` appear in the ticket context; inspect them before executing trusted commands. Report actual verification evidence, not merely the declared command. Plantool never runs configured commands itself.
Claims are leases (default 60 minutes), shared between git worktrees. Decisions have a status of their own (open, decided, cancelled) and an owner (human or agent). If \`plantool validate\` reports an interrupted decision transition, stop affected work and review the Git changes with the owner; do not blindly retry or clear the recovery marker.

## Roadmap

Use \`plantool tree --fields plan --format json\` for readiness, explicit/provider blockers and filtered ancestor context.
Use \`plantool timeline --order desc --limit 50 --format json\` for completed work; page with the returned offset and snapshot.
If the snapshot is stale, restart at offset zero. \`completedAt\` is stable after completion and cleared on reopen.
Legacy dates are estimates from updatedAt; \`plantool roadmap backfill-completion --dry-run\` previews the explicit backfill.
Use \`plantool deps --root KEY --format json\` for explicit/provider edges (blocker to blocked). Finished endpoints are excluded unless \`--include-finished\` is set.
Dependencies retains cross-branch and inherited ancestor blockers; contextOnly marks external nodes. Limits are 200 nodes and 500 edges; inspect omitted counts and narrow the root when truncated.
The local UI uses \`?view=roadmap&mode=structure|timeline|deps|graph&ticket=KEY\`. Roadmap adds no workflow requirement.
Use \`plantool graph --format json\` for the tickets that have relations (nodes with layer and row, edges, hidden, truncated); the UI shows it as \`mode=graph\`.

## Relationships

Relation types: ${list(RELATION_TYPES)}.
- \`blocks\` (blocker → blocked) is the one that decides readiness. Cycles are refused.
- \`implements\`, \`validates\`, \`duplicates\`, \`supersedes\`, \`relates_to\` describe links without changing readiness.
- Contracts link through \`codePlan\` on a ticket: \`implements\` a component, \`consumes\` a contract with the fields it needs, or \`changes\` one.
- A stand-in for a provider is an \`implements\` with \`--stage mock\`. A consumer that can start on a stand-in says \`--needs mock\`; the default \`full\` waits for the real implementation. Whether a stand-in is worth it is your call: use one when the logic is complex enough that the consumer needs something to run against.

## Workflows

${GUIDE.workflow}

${GUIDE.decisions}

${GUIDE.blueprints}

${GUIDE.checklists}

${GUIDE.contracts}

Checklists available by default: ${
    list(BUILTIN_CHECKLISTS.map((b) => b.name))
  }. Projects can add their own.

Search covers ${
    list(SEARCH_TYPES)
  } by text, and semantically when the index is available. Use search to find an existing ticket before you create a new one.

## Keep what you learned

A later session may not have this briefing. Leave concise, durable project guidance in the instruction file your tool reads:

- Say that this project plans its work with plantool. Tell agents to use the configured Plantool MCP server when available, and the CLI otherwise. Do not tell every new session to rerun this briefing; MCP agents can request \`plantool_guide\` when they need more detail.
- Write down how you use plantool here, in whatever form your tool keeps notes: the commands you rely on, the project's own conventions, mistakes you do not want to repeat.
- When something repeats often enough to be a procedure, capture it as a skill, script or helper on the CLI or the API, if you think it is worth it. That is your call.

MCP must be configured in the agent host to be available. If it is not configured, the CLI remains the fallback. plantool does not write instruction files for you or prescribe a format. Keep any notes you create outside \`.plan/\`, and tell the person what you created and where.
`;
}
