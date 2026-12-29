import { LumoError } from "./errors.js";
import type { Source } from "./source.js";
import { isKeyword } from "./token.js";
import type { Punctuator, Token, TokenKind } from "./token.js";

/** Two-character operators, checked before their one-character prefixes. */
const TWO_CHAR: ReadonlySet<string> = new Set(["==", "!=", "<=", ">=", "&&", "||"]);
const ONE_CHAR: ReadonlySet<string> = new Set("(){},;+-*/%!=<>");

const ESCAPES: Readonly<Record<string, string>> = {
  n: "\n",
  t: "\t",
  r: "\r",
  '"': '"',
  "\\": "\\",
};

/**
 * Turns source text into tokens. The whole input is scanned eagerly: the
 * programs are small, and a token array lets the parser look ahead freely.
 * The first malformed token throws a syntax LumoError.
 */
export function tokenize(source: Source): Token[] {
  return new Lexer(source).run();
}

class Lexer {
  private readonly text: string;
  private pos = 0;
  private line = 1;
  private lineStart = 0;
  private readonly tokens: Token[] = [];

  constructor(source: Source) {
    this.text = source.text;
  }

  run(): Token[] {
    for (;;) {
      this.skipTrivia();
      if (this.pos >= this.text.length) {
        this.push("eof", this.pos, undefined);
        return this.tokens;
      }
      this.scanToken();
    }
  }

  private scanToken(): void {
    const start = this.pos;
    const c = this.text[start]!;

    if (isDigit(c)) {
      this.scanNumber(start);
    } else if (isIdentStart(c)) {
      while (this.pos < this.text.length && isIdentPart(this.text[this.pos]!)) {
        this.pos++;
      }
      const word = this.text.slice(start, this.pos);
      this.push(isKeyword(word) ? word : "identifier", start, undefined);
    } else if (c === '"') {
      this.scanString(start);
    } else {
      const two = this.text.slice(start, start + 2);
      if (TWO_CHAR.has(two)) {
        this.pos += 2;
        this.push(two as Punctuator, start, undefined);
      } else if (ONE_CHAR.has(c)) {
        this.pos += 1;
        this.push(c as Punctuator, start, undefined);
      } else if (c === "&" || c === "|") {
        throw this.error(`unexpected '${c}', did you mean '${c}${c}'?`, start, start + 1);
      } else {
        throw this.error(`unexpected character ${describeChar(c)}`, start, start + 1);
      }
    }
  }

  private scanNumber(start: number): void {
    this.skipDigits();
    if (this.text[this.pos] === "." && isDigit(this.text[this.pos + 1] ?? "")) {
      this.pos++;
      this.skipDigits();
    }
    const next = this.text[this.pos];
    if (next !== undefined && (isIdentPart(next) || next === ".")) {
      // "12abc" or "1.": reject the whole run instead of splitting it into
      // two tokens the parser would complain about less clearly.
      let end = this.pos;
      while (end < this.text.length && (isIdentPart(this.text[end]!) || this.text[end] === ".")) {
        end++;
      }
      throw this.error(`invalid number literal '${this.text.slice(start, end)}'`, start, end);
    }
    this.push("number", start, Number(this.text.slice(start, this.pos)));
  }

  private scanString(start: number): void {
    this.pos++; // opening quote
    let value = "";
    for (;;) {
      const c = this.text[this.pos];
      if (c === undefined || c === "\n") {
        throw this.error("unterminated string", start, this.pos);
      }
      if (c === '"') {
        this.pos++;
        break;
      }
      if (c === "\\") {
        const e = this.text[this.pos + 1];
        const decoded = e === undefined ? undefined : ESCAPES[e];
        if (decoded === undefined) {
          const shown = e === undefined || e === "\n" ? "\\" : `\\${e}`;
          throw this.error(`unknown escape sequence '${shown}'`, this.pos, this.pos + shown.length);
        }
        value += decoded;
        this.pos += 2;
        continue;
      }
      value += c;
      this.pos++;
    }
    this.push("string", start, value);
  }

  private skipDigits(): void {
    while (this.pos < this.text.length && isDigit(this.text[this.pos]!)) {
      this.pos++;
    }
  }

  /** Skips whitespace and // comments, keeping line bookkeeping up to date. */
  private skipTrivia(): void {
    while (this.pos < this.text.length) {
      const c = this.text[this.pos]!;
      if (c === "\n") {
        this.pos++;
        this.line++;
        this.lineStart = this.pos;
      } else if (c === " " || c === "\t" || c === "\r") {
        this.pos++;
      } else if (c === "/" && this.text[this.pos + 1] === "/") {
        while (this.pos < this.text.length && this.text[this.pos] !== "\n") {
          this.pos++;
        }
      } else {
        return;
      }
    }
  }

  private push(kind: TokenKind, start: number, value: number | string | undefined): void {
    const token: Token = {
      kind,
      text: this.text.slice(start, this.pos),
      span: { start, end: this.pos },
      line: this.line,
      column: start - this.lineStart + 1,
      ...(value === undefined ? {} : { value }),
    };
    this.tokens.push(token);
  }

  private error(message: string, start: number, end: number): LumoError {
    return new LumoError("syntax", message, { start, end });
  }
}

function isDigit(c: string): boolean {
  return c >= "0" && c <= "9";
}

function isIdentStart(c: string): boolean {
  return (c >= "a" && c <= "z") || (c >= "A" && c <= "Z") || c === "_";
}

function isIdentPart(c: string): boolean {
  return isIdentStart(c) || isDigit(c);
}

function describeChar(c: string): string {
  const code = c.codePointAt(0)!;
  return code < 0x20 || code === 0x7f
    ? `U+${code.toString(16).toUpperCase().padStart(4, "0")}`
    : `'${c}'`;
}
