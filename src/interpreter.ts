import type { BinaryExpr, Expr, FunctionExpr, Program, Stmt } from "./ast.js";
import { LumoError } from "./errors.js";
import { parse } from "./parser.js";
import type { Source, Span } from "./source.js";
import { Closure, NativeFunction, isTruthy, show, typeName } from "./value.js";
import type { Value } from "./value.js";

/**
 * The reference implementation: walks the AST directly. It favours being
 * obviously correct over being fast; the bytecode VM is checked against it.
 */

export interface RunOptions {
  /** Receives everything the program prints. Defaults to discarding it. */
  readonly write?: (text: string) => void;
  /** Maximum depth of nested Lumo calls before a "stack overflow" error. */
  readonly maxCallDepth?: number;
}

export const DEFAULT_MAX_CALL_DEPTH = 200;

/** Parses and runs a program. Throws LumoError for syntax and runtime errors. */
export function interpret(source: Source, options: RunOptions = {}): void {
  new Interpreter(options).run(parse(source));
}

export class Environment {
  private readonly vars = new Map<string, Value>();
  readonly parent: Environment | null;

  constructor(parent: Environment | null) {
    this.parent = parent;
  }

  /** Returns false if the name is already declared in this very scope. */
  declare(name: string, value: Value): boolean {
    if (this.vars.has(name)) return false;
    this.vars.set(name, value);
    return true;
  }

  /** The nearest scope that declares `name`, or null. */
  lookup(name: string): Environment | null {
    if (this.vars.has(name)) return this;
    for (let env = this.parent; env !== null; env = env.parent) {
      if (env.vars.has(name)) return env;
    }
    return null;
  }

  get(name: string): Value {
    return this.vars.get(name) as Value;
  }

  set(name: string, value: Value): void {
    this.vars.set(name, value);
  }
}

/** Thrown through the JS stack to unwind out of a function body. */
class ReturnSignal {
  readonly value: Value;

  constructor(value: Value) {
    this.value = value;
  }
}

export function builtins(write: (text: string) => void): Map<string, NativeFunction> {
  const print = new NativeFunction("print", null, (args) => {
    write(args.map(show).join(" ") + "\n");
    return null;
  });
  return new Map([[print.name, print]]);
}

export class Interpreter {
  private readonly globals: Environment;
  private readonly maxCallDepth: number;
  private depth = 0;

  constructor(options: RunOptions = {}) {
    const write = options.write ?? (() => {});
    this.maxCallDepth = options.maxCallDepth ?? DEFAULT_MAX_CALL_DEPTH;
    // Builtins live one scope above the program, so a program may shadow
    // `print` with its own `let print` without a redeclaration error.
    const natives = new Environment(null);
    for (const [name, fn] of builtins(write)) natives.declare(name, fn);
    this.globals = new Environment(natives);
  }

  run(program: Program): void {
    this.executeAll(program.body, this.globals);
  }

  // ---- statements -------------------------------------------------------

  private executeAll(stmts: readonly Stmt[], env: Environment): void {
    for (const stmt of stmts) this.execute(stmt, env);
  }

  private execute(stmt: Stmt, env: Environment): void {
    switch (stmt.kind) {
      case "expr":
        this.evaluate(stmt.expr, env);
        return;
      case "let": {
        const value = stmt.init === null ? null : this.evaluate(stmt.init, env);
        this.declare(env, stmt.name.name, value, stmt.name.span);
        return;
      }
      case "fn":
        // Declared before the closure is built, so the body can recurse.
        this.declare(env, stmt.name.name, null, stmt.name.span);
        env.set(stmt.name.name, new Closure(stmt.fn, env));
        return;
      case "block":
        this.executeAll(stmt.body, new Environment(env));
        return;
      case "if":
        if (isTruthy(this.evaluate(stmt.condition, env))) {
          this.execute(stmt.then, env);
        } else if (stmt.otherwise !== null) {
          this.execute(stmt.otherwise, env);
        }
        return;
      case "while":
        // Each iteration runs the body in a fresh scope, so a closure made
        // inside the loop captures that iteration's variables.
        while (isTruthy(this.evaluate(stmt.condition, env))) {
          this.execute(stmt.body, env);
        }
        return;
      case "return":
        throw new ReturnSignal(stmt.value === null ? null : this.evaluate(stmt.value, env));
    }
  }

  private declare(env: Environment, name: string, value: Value, span: Span): void {
    if (!env.declare(name, value)) {
      throw new LumoError("runtime", `'${name}' is already declared in this scope`, span);
    }
  }

  // ---- expressions ------------------------------------------------------

  private evaluate(expr: Expr, env: Environment): Value {
    switch (expr.kind) {
      case "number":
      case "string":
      case "boolean":
        return expr.value;
      case "nil":
        return null;
      case "identifier": {
        const scope = env.lookup(expr.name);
        if (scope === null) {
          throw new LumoError("runtime", `undefined variable '${expr.name}'`, expr.span);
        }
        return scope.get(expr.name);
      }
      case "assign": {
        const scope = env.lookup(expr.target.name);
        if (scope === null) {
          throw new LumoError(
            "runtime",
            `assignment to undeclared variable '${expr.target.name}'`,
            expr.target.span,
          );
        }
        const value = this.evaluate(expr.value, env);
        scope.set(expr.target.name, value);
        return value;
      }
      case "unary": {
        const operand = this.evaluate(expr.operand, env);
        if (expr.op === "!") return !isTruthy(operand);
        if (typeof operand !== "number") {
          throw new LumoError(
            "runtime",
            `unary '-' needs a number, got ${typeName(operand)}`,
            expr.span,
          );
        }
        return -operand;
      }
      case "logical": {
        const left = this.evaluate(expr.left, env);
        if (expr.op === "&&" ? !isTruthy(left) : isTruthy(left)) return left;
        return this.evaluate(expr.right, env);
      }
      case "binary":
        return binary(expr, this.evaluate(expr.left, env), this.evaluate(expr.right, env));
      case "call":
        return this.call(expr.callee, expr.args, expr.span, env);
      case "function":
        return new Closure(expr, env);
    }
  }

  private call(calleeExpr: Expr, argExprs: readonly Expr[], span: Span, env: Environment): Value {
    const callee = this.evaluate(calleeExpr, env);
    const args = argExprs.map((arg) => this.evaluate(arg, env));
    if (callee instanceof NativeFunction) {
      checkArity(callee.name, callee.arity, args.length, span);
      return callee.fn(args);
    }
    if (!(callee instanceof Closure)) {
      throw new LumoError("runtime", `can only call functions, got ${typeName(callee)}`, span);
    }
    checkArity(callee.name, callee.arity, args.length, span);
    if (this.depth >= this.maxCallDepth) {
      throw new LumoError("runtime", `stack overflow (more than ${this.maxCallDepth} nested calls)`, span);
    }
    return this.invoke(callee.decl, callee.env, args, span);
  }

  private invoke(fn: FunctionExpr, closure: Environment, args: readonly Value[], span: Span): Value {
    const scope = new Environment(closure);
    fn.params.forEach((param, i) => scope.declare(param.name, args[i]!));
    this.depth++;
    try {
      // The body shares the parameters' scope, so `let a` in the body
      // clashes with a parameter `a`, as it would in any other block.
      this.executeAll(fn.body, scope);
      return null;
    } catch (signal) {
      if (signal instanceof ReturnSignal) return signal.value;
      if (signal instanceof RangeError) {
        // maxCallDepth set higher than the host stack allows: report a Lumo
        // error instead of crashing with a JS one. Keep this check trivial;
        // anything that needs stack here (even compiling a regex) can throw
        // again, which only moves the conversion one frame up.
        throw new LumoError("runtime", "stack overflow (host stack exhausted)", span);
      }
      throw signal;
    } finally {
      this.depth--;
    }
  }
}

export function checkArity(name: string | null, arity: number | null, got: number, span: Span): void {
  if (arity === null || arity === got) return;
  const what = name === null ? "function" : `'${name}'`;
  const noun = arity === 1 ? "argument" : "arguments";
  throw new LumoError("runtime", `${what} expects ${arity} ${noun}, got ${got}`, span);
}

/**
 * Semantics of the binary operators, kept apart from tree walking so the
 * bytecode VM can share them.
 */
export function binary(expr: Pick<BinaryExpr, "op" | "opSpan">, left: Value, right: Value): Value {
  const { op } = expr;
  const fail = (wanted: string): never => {
    throw new LumoError(
      "runtime",
      `operator '${op}' needs ${wanted}, got ${typeName(left)} and ${typeName(right)}`,
      expr.opSpan,
    );
  };
  switch (op) {
    case "==":
      return left === right;
    case "!=":
      return left !== right;
    case "+":
      if (typeof left === "number" && typeof right === "number") return left + right;
      if (typeof left === "string" && typeof right === "string") return left + right;
      return fail("two numbers or two strings");
    case "<":
    case "<=":
    case ">":
    case ">=":
      if (
        (typeof left === "number" && typeof right === "number") ||
        (typeof left === "string" && typeof right === "string")
      ) {
        return compare(op, left, right);
      }
      return fail("two numbers or two strings");
    case "-":
    case "*":
    case "/":
    case "%": {
      if (typeof left !== "number" || typeof right !== "number") return fail("two numbers");
      if ((op === "/" || op === "%") && right === 0) {
        throw new LumoError("runtime", "division by zero", expr.opSpan);
      }
      if (op === "-") return left - right;
      if (op === "*") return left * right;
      if (op === "/") return left / right;
      return left % right;
    }
  }
}

function compare<T extends number | string>(op: "<" | "<=" | ">" | ">=", a: T, b: T): boolean {
  switch (op) {
    case "<":
      return a < b;
    case "<=":
      return a <= b;
    case ">":
      return a > b;
    case ">=":
      return a >= b;
  }
}
