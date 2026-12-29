import type { Span } from "./source.js";

export type BinaryOp = "+" | "-" | "*" | "/" | "%" | "==" | "!=" | "<" | "<=" | ">" | ">=";
export type LogicalOp = "&&" | "||";
export type UnaryOp = "-" | "!";

export interface NumberLiteral {
  readonly kind: "number";
  readonly value: number;
  readonly span: Span;
}

export interface StringLiteral {
  readonly kind: "string";
  readonly value: string;
  readonly span: Span;
}

export interface BooleanLiteral {
  readonly kind: "boolean";
  readonly value: boolean;
  readonly span: Span;
}

export interface NilLiteral {
  readonly kind: "nil";
  readonly span: Span;
}

export interface Identifier {
  readonly kind: "identifier";
  readonly name: string;
  readonly span: Span;
}

export interface UnaryExpr {
  readonly kind: "unary";
  readonly op: UnaryOp;
  readonly operand: Expr;
  readonly span: Span;
}

export interface BinaryExpr {
  readonly kind: "binary";
  readonly op: BinaryOp;
  readonly left: Expr;
  readonly right: Expr;
  /** Span of the operator token, which is where runtime type errors point. */
  readonly opSpan: Span;
  readonly span: Span;
}

export interface LogicalExpr {
  readonly kind: "logical";
  readonly op: LogicalOp;
  readonly left: Expr;
  readonly right: Expr;
  readonly span: Span;
}

export interface AssignExpr {
  readonly kind: "assign";
  readonly target: Identifier;
  readonly value: Expr;
  readonly span: Span;
}

export interface CallExpr {
  readonly kind: "call";
  readonly callee: Expr;
  readonly args: readonly Expr[];
  readonly span: Span;
}

export interface FunctionExpr {
  readonly kind: "function";
  /** The declared name, or null for an anonymous `fn (...) { ... }`. */
  readonly name: string | null;
  readonly params: readonly Identifier[];
  readonly body: readonly Stmt[];
  readonly span: Span;
}

export type Expr =
  | NumberLiteral
  | StringLiteral
  | BooleanLiteral
  | NilLiteral
  | Identifier
  | UnaryExpr
  | BinaryExpr
  | LogicalExpr
  | AssignExpr
  | CallExpr
  | FunctionExpr;

export interface LetStmt {
  readonly kind: "let";
  readonly name: Identifier;
  readonly init: Expr | null;
  readonly span: Span;
}

export interface ExprStmt {
  readonly kind: "expr";
  readonly expr: Expr;
  readonly span: Span;
}

export interface BlockStmt {
  readonly kind: "block";
  readonly body: readonly Stmt[];
  readonly span: Span;
}

export interface IfStmt {
  readonly kind: "if";
  readonly condition: Expr;
  readonly then: BlockStmt;
  /** `else { ... }`, `else if ...`, or null. */
  readonly otherwise: BlockStmt | IfStmt | null;
  readonly span: Span;
}

export interface WhileStmt {
  readonly kind: "while";
  readonly condition: Expr;
  readonly body: BlockStmt;
  readonly span: Span;
}

export interface FnDecl {
  readonly kind: "fn";
  readonly name: Identifier;
  readonly fn: FunctionExpr;
  readonly span: Span;
}

export interface ReturnStmt {
  readonly kind: "return";
  readonly value: Expr | null;
  readonly span: Span;
}

export type Stmt = LetStmt | ExprStmt | BlockStmt | IfStmt | WhileStmt | FnDecl | ReturnStmt;

export interface Program {
  readonly body: readonly Stmt[];
  readonly span: Span;
}

export function join(a: Span, b: Span): Span {
  return { start: Math.min(a.start, b.start), end: Math.max(a.end, b.end) };
}
