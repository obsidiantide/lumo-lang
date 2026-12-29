import { describe, expect, it } from "vitest";
import { LumoError } from "../src/errors.js";
import { interpret } from "../src/interpreter.js";
import type { RunOptions } from "../src/interpreter.js";
import { Source } from "../src/source.js";

function run(text: string, options: Omit<RunOptions, "write"> = {}): string {
  let out = "";
  interpret(new Source(text), { ...options, write: (t) => (out += t) });
  return out;
}

function runtimeError(text: string, options: Omit<RunOptions, "write"> = {}): LumoError {
  try {
    run(text, options);
  } catch (e) {
    if (e instanceof LumoError && e.kind === "runtime") return e;
    throw e;
  }
  throw new Error(`expected a runtime error for ${JSON.stringify(text)}`);
}

/** The source text an error points at. */
function pointsAt(text: string): string {
  const { span } = runtimeError(text);
  return text.slice(span.start, span.end);
}

describe("interpreter", () => {
  it("prints its arguments separated by spaces", () => {
    expect(run('print(1, "two", true, nil);')).toBe("1 two true nil\n");
    expect(run("print();")).toBe("\n");
  });

  it("returns the assigned value from an assignment", () => {
    expect(run("let a; let b; a = b = 3; print(a, b);")).toBe("3 3\n");
  });

  it("evaluates call arguments left to right", () => {
    const src = `
      let log = "";
      fn note(s) { log = log + s; return s; }
      fn three(a, b, c) { return a + b + c; }
      print(three(note("a"), note("b"), note("c")), log);
    `;
    expect(run(src)).toBe("abc abc\n");
  });

  it("evaluates the callee before the arguments", () => {
    const src = `
      let order = "";
      fn callee() { order = order + "f"; return fn(x) { return x; }; }
      fn arg() { order = order + "x"; return 1; }
      callee()(arg());
      print(order);
    `;
    expect(run(src)).toBe("fx\n");
  });

  it("does not leak block-scoped variables", () => {
    expect(runtimeError("{ let hidden = 1; } print(hidden);").message).toBe(
      "undefined variable 'hidden'",
    );
  });

  it("rejects redeclaration in the same scope but allows shadowing", () => {
    expect(runtimeError("let a = 1; let a = 2;").message).toBe(
      "'a' is already declared in this scope",
    );
    expect(runtimeError("fn f(a) { let a = 2; } f(1);").message).toBe(
      "'a' is already declared in this scope",
    );
    expect(runtimeError("fn f() {} let f = 1;").message).toBe(
      "'f' is already declared in this scope",
    );
    expect(run("let a = 1; { let a = 2; print(a); } print(a);")).toBe("2\n1\n");
  });

  it("rejects assignment to undeclared variables", () => {
    const e = runtimeError("countr = 1;");
    expect(e.message).toBe("assignment to undeclared variable 'countr'");
    expect(e.span).toEqual({ start: 0, end: 6 });
  });

  it("does not evaluate the right side of a failed assignment", () => {
    const src = 'fn loud() { print("evaluated"); return 1; } missing = loud();';
    expect(() => run(src)).toThrow("assignment to undeclared variable 'missing'");
  });

  it("reports type errors at the operator", () => {
    expect(pointsAt('let s = "a" - 1;')).toBe("-");
    expect(runtimeError('"a" - 1;').message).toBe(
      "operator '-' needs two numbers, got string and number",
    );
    expect(runtimeError("1 < true;").message).toBe(
      "operator '<' needs two numbers or two strings, got number and boolean",
    );
    expect(runtimeError('nil + "x";').message).toBe(
      "operator '+' needs two numbers or two strings, got nil and string",
    );
    expect(runtimeError('-"x";').message).toBe("unary '-' needs a number, got string");
    expect(runtimeError("print + 1;").message).toBe(
      "operator '+' needs two numbers or two strings, got function and number",
    );
  });

  it("treats division and remainder by zero as errors", () => {
    expect(runtimeError("1 / 0;").message).toBe("division by zero");
    expect(runtimeError("1 % 0;").message).toBe("division by zero");
    expect(pointsAt("let x = 10 / (5 - 5);")).toBe("/");
  });

  it("compares functions by identity", () => {
    expect(run("fn f() {} let g = f; print(f == g, f == fn() {}, print == print);")).toBe(
      "true false true\n",
    );
  });

  it("rejects calls of non-functions", () => {
    expect(runtimeError("let x = 3; x(1);").message).toBe("can only call functions, got number");
    expect(pointsAt("let x = nil; x();")).toBe("x()");
  });

  it("checks arity for named and anonymous functions", () => {
    expect(runtimeError("fn one(a) {} one();").message).toBe("'one' expects 1 argument, got 0");
    expect(runtimeError("fn() {}(1, 2);").message).toBe("function expects 0 arguments, got 2");
  });

  it("stops runaway recursion with a stack overflow error", () => {
    const e = runtimeError("fn down(n) { return down(n + 1); } down(0);");
    expect(e.message).toBe("stack overflow (more than 200 nested calls)");
    expect(runtimeError("fn f() { f(); } f();", { maxCallDepth: 5 }).message).toBe(
      "stack overflow (more than 5 nested calls)",
    );
  });

  it("allows recursion right up to the depth limit", () => {
    const src = "fn depth(n) { if n == 0 { return 0; } return 1 + depth(n - 1); } print(depth(199));";
    expect(run(src)).toBe("199\n");
  });

  it("turns host stack exhaustion into a Lumo error", () => {
    const e = runtimeError("fn down(n) { return down(n + 1); } down(0);", {
      maxCallDepth: Number.MAX_SAFE_INTEGER,
    });
    expect(e.message).toBe("stack overflow (host stack exhausted)");
  });

  it("resets the call depth after an error is caught by the host", () => {
    // A failed run must not leave the depth counter raised for the next one.
    expect(() => run("fn f() { f(); } f();")).toThrow("stack overflow");
    expect(run("fn g(n) { if n == 0 { return 0; } return g(n - 1); } print(g(150));")).toBe("0\n");
  });
});
