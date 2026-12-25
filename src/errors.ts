// Canonical runtime errors; JavaScript and TypeScript entry points share these constructors.
export type ErrorDetails = Record<string, unknown>;
export class PlanError extends Error {
  declare code: string;
  declare details: ErrorDetails;
  constructor(
    message: string,
    code = "PLANTOOL_ERROR",
    details: ErrorDetails = {},
  ) {
    super(message);
    this.name = this.constructor.name;
    this.code = code;
    this.details = details;
  }
}
export class NotFoundError extends PlanError {
  constructor(message: string, details?: ErrorDetails) {
    super(message, "NOT_FOUND", details);
  }
}
export class ValidationError extends PlanError {
  constructor(message: string, details?: ErrorDetails) {
    super(message, "VALIDATION", details);
  }
}
export class CycleError extends PlanError {
  constructor(message: string, details?: ErrorDetails) {
    super(message, "CYCLE", details);
  }
}
export class ConflictError extends PlanError {
  constructor(message: string, details?: ErrorDetails) {
    super(message, "CONFLICT", details);
  }
}
export class UnsupportedSchemaVersionError extends PlanError {
  constructor(message: string, details?: ErrorDetails) {
    super(message, "UNSUPPORTED_SCHEMA_VERSION", details);
  }
}
export class StorageError extends PlanError {
  constructor(message: string, details?: ErrorDetails) {
    super(message, "STORAGE", details);
  }
}
export class OpenWorkError extends PlanError {
  constructor(message: string, details?: ErrorDetails) {
    super(message, "OPEN_WORK", details);
  }
}
