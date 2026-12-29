import type { FunctionExpr } from "./ast.js";
import type { FunctionProto } from "./bytecode.js";
import type { Environment } from "./interpreter.js";
import type { Upvalue } from "./vm.js";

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

/** A compiled function, together with the variables it captured, as the VM builds it. */
export class VmClosure {
  readonly proto: FunctionProto;
  readonly upvalues: readonly Upvalue[];

  constructor(proto: FunctionProto, upvalues: readonly Upvalue[]) {
    this.proto = proto;
    this.upvalues = upvalues;
  }

  get name(): string | null {
    return this.proto.name;
  }

  get arity(): number {
    return this.proto.arity;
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
export type Value = number | string | boolean | null | Closure | VmClosure | NativeFunction;

export function typeName(value: Value): string {
  if (value === null) return "nil";
  if (value instanceof Closure || value instanceof VmClosure || value instanceof NativeFunction) {
    return "function";
  }
  return typeof value as "number" | "string" | "boolean";
}

/** Only false and nil are falsy. */
export function isTruthy(value: Value): boolean {
  return value !== null && value !== false;
}

/** The text `print` writes for a value. */
export function show(value: Value): string {
  if (value === null) return "nil";
  if (value instanceof Closure || value instanceof VmClosure) return value.name === null ? "<fn>" : `<fn ${value.name}>`;
  if (value instanceof NativeFunction) return `<native fn ${value.name}>`;
  return String(value);
}
