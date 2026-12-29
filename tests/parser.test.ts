import { describe, expect, it } from "vitest";
import { LumoError } from "../src/errors.js";
import { parse, parseExpression } from "../src/parser.js";
import { Source } from "../src/source.js";
import { sexpr } from "./sexpr.js";

function expr(text: string): string {
  return sexpr(parseExpression(new Source(text)));
}

function program(text: string): string[] {
  return parse(new Source(text)).body.map(sexpr);
}

function syntaxError(text: string): LumoError {
  try {
    parse(new Source(text));
  } catch (e) {
    if (e instanceof LumoError) return e;
    throw e;
  }
  throw new Error(`expected a syntax error for ${JSON.stringify(text)}`);
}

describe("expressions", () => {
  it("parses literals and names", () => {
    expect(expr("42")).toBe("42");
    expect(expr('"hi"')).toBe('"hi"');
    expect(expr("true")).toBe("true");
    expect(expr("nil")).toBe("nil");
    expect(expr("count")).toBe("count");
  });

  it("follows the precedence table", () => {
    expect(expr("1 + 2 * 3")).toBe("(+ 1 (* 2 3))");
    expect(expr("1 * 2 + 3")).toBe("(+ (* 1 2) 3)");
    expect(expr("a < b == c > d")).toBe("(== (< a b) (> c d))");
    expect(expr("a || b && c")).toBe("(|| a (&& b c))");
    expect(expr("a == b && c != d")).toBe("(&& (== a b) (!= c d))");
    expect(expr("x % 2 == 0 || y")).toBe("(|| (== (% x 2) 0) y)");
  });

  it("is left-associative for binary operators", () => {
    expect(expr("1 - 2 - 3")).toBe("(- (- 1 2) 3)");
    expect(expr("8 / 4 / 2")).toBe("(/ (/ 8 4) 2)");
    expect(expr("a || b || c")).toBe("(|| (|| a b) c)");
  });

  it("is right-associative for assignment", () => {
    expect(expr("a = b = 1 + 2")).toBe("(= a (= b (+ 1 2)))");
    expect(expr("a = b || c")).toBe("(= a (|| b c))");
  });

  it("binds unary operators tighter than binary ones", () => {
    expect(expr("-a * b")).toBe("(* (- a) b)");
    expect(expr("!a == b")).toBe("(== (! a) b)");
    expect(expr("--a")).toBe("(- (- a))");
    expect(expr("-f(x)")).toBe("(- (call f x))");
  });

  it("lets parentheses override precedence", () => {
    expect(expr("(1 + 2) * 3")).toBe("(* (+ 1 2) 3)");
    expect(expr("-(a + b)")).toBe("(- (+ a b))");
    expect(expr("((x))")).toBe("x");
  });

  it("parses calls, chained calls and trailing commas", () => {
    expect(expr("f()")).toBe("(call f)");
    expect(expr("f(1, a + b)")).toBe("(call f 1 (+ a b))");
    expect(expr("f(1,)")).toBe("(call f 1)");
    expect(expr("make()(2)(3)")).toBe("(call (call (call make) 2) 3)");
    expect(expr("(fn(x) { return x; })(1)")).toBe("(call (fn _ (x) {(return x)}) 1)");
  });

  it("parses anonymous functions", () => {
    expect(expr("fn() {}")).toBe("(fn _ () {})");
    expect(expr("fn(a, b,) { return a + b; }")).toBe("(fn _ (a b) {(return (+ a b))})");
  });

  it("records spans that cover the whole expression", () => {
    const text = "  foo(1, 2) + -bar  ";
    const e = parseExpression(new Source(text));
    expect(text.slice(e.span.start, e.span.end)).toBe("foo(1, 2) + -bar");
    expect(e.kind === "binary" && text.slice(e.opSpan.start, e.opSpan.end)).toBe("+");
  });
});

describe("statements", () => {
  it("parses let with and without an initializer", () => {
    expect(program("let a = 1; let b;")).toEqual(["(let a 1)", "(let b)"]);
  });

  it("parses expression statements", () => {
    expect(program("print(1); x = 2;")).toEqual(["(call print 1)", "(= x 2)"]);
  });

  it("parses if, else if and else", () => {
    expect(program("if a { x; }")).toEqual(["(if a {x})"]);
    expect(program("if a { x; } else { y; }")).toEqual(["(if a {x} {y})"]);
    expect(program("if a { x; } else if b { y; } else { z; }")).toEqual([
      "(if a {x} (if b {y} {z}))",
    ]);
    expect(program("if (a) { }")).toEqual(["(if a {})"]);
  });

  it("parses while loops and nested blocks", () => {
    expect(program("while i < 3 { i = i + 1; { let t; } }")).toEqual([
      "(while (< i 3) {(= i (+ i 1)) {(let t)}})",
    ]);
  });

  it("parses function declarations, returns and closures", () => {
    const src = `
      fn counter() {
        let n = 0;
        return fn() { n = n + 1; return n; };
      }
      fn nothing() { return; }
    `;
    expect(program(src)).toEqual([
      "(def (fn counter () {(let n 0) (return (fn _ () {(= n (+ n 1)) (return n)}))}))",
      "(def (fn nothing () {(return)}))",
    ]);
  });

  it("treats `fn (` at the start of a statement as an expression", () => {
    expect(program("fn() { return 1; }();")).toEqual(["(call (fn _ () {(return 1)}))"]);
  });

  it("parses an empty program", () => {
    expect(program("")).toEqual([]);
    expect(program("// nothing here\n")).toEqual([]);
  });
});

describe("syntax errors", () => {
  it("names what was expected and what was found", () => {
    expect(syntaxError("let x = 1").message).toBe(
      "expected ';' after variable declaration, found end of input",
    );
    expect(syntaxError("print(1) print(2);").message).toBe(
      "expected ';' after expression, found name 'print'",
    );
    expect(syntaxError("let = 3;").message).toBe("expected a name after 'let', found '='");
    expect(syntaxError("let x = ;").message).toBe("expected an expression, found ';'");
    expect(syntaxError("f(1 2);").message).toBe("expected ')' after call arguments, found 2");
  });

  it("points at the offending token", () => {
    const e = syntaxError("let x = 1;\nlet y = )");
    expect(e.span).toEqual({ start: 19, end: 20 });
  });

  it("requires braces around if and while bodies", () => {
    expect(syntaxError("if a print(1);").message).toBe(
      "expected '{' after if condition, found name 'print'",
    );
    expect(syntaxError("while a x = 1;").message).toBe(
      "expected '{' after while condition, found name 'x'",
    );
    expect(syntaxError("if a { } else print(1);").message).toBe(
      "expected '{' after 'else', found name 'print'",
    );
  });

  it("reports an unclosed block at its opening brace", () => {
    const e = syntaxError("fn f() {\n  let a = 1;\n");
    expect(e.message).toBe("unclosed '{'");
    expect(e.span).toEqual({ start: 7, end: 8 });
  });

  it("rejects invalid assignment targets", () => {
    expect(syntaxError("1 = 2;").message).toBe("invalid assignment target");
    expect(syntaxError("a + b = c;").message).toBe("invalid assignment target");
    expect(syntaxError("f() = 1;").message).toBe("invalid assignment target");
    expect(syntaxError("-a = 1;").message).toBe("invalid assignment target");
  });

  it("rejects return outside of a function", () => {
    expect(syntaxError("return 1;").message).toBe("'return' outside of a function");
    expect(syntaxError("if a { return; }").message).toBe("'return' outside of a function");
    expect(() => parse(new Source("fn f() { if a { return; } }"))).not.toThrow();
  });

  it("rejects duplicate parameters", () => {
    expect(syntaxError("fn f(a, b, a) {}").message).toBe("duplicate parameter 'a'");
  });

  it("rejects leftovers after a lone expression", () => {
    expect(() => parseExpression(new Source("1 2"))).toThrow(
      "expected end of input after expression, found 2",
    );
  });

  it("passes lexer errors through", () => {
    expect(syntaxError('let s = "open;').message).toBe("unterminated string");
  });
});
