import type { FunctionExpr } from "./ast.js";
import type { Environment } from "./interpreter.js";

/** A function written in Lumo, together with the scope it closed over. */
export class Closure {
  readonly decl: FunctionExpr;
  readonly env: Environment;

  constructor(decl: FunctionExpr, env: Environment) {
    this.decl = decl;
    this.env = env;
  }

  get name(): string | null {
    return this.decl.name;
  }

  get arity(): number {
    return this.decl.params.length;
  }
}

/** A function implemented in TypeScript. */
export class NativeFunction {
  readonly name: string;
  /** Number of arguments, or null for variadic functions. */
  readonly arity: number | null;
  readonly fn: (args: readonly Value[]) => Value;

  constructor(name: string, arity: number | null, fn: (args: readonly Value[]) => Value) {
    this.name = name;
    this.arity = arity;
    this.fn = fn;
  }
}

/** `nil` is represented by `null`. */
export type Value = number | string | boolean | null | Closure | NativeFunction;

export function typeName(value: Value): string {
  if (value === null) return "nil";
  if (value instanceof Closure || value instanceof NativeFunction) return "function";
  return typeof value as "number" | "string" | "boolean";
}

/** Only false and nil are falsy. */
export function isTruthy(value: Value): boolean {
  return value !== null && value !== false;
}

/** The text `print` writes for a value. */
export function show(value: Value): string {
  if (value === null) return "nil";
  if (value instanceof Closure) return value.name === null ? "<fn>" : `<fn ${value.name}>`;
  if (value instanceof NativeFunction) return `<native fn ${value.name}>`;
  return String(value);
}
