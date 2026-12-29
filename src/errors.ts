import type { Source, Span } from "./source.js";

export type ErrorKind = "syntax" | "runtime";

/**
 * Every error the language reports to a user: a lexing or parsing problem
 * ("syntax") or a failure while the program runs ("runtime"). Internal bugs
 * stay ordinary exceptions so they are never mistaken for user errors.
 */
export class LumoError extends Error {
  readonly kind: ErrorKind;
  readonly span: Span;

  constructor(kind: ErrorKind, message: string, span: Span) {
    super(message);
    this.name = "LumoError";
    this.kind = kind;
    this.span = span;
  }

  /** One line in the usual compiler format: "file:line:col: kind error: message". */
  format(source: Source): string {
    return `${source.describe(this.span)}: ${this.kind} error: ${this.message}`;
  }
}
