import type { Span } from "./source.js";

export const KEYWORDS = [
  "let",
  "fn",
  "if",
  "else",
  "while",
  "return",
  "true",
  "false",
  "nil",
] as const;

export type Keyword = (typeof KEYWORDS)[number];

export type Punctuator =
  | "("
  | ")"
  | "{"
  | "}"
  | ","
  | ";"
  | "+"
  | "-"
  | "*"
  | "/"
  | "%"
  | "!"
  | "="
  | "=="
  | "!="
  | "<"
  | "<="
  | ">"
  | ">="
  | "&&"
  | "||";

export type TokenKind = "number" | "string" | "identifier" | "eof" | Keyword | Punctuator;

export interface Token {
  readonly kind: TokenKind;
  /** The exact source text of the token ("" for eof). */
  readonly text: string;
  /** Decoded value for number and string literals. */
  readonly value?: number | string;
  readonly span: Span;
  /** 1-based position of the first character. */
  readonly line: number;
  readonly column: number;
}

const keywordSet: ReadonlySet<string> = new Set(KEYWORDS);

export function isKeyword(word: string): word is Keyword {
  return keywordSet.has(word);
}
