import { describe, expect, it } from "vitest";
import { LumoError } from "../src/errors.js";
import { tokenize } from "../src/lexer.js";
import { Source } from "../src/source.js";
import type { Token } from "../src/token.js";

function lex(text: string): Token[] {
  return tokenize(new Source(text));
}

function kinds(text: string): string[] {
  return lex(text).map((t) => t.kind);
}

function lexError(text: string): LumoError {
  try {
    lex(text);
  } catch (e) {
    if (e instanceof LumoError) return e;
    throw e;
  }
  throw new Error(`expected a syntax error for ${JSON.stringify(text)}`);
}

describe("tokenize", () => {
  it("ends every token stream with eof", () => {
    expect(kinds("")).toEqual(["eof"]);
    expect(kinds("   \n\t ")).toEqual(["eof"]);
    const [eof] = lex("");
    expect(eof).toMatchObject({ text: "", span: { start: 0, end: 0 }, line: 1, column: 1 });
  });

  it("recognises keywords and identifiers", () => {
    expect(kinds("let fn if else while return true false nil")).toEqual([
      "let", "fn", "if", "else", "while", "return", "true", "false", "nil", "eof",
    ]);
    const tokens = lex("letter _x fn2 Nil");
    expect(tokens.map((t) => [t.kind, t.text])).toEqual([
      ["identifier", "letter"],
      ["identifier", "_x"],
      ["identifier", "fn2"],
      ["identifier", "Nil"],
      ["eof", ""],
    ]);
  });

  it("prefers two-character operators", () => {
    expect(kinds("== != <= >= && || = ! < >")).toEqual([
      "==", "!=", "<=", ">=", "&&", "||", "=", "!", "<", ">", "eof",
    ]);
    expect(kinds("a<=b")).toEqual(["identifier", "<=", "identifier", "eof"]);
    expect(kinds("===")).toEqual(["==", "=", "eof"]);
  });

  it("scans punctuation", () => {
    expect(kinds("(){},;+-*/%")).toEqual([
      "(", ")", "{", "}", ",", ";", "+", "-", "*", "/", "%", "eof",
    ]);
  });

  it("decodes numbers", () => {
    const values = lex("0 42 3.25 007 10.0").slice(0, -1).map((t) => t.value);
    expect(values).toEqual([0, 42, 3.25, 7, 10]);
  });

  it("does not treat a leading minus as part of a number", () => {
    expect(kinds("-1")).toEqual(["-", "number", "eof"]);
  });

  it("rejects malformed numbers as a whole", () => {
    const e = lexError("let x = 12abc;");
    expect(e.message).toBe("invalid number literal '12abc'");
    expect(e.span).toEqual({ start: 8, end: 13 });
    expect(lexError("1.").message).toBe("invalid number literal '1.'");
    expect(lexError("1.2.3").message).toBe("invalid number literal '1.2.3'");
  });

  it("decodes strings and escapes", () => {
    const [t] = lex(String.raw`"a\tb\n\"q\"\\ \r"`);
    expect(t?.kind).toBe("string");
    expect(t?.value).toBe('a\tb\n"q"\\ \r');
    expect(lex('""')[0]?.value).toBe("");
  });

  it("keeps the raw text of a string token", () => {
    const [t] = lex(String.raw`"x\ny"`);
    expect(t?.text).toBe(String.raw`"x\ny"`);
  });

  it("reports unterminated strings at the opening quote", () => {
    const e = lexError('let s = "abc');
    expect(e.kind).toBe("syntax");
    expect(e.message).toBe("unterminated string");
    expect(e.span.start).toBe(8);
    expect(lexError('"abc\n"').message).toBe("unterminated string");
  });

  it("rejects unknown escapes", () => {
    const e = lexError(String.raw`"a\qb"`);
    expect(e.message).toBe(String.raw`unknown escape sequence '\q'`);
    expect(e.span).toEqual({ start: 2, end: 4 });
    expect(lexError('"abc\\').message).toBe(String.raw`unknown escape sequence '\'`);
  });

  it("skips comments", () => {
    expect(kinds("a // the rest is ignored ; \"\nb")).toEqual(["identifier", "identifier", "eof"]);
    expect(kinds("// only a comment")).toEqual(["eof"]);
    expect(kinds("a / b")).toEqual(["identifier", "/", "identifier", "eof"]);
  });

  it("suggests && and || for single & and |", () => {
    expect(lexError("a & b").message).toBe("unexpected '&', did you mean '&&'?");
    expect(lexError("a | b").message).toBe("unexpected '|', did you mean '||'?");
  });

  it("rejects unknown characters", () => {
    const e = lexError("let x = 1 @ 2;");
    expect(e.message).toBe("unexpected character '@'");
    expect(e.span).toEqual({ start: 10, end: 11 });
    expect(lexError("\u0007").message).toBe("unexpected character U+0007");
  });

  it("tracks line and column across lines, CRLF and comments", () => {
    const tokens = lex("let a = 1;\r\n// note\n  fn\tf");
    const at = (text: string) => tokens.find((t) => t.text === text);
    expect(at("let")).toMatchObject({ line: 1, column: 1 });
    expect(at(";")).toMatchObject({ line: 1, column: 10 });
    expect(at("fn")).toMatchObject({ line: 3, column: 3 });
    expect(at("f")).toMatchObject({ line: 3, column: 6 });
  });

  it("agrees with Source.position for every token", () => {
    const text = [
      "fn fib(n) {",
      "  if n < 2 { return n; } // base case",
      "",
      '  return fib(n - 1) + fib(n - 2);  "done\\n"',
      "}",
      "",
    ].join("\n");
    const source = new Source(text);
    for (const token of tokenize(source)) {
      expect({ line: token.line, column: token.column }).toEqual(source.position(token.span.start));
      expect(text.slice(token.span.start, token.span.end)).toBe(token.text);
    }
  });

  it("formats errors with file, line and column", () => {
    const source = new Source("let x = 1;\nlet y = $;", "demo.lumo");
    try {
      tokenize(source);
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(LumoError);
      expect((e as LumoError).format(source)).toBe(
        "demo.lumo:2:9: syntax error: unexpected character '$'",
      );
    }
  });
});
