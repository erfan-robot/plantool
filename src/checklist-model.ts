// Strict model for reusable checklist templates and persisted ticket checklist state.
// @deno-types="./index.d.ts"
import { ValidationError } from "./errors.ts";
import type { TicketKind } from "./planning-types.ts";

export interface ChecklistCriterion {
  id: string;
  name: string;
  weight: number;
}
export interface ChecklistItem {
  id: string;
  title: string;
  why?: string;
  description?: string;
  kind?: Exclude<TicketKind, "option">;
  optional?: boolean;
  reversible?: boolean;
  owner?: "human" | "agent";
  options?: string[];
  criteria?: string | ChecklistCriterion[];
  labels?: string[];
  acceptance?: string[];
  after?: string[];
}
export interface ChecklistDefinition {
  name: string;
  title?: string;
  description?: string;
  extends?: string;
  match?: string[];
  items: ChecklistItem[];
}
export interface TicketChecklist {
  name: string;
  skipped?: Record<string, string>;
  answered?: Record<string, string>;
}
export interface TicketOrigin {
  checklist: string;
  item: string;
}

export const NAME_RE = /^[a-z0-9][a-z0-9-]{0,47}$/;
const ITEM_RE = /^[a-z0-9][a-z0-9-]{0,47}$/;

const item = (
  id: string,
  title: string,
  why: string,
  extra: Omit<ChecklistItem, "id" | "title" | "why"> = {},
): ChecklistItem => ({ id, title, why, ...extra });

/** Starter set. Items are written as tickets an agent can pick up; `optional` items are decisions, not defaults. */
export const BUILTIN_CHECKLISTS: readonly ChecklistDefinition[] = Object.freeze(
  [
    {
      name: "product",
      title: "Product / app",
      description:
        "The questions every new product has to answer before the work can be planned.",
      match: ["app", "product", "website", "game", "platform", "saas"],
      items: [
        item(
          "goal",
          "Write the product goal, target users and what success looks like",
          "Every later decision is judged against this.",
        ),
        item(
          "platform",
          "Which platforms does it run on?",
          "Decides framework, distribution and UI patterns.",
          {
            after: ["goal"],
            kind: "decision",
            reversible: false,
            options: ["Web", "iOS and Android", "Desktop", "Web and mobile"],
          },
        ),
        item(
          "stack",
          "Which framework and language?",
          "Hard to change later; depends on the platform and the skills of the team.",
          {
            after: ["platform"],
            kind: "decision",
            reversible: false,
            criteria:
              "Team knowledge:3, Fit for the platform:3, Ecosystem:2, Performance:1",
          },
        ),
        item(
          "core-features",
          "List the core features of the first release",
          "Keeps the first version small and makes the rest of the plan concrete.",
          { after: ["goal"] },
        ),
        item(
          "accounts",
          "Do users need accounts?",
          "Accounts pull in login, privacy and a backend.",
          {
            after: ["core-features"],
            kind: "decision",
            options: ["No accounts", "Email and password", "Social login"],
          },
        ),
        item(
          "data",
          "Where does the data come from and where does it live?",
          "Device only, own backend or a third-party service changes the whole architecture.",
          {
            after: ["core-features"],
            kind: "decision",
            reversible: false,
            options: [
              "Only on the device",
              "Own backend",
              "Third-party API or backend service",
            ],
          },
        ),
        item(
          "ui-structure",
          "Map the screens and the navigation (menu, tabs, sidebar …)",
          "Decides which UI parts exist; apply the header, page and form checklists to them.",
          { after: ["stack", "core-features", "accounts"] },
        ),
        item(
          "visual",
          "Define the visual direction (references, colours, typography)",
          "Gives every UI ticket the same target.",
          { after: ["platform"] },
        ),
        item(
          "quality",
          "Decide how the product is tested and released",
          'Agents need to know what "verified" means.',
          { after: ["stack"] },
        ),
        item(
          "offline",
          "Must it work offline?",
          "Only relevant for mobile or field use.",
          { kind: "decision", optional: true, options: ["Yes", "No"] },
        ),
        item(
          "monetization",
          "How does it make money?",
          "Only if it is a commercial product.",
          {
            kind: "decision",
            optional: true,
            options: [
              "Free",
              "One-time purchase",
              "Subscription",
              "Ads",
              "In-app purchases",
            ],
          },
        ),
        item(
          "legal",
          "Check legal requirements (privacy, licences, trademarks, content rights)",
          "Third-party brands, images and personal data need permission.",
          { optional: true },
        ),
      ],
    },
    {
      name: "feature",
      title: "Feature",
      description:
        "What a feature needs besides its own description: edge cases, data and contracts. Behaviour and proof belong on the ticket (see the feature blueprint).",
      match: ["feature", "flow"],
      items: [
        item(
          "states",
          "Define what happens outside the happy path (empty, loading, error, no permission, bad input)",
          "The happy path is the easy part; the other states decide whether it feels finished.",
        ),
        item(
          "data",
          "Name the data it reads and writes, and where it comes from",
          "Data decides storage, contracts and what can be tested.",
        ),
        item(
          "contracts",
          "Plan the contracts it uses or provides before the code",
          "Other parts can start against an agreed shape instead of waiting.",
          { after: ["data"] },
        ),
      ],
    },
    {
      name: "ui-component",
      title: "UI component",
      description:
        "What every visible piece of UI needs besides its happy-path markup.",
      match: [
        "component",
        "widget",
        "button",
        "modal",
        "dialog",
        "card",
        "banner",
        "sidebar",
        "carousel",
        "tooltip",
      ],
      items: [
        item(
          "states",
          "Define empty, loading and error states",
          "Real data is missing, slow or broken more often than designs assume.",
        ),
        item(
          "responsive",
          "Decide the layout on mobile, tablet and desktop",
          "Components often need a different structure, not just smaller sizes.",
        ),
        item(
          "a11y",
          "Keyboard operation, focus order and accessible names",
          "Everything clickable must work without a mouse and be announced correctly.",
        ),
        item(
          "content",
          "Write texts and labels, including long and missing content",
          "Long names, translations and empty fields break layouts.",
        ),
        item(
          "tests",
          "Add interaction and visual tests",
          "Protects the agreed behaviour from regressions.",
        ),
      ],
    },
    {
      name: "header",
      title: "Site header",
      extends: "ui-component",
      description:
        "Logo, navigation and the mobile variant of the top of every page.",
      match: ["header", "top bar", "topbar", "navbar", "masthead", "app bar"],
      items: [
        item(
          "logo",
          "Logo that links to the home page",
          "Users expect the logo to bring them home; it also needs an accessible name.",
        ),
        item(
          "primary-nav",
          "Primary navigation on desktop",
          "Main sections must be one click away; decide which items and their order.",
        ),
        item(
          "mobile-menu",
          "Burger menu or off-canvas navigation on mobile",
          "The desktop navigation rarely fits a phone; decide how it collapses.",
        ),
        item(
          "active-state",
          "Highlight the current page in the navigation",
          "Users need to know where they are (aria-current).",
        ),
        item(
          "skip-link",
          "Skip link to the main content",
          "Keyboard users should not tab through the whole header on every page.",
        ),
        item(
          "nav-data",
          "Decide where navigation items come from",
          "Hard-coded, CMS or API? This is a contract other tickets depend on.",
        ),
        item(
          "search",
          "Search entry in the header",
          "Only if the product has search.",
          { optional: true },
        ),
        item("account", "Account / login area", "Only if users sign in.", {
          optional: true,
        }),
        item("cart", "Cart icon with item count", "Only for shops.", {
          optional: true,
        }),
        item(
          "sticky",
          "Sticky or hiding header on scroll",
          "Affects layout and focus handling.",
          { optional: true },
        ),
      ],
    },
    {
      name: "footer",
      title: "Site footer",
      extends: "ui-component",
      description:
        "Legal links and secondary navigation at the bottom of every page.",
      match: ["footer"],
      items: [
        item(
          "legal",
          "Legal links (imprint, privacy policy, terms)",
          "Often legally required.",
        ),
        item(
          "secondary-nav",
          "Secondary navigation",
          "Less important pages still need a way in.",
        ),
        item("copyright", "Copyright line", "Small but expected."),
        item(
          "contact",
          "Contact and social links",
          "Only if the product has them.",
          { optional: true },
        ),
        item("language", "Language switch", "Only for multilingual sites.", {
          optional: true,
        }),
      ],
    },
    {
      name: "form",
      title: "Form",
      extends: "ui-component",
      description: "Input, validation and submission of user data.",
      match: [
        "form",
        "signup",
        "sign up",
        "registration",
        "checkout",
        "contact form",
      ],
      items: [
        item(
          "fields",
          "List fields with type, required flag and limits",
          "The field list is the contract with the backend.",
        ),
        item(
          "client-validation",
          "Client-side validation with messages per field",
          "Users must see what is wrong next to the field.",
        ),
        item(
          "server-validation",
          "Server-side validation and error mapping",
          "Never trust the client; map server errors back to fields.",
        ),
        item(
          "submit-states",
          "Submit states: disabled, sending, success, failure",
          "Prevents double submits and lost input.",
        ),
        item(
          "autocomplete",
          "Autocomplete attributes and input modes",
          "Password managers and phone keyboards depend on them.",
        ),
        item("spam", "Spam / abuse protection", "Only for public forms.", {
          optional: true,
        }),
        item(
          "consent",
          "Consent and privacy notice",
          "Only if personal data is collected.",
          { optional: true },
        ),
      ],
    },
    {
      name: "page",
      title: "Page / route",
      description: "A page users can navigate to.",
      match: ["page", "screen", "landing page"],
      items: [
        item(
          "route",
          "Define the URL and how it is reached",
          "Deep links, back button and redirects.",
        ),
        item(
          "data",
          "Data loading contract for the page",
          "Which services are called, what happens while loading.",
        ),
        item(
          "not-found",
          "Not found and empty variants",
          "Wrong IDs and empty data are normal cases.",
        ),
        item(
          "meta",
          "Page title and meta description",
          "Browser tabs, sharing and search engines use them.",
        ),
        item(
          "layout",
          "Compose header, content and footer",
          "Make sure shared parts are reused, not copied.",
        ),
        item(
          "analytics",
          "Analytics events",
          "Only if the product measures usage.",
          { optional: true },
        ),
      ],
    },
    {
      name: "service",
      title: "Service / module",
      description: "Backend or domain logic with a public contract.",
      match: ["service", "backend", "repository", "worker"],
      items: [
        item(
          "contract",
          "Define the public contract (inputs, outputs, errors)",
          "Consumers plan against it; record it with plantool contract set.",
        ),
        item(
          "data-model",
          "Data model and persistence",
          "What is stored where, and how it migrates.",
        ),
        item(
          "errors",
          "Error cases and edge cases",
          "Timeouts, missing records, invalid input.",
        ),
        item("auth", "Authentication and permissions", "Who may call what."),
        item(
          "observability",
          "Logging and metrics",
          "You cannot fix what you cannot see.",
        ),
        item("tests", "Unit and contract tests", "Keep the contract honest."),
        item(
          "config",
          "Configuration and secrets",
          "Only if the service needs settings or credentials.",
          { optional: true },
        ),
      ],
    },
    {
      name: "api-endpoint",
      title: "API endpoint",
      description: "An HTTP endpoint other code calls.",
      match: [
        "endpoint",
        "api route",
        "route handler",
        "rest api",
        "graphql",
        "webhook",
      ],
      items: [
        item(
          "request",
          "Request schema (method, path, body, query)",
          "The input half of the contract.",
        ),
        item(
          "response",
          "Response schema and status codes",
          "The output half of the contract.",
        ),
        item(
          "errors",
          "Error responses and codes",
          "Clients need stable codes, not just messages.",
        ),
        item(
          "auth",
          "Authentication and authorization",
          "Decide who may call it.",
        ),
        item("tests", "Contract tests", "Prevents silent breaking changes."),
        item("pagination", "Pagination", "Only for list endpoints.", {
          optional: true,
        }),
        item(
          "rate-limit",
          "Rate limiting",
          "Only for public or expensive endpoints.",
          { optional: true },
        ),
      ],
    },
    {
      name: "login",
      title: "Login and session",
      extends: "form",
      description: "Signing users in and keeping them signed in.",
      match: ["login", "log in", "sign in", "signin", "authentication"],
      items: [
        item(
          "logout",
          "Logout everywhere it is needed",
          "Users must be able to end a session.",
        ),
        item(
          "session",
          "Session lifetime and renewal",
          "Decide how long users stay signed in.",
        ),
        item(
          "password-reset",
          "Password reset flow",
          "Users forget passwords.",
        ),
        item(
          "lockout",
          "Brute-force protection",
          "Limit repeated failed attempts.",
        ),
        item("sso", "Single sign-on / social login", "Only if required.", {
          optional: true,
        }),
        item("mfa", "Two-factor authentication", "Only if required.", {
          optional: true,
        }),
      ],
    },
  ],
);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const validName = (value: unknown): value is string =>
  typeof value === "string" && NAME_RE.test(value);
const validItemId = (value: unknown): value is string =>
  typeof value === "string" && ITEM_RE.test(value);
const texts = (value: unknown): value is string[] =>
  Array.isArray(value) &&
  Array.from(value).every((item) => typeof item === "string");
const noteMap = (value: unknown): value is Record<string, string> =>
  isRecord(value) &&
  Object.entries(value).every(([k, v]) =>
    validItemId(k) && typeof v === "string"
  );
const criteria = (value: unknown): value is ChecklistCriterion[] =>
  Array.isArray(value) &&
  Array.from(value).every((c) =>
    isRecord(c) && validItemId(c.id) && typeof c.name === "string" &&
    typeof c.weight === "number" && Number.isFinite(c.weight) && c.weight > 0
  );

/** Check the unknown JSON boundary before a checklist can instantiate tickets. */
export function validateChecklist(
  bp: unknown,
  source?: string,
): ChecklistDefinition {
  const where = source ? ` (${source})` : "";
  if (!isRecord(bp)) {
    throw new ValidationError(`Checklist must be an object${where}`);
  }
  if (!validName(bp.name)) {
    throw new ValidationError(
      `Checklist name must be lowercase letters, digits and dashes${where}`,
    );
  }
  if (bp.extends !== undefined && !validName(bp.extends)) {
    throw new ValidationError(`Checklist ${bp.name}: invalid extends${where}`);
  }
  for (const field of ["title", "description"] as const) {
    if (bp[field] !== undefined && typeof bp[field] !== "string") {
      throw new ValidationError(
        `Checklist ${bp.name}: ${field} must be text${where}`,
      );
    }
  }
  if (!Array.isArray(bp.items)) {
    throw new ValidationError(
      `Checklist ${bp.name} needs an items array${where}`,
    );
  }
  const seen = new Set<string>();
  for (const it of bp.items as unknown[]) {
    if (!isRecord(it) || !validItemId(it.id)) {
      throw new ValidationError(
        `Checklist ${bp.name}: item ids must be lowercase letters, digits and dashes${where}`,
      );
    }
    if (seen.has(it.id)) {
      throw new ValidationError(
        `Checklist ${bp.name}: duplicate item ${it.id}${where}`,
      );
    }
    seen.add(it.id);
    if (typeof it.title !== "string" || !it.title.trim()) {
      throw new ValidationError(
        `Checklist ${bp.name}: item ${it.id} needs a title${where}`,
      );
    }
    for (const field of ["why", "description"] as const) {
      if (it[field] !== undefined && typeof it[field] !== "string") {
        throw new ValidationError(
          `Checklist ${bp.name}: item ${it.id} ${field} must be text${where}`,
        );
      }
    }
    for (const field of ["options", "labels", "acceptance"] as const) {
      if (it[field] !== undefined && !texts(it[field])) {
        throw new ValidationError(
          `Checklist ${bp.name}: item ${it.id} ${field} must be a list of texts${where}`,
        );
      }
    }
    if (
      it.after !== undefined &&
      (!texts(it.after) || it.after.some((id) => !validItemId(id)))
    ) {
      throw new ValidationError(
        `Checklist ${bp.name}: item ${it.id} after must be a list of item ids${where}`,
      );
    }
    for (const field of ["optional", "reversible"] as const) {
      if (it[field] !== undefined && typeof it[field] !== "boolean") {
        throw new ValidationError(
          `Checklist ${bp.name}: item ${it.id} ${field} must be true or false${where}`,
        );
      }
    }
    if (
      it.kind !== undefined &&
      (typeof it.kind !== "string" ||
        !["task", "feature", "bug", "decision"].includes(it.kind))
    ) {
      throw new ValidationError(
        `Checklist ${bp.name}: item ${it.id} has an invalid kind${where}`,
      );
    }
    if (
      it.owner !== undefined && it.owner !== "agent" && it.owner !== "human"
    ) {
      throw new ValidationError(
        `Checklist ${bp.name}: item ${it.id} has an invalid owner${where}`,
      );
    }
    if (
      it.criteria !== undefined && typeof it.criteria !== "string" &&
      !criteria(it.criteria)
    ) {
      throw new ValidationError(
        `Checklist ${bp.name}: item ${it.id} has invalid criteria${where}`,
      );
    }
  }
  if (bp.match !== undefined && !texts(bp.match)) {
    throw new ValidationError(
      `Checklist ${bp.name}: match must be a list of words${where}`,
    );
  }
  // Shape validated above. Preserve extra existing JSON metadata rather than rewriting the record.
  return bp as unknown as ChecklistDefinition;
}

export function validateTicketChecklist(
  value: unknown,
): asserts value is TicketChecklist | null | undefined {
  if (value === undefined || value === null) return;
  if (!isRecord(value) || !validName(value.name)) {
    throw new ValidationError(
      "Ticket checklist must be {name, skipped, answered}",
    );
  }
  if (value.skipped !== undefined && !noteMap(value.skipped)) {
    throw new ValidationError(
      "Ticket checklist.skipped must map item ids to reasons",
    );
  }
  if (value.answered !== undefined && !noteMap(value.answered)) {
    throw new ValidationError(
      "Ticket checklist.answered must map item ids to notes",
    );
  }
}
export function validateTicketOrigin(
  value: unknown,
): asserts value is TicketOrigin | null | undefined {
  if (value === undefined || value === null) return;
  if (
    !isRecord(value) || !validName(value.checklist) || !validItemId(value.item)
  ) throw new ValidationError("Ticket origin must be {checklist, item}");
}
