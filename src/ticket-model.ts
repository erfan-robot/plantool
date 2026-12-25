// Canonical validation of untrusted ticket input. The JS orchestration
// invokes these same checks for the CLI, HTTP, MCP and persisted records.
import { ValidationError } from "./errors.ts";
import { checkId, REQUEST_KEY_RE, validIsoDate } from "./storage-primitives.ts";
import { PRIORITY_RANK, TICKET_KINDS } from "./planning-types.ts";
import { type FieldConfig, validateFields } from "./fields.ts";
import {
  validateTicketChecklist,
  validateTicketOrigin,
} from "./checklist-model.ts";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isTextList = (value: unknown): value is string[] =>
  Array.isArray(value) &&
  Array.from(value).every((item) => typeof item === "string");

const managedFields = [
  "id",
  "number",
  "schemaVersion",
  "createdAt",
  "updatedAt",
  "completedAt",
  "completedAtSource",
  "requestHash",
] as const;

/** Reject malformed mutation envelopes before resolving references or acquiring locks. */
export function assertTicketMutation(
  input: unknown,
  operation: "create" | "update",
): asserts input is Record<string, unknown> {
  if (!isRecord(input)) {
    throw new ValidationError("Ticket input must be an object");
  }
  for (const field of managedFields) {
    if (Object.hasOwn(input, field)) {
      throw new ValidationError(`${field} is managed by Plan`);
    }
  }
  if (operation === "update" && Object.hasOwn(input, "requestKey")) {
    throw new ValidationError(
      "Ticket creation request metadata cannot be changed",
    );
  }
  if (operation === "create" && Object.hasOwn(input, "assignee")) {
    throw new ValidationError(
      "Ticket assignee is managed by the claim workflow",
    );
  }
  if (input.parentId != null && typeof input.parentId !== "string") {
    throw new ValidationError(
      "Ticket parentId must be a ticket reference or null",
    );
  }
  // An explicit undefined for a required persisted field would otherwise
  // be silently erased by JSON.stringify when applying a patch.
  if (operation === "update") {
    for (
      const field of [
        "title",
        "description",
        "status",
        "priority",
        "labels",
        "properties",
        "parentId",
      ]
    ) {
      if (Object.hasOwn(input, field) && input[field] === undefined) {
        throw new ValidationError(`Ticket ${field} cannot be undefined`);
      }
    }
  }
}

/** Domain validators stay shared with their legacy modules until those
 * decision and design modules migrate; no duplicate validation logic. */
export interface TicketDomainValidators {
  validateCodePlanShape(value: unknown): void;
  validatePlanningFields(value: Readonly<Record<string, unknown>>): void;
}

export function ticketInputValidator(domains: TicketDomainValidators) {
  return (
    input: unknown,
    statuses: readonly string[],
    config: FieldConfig = {},
    persisted = false,
  ): void => {
    if (
      !isRecord(input) || typeof input.title !== "string" || !input.title.trim()
    ) {
      throw new ValidationError("Ticket title is required");
    }
    if (
      (persisted || input.status !== undefined) &&
      (typeof input.status !== "string" || !statuses.includes(input.status))
    ) {
      throw new ValidationError(`Unknown status: ${input.status}`);
    }
    if (input.parentId != null) checkId(input.parentId);
    if (
      (persisted || input.description !== undefined) &&
      typeof input.description !== "string"
    ) {
      throw new ValidationError("Ticket description must be text");
    }
    if (
      (persisted || input.priority !== undefined) &&
      (typeof input.priority !== "string" ||
        !Object.hasOwn(PRIORITY_RANK, input.priority))
    ) {
      throw new ValidationError(`Invalid priority: ${input.priority}`);
    }
    if (
      (persisted || input.labels !== undefined) && !isTextList(input.labels)
    ) {
      throw new ValidationError("Ticket labels must be an array of strings");
    }
    if (
      input.kind !== undefined &&
      !TICKET_KINDS.some((kind) => kind === input.kind)
    ) {
      throw new ValidationError(`Invalid ticket kind: ${input.kind}`);
    }
    if (
      input.assignee != null &&
      (!isRecord(input.assignee) || typeof input.assignee.agent !== "string" ||
        !input.assignee.agent.trim() ||
        typeof input.assignee.expiresAt !== "string" ||
        Number.isNaN(Date.parse(input.assignee.expiresAt)))
    ) {
      throw new ValidationError(
        "Ticket assignee must have an agent name and an expiresAt timestamp",
      );
    }
    domains.validateCodePlanShape(input.codePlan);
    validateTicketChecklist(input.checklist);
    validateTicketOrigin(input.origin);
    domains.validatePlanningFields(input);
    validateFields(input, config);
    if (
      (persisted || input.properties !== undefined) &&
      !isRecord(input.properties)
    ) {
      throw new ValidationError("Ticket properties must be an object");
    }
    if (
      input.completedAt !== undefined &&
      (!validIsoDate(input.completedAt) || input.status !== "done")
    ) {
      throw new ValidationError(
        "completedAt must be an ISO timestamp on a done ticket",
      );
    }
    if (
      input.completedAtSource !== undefined &&
      (input.completedAtSource !== "updatedAt" || !input.completedAt)
    ) {
      throw new ValidationError(
        "completedAtSource must identify an existing completion estimate",
      );
    }
    if (
      input.requestKey !== undefined &&
      (typeof input.requestKey !== "string" ||
        !REQUEST_KEY_RE.test(input.requestKey))
    ) {
      throw new ValidationError(
        "Ticket requestKey must be 16 to 128 safe characters",
      );
    }
    if (
      input.requestHash !== undefined &&
      (typeof input.requestHash !== "string" ||
        !/^[0-9a-f]{64}$/.test(input.requestHash))
    ) {
      throw new ValidationError(
        "Ticket requestHash must be a SHA-256 hex digest",
      );
    }
  };
}
