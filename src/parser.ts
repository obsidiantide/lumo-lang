import { join } from "./ast.js";
import type {
  BinaryOp,
  BlockStmt,
  Expr,
  FunctionExpr,
  Identifier,
  IfStmt,
  Program,
  Stmt,
} from "./ast.js";
import { LumoError } from "./errors.js";
import { tokenize } from "./lexer.js";
import type { Source, Span } from "./source.js";
import type { Token, TokenKind } from "./token.js";

/**
 * Binding powers for infix operators, lowest first. A Pratt parser keeps
 * parsing infix operators while their binding power is above the caller's
 * minimum; left-associative operators parse their right side at `bp + 1`,
 * the right-associative `=` at `bp`.
 */
const enum Bp {
  Lowest = 0,
  Assign = 1,
  Or = 2,
  And = 3,
  Equality = 4,
  Comparison = 5,
  Term = 6,
  Factor = 7,
  Unary = 8,
  Call = 9,
}

const INFIX_BP: Partial<Record<TokenKind, Bp>> = {
  "=": Bp.Assign,
  "||": Bp.Or,
  "&&": Bp.And,
  "==": Bp.Equality,
  "!=": Bp.Equality,
  "<": Bp.Comparison,
  "<=": Bp.Comparison,
  ">": Bp.Comparison,
  ">=": Bp.Comparison,
  "+": Bp.Term,
  "-": Bp.Term,
  "*": Bp.Factor,
  "/": Bp.Factor,
  "%": Bp.Factor,
  "(": Bp.Call,
};

export function parse(source: Source): Program {
  return new Parser(tokenize(source)).program();
}

/** Parses a single expression; the whole input must be consumed. */
export function parseExpression(source: Source): Expr {
  return new Parser(tokenize(source)).expressionOnly();
}

class Parser {
  private readonly tokens: readonly Token[];
  private pos = 0;
  /** Nesting depth of function bodies, to reject `return` at the top level. */
  private functionDepth = 0;

  constructor(tokens: readonly Token[]) {
    this.tokens = tokens;
  }

  program(): Program {
    const body: Stmt[] = [];
    while (!this.check("eof")) {
      body.push(this.statement());
    }
    const end = this.peek().span;
    return { body, span: { start: 0, end: end.end } };
  }

  expressionOnly(): Expr {
    const expr = this.expression(Bp.Lowest);
    this.expect("eof", "after expression");
    return expr;
  }

  // ---- statements -------------------------------------------------------

  private statement(): Stmt {
    const token = this.peek();
    switch (token.kind) {
      case "let":
        return this.letStatement();
      case "fn":
        // `fn name(...)` declares; `fn (...)` starts an expression statement.
        if (this.peekAt(1).kind === "identifier") {
          return this.fnDeclaration();
        }
        break;
      case "if":
        return this.ifStatement();
      case "while":
        return this.whileStatement();
      case "return":
        return this.returnStatement();
      case "{":
        return this.block();
      default:
        break;
    }
    const expr = this.expression(Bp.Lowest);
    const semi = this.expect(";", "after expression");
    return { kind: "expr", expr, span: join(expr.span, semi.span) };
  }

  private letStatement(): Stmt {
    const keyword = this.advance();
    const name = this.identifier("after 'let'");
    let init: Expr | null = null;
    if (this.match("=")) {
      init = this.expression(Bp.Lowest);
    }
    const semi = this.expect(";", "after variable declaration");
    return { kind: "let", name, init, span: join(keyword.span, semi.span) };
  }

  private fnDeclaration(): Stmt {
    const keyword = this.advance();
    const name = this.identifier("after 'fn'");
    const fn = this.functionRest(keyword, name.name);
    return { kind: "fn", name, fn, span: fn.span };
  }

  private ifStatement(): IfStmt {
    const keyword = this.advance();
    const condition = this.expression(Bp.Lowest);
    const then = this.block("after if condition");
    let otherwise: BlockStmt | IfStmt | null = null;
    if (this.match("else")) {
      otherwise = this.check("if") ? this.ifStatement() : this.block("after 'else'");
    }
    const end = otherwise ?? then;
    return { kind: "if", condition, then, otherwise, span: join(keyword.span, end.span) };
  }

  private whileStatement(): Stmt {
    const keyword = this.advance();
    const condition = this.expression(Bp.Lowest);
    const body = this.block("after while condition");
    return { kind: "while", condition, body, span: join(keyword.span, body.span) };
  }

  private returnStatement(): Stmt {
    const keyword = this.advance();
    if (this.functionDepth === 0) {
      throw this.error("'return' outside of a function", keyword.span);
    }
    const value = this.check(";") ? null : this.expression(Bp.Lowest);
    const semi = this.expect(";", "after return value");
    return { kind: "return", value, span: join(keyword.span, semi.span) };
  }

  private block(context = "to start a block"): BlockStmt {
    const open = this.expect("{", context);
    const body: Stmt[] = [];
    while (!this.check("}") && !this.check("eof")) {
      body.push(this.statement());
    }
    if (this.check("eof")) {
      throw this.error("unclosed '{'", open.span);
    }
    const close = this.advance();
    return { kind: "block", body, span: join(open.span, close.span) };
  }

  // ---- expressions ------------------------------------------------------

  private expression(minBp: Bp): Expr {
    let left = this.prefix();
    for (;;) {
      const op = this.peek();
      const bp = INFIX_BP[op.kind];
      if (bp === undefined) {
        return left;
      }
      // Assignment is right-associative: while parsing the right side of
      // `a = b = c`, the second `=` must still bind.
      const binds = bp > minBp || (bp === Bp.Assign && minBp === Bp.Assign);
      if (!binds) {
        return left;
      }
      left = this.infix(left, op, bp);
    }
  }

  private prefix(): Expr {
    const token = this.advance();
    switch (token.kind) {
      case "number":
        return { kind: "number", value: token.value as number, span: token.span };
      case "string":
        return { kind: "string", value: token.value as string, span: token.span };
      case "true":
      case "false":
        return { kind: "boolean", value: token.kind === "true", span: token.span };
      case "nil":
        return { kind: "nil", span: token.span };
      case "identifier":
        return { kind: "identifier", name: token.text, span: token.span };
      case "-":
      case "!": {
        const operand = this.expression(Bp.Unary - 1);
        return { kind: "unary", op: token.kind, operand, span: join(token.span, operand.span) };
      }
      case "(": {
        const inner = this.expression(Bp.Lowest);
        this.expect(")", "to close '('");
        return inner;
      }
      case "fn":
        return this.functionRest(token, null);
      default:
        throw this.error(`expected an expression, found ${describe(token)}`, token.span);
    }
  }

  private infix(left: Expr, op: Token, bp: Bp): Expr {
    this.advance();
    switch (op.kind) {
      case "(":
        return this.callRest(left);
      case "=": {
        if (left.kind !== "identifier") {
          throw this.error("invalid assignment target", left.span);
        }
        const value = this.expression(Bp.Assign);
        return { kind: "assign", target: left, value, span: join(left.span, value.span) };
      }
      case "&&":
      case "||": {
        const right = this.expression(bp);
        return { kind: "logical", op: op.kind, left, right, span: join(left.span, right.span) };
      }
      default: {
        const right = this.expression(bp);
        return {
          kind: "binary",
          op: op.kind as BinaryOp,
          left,
          right,
          opSpan: op.span,
          span: join(left.span, right.span),
        };
      }
    }
  }

  private callRest(callee: Expr): Expr {
    const args: Expr[] = [];
    if (!this.check(")")) {
      do {
        if (this.check(")")) break; // trailing comma
        args.push(this.expression(Bp.Lowest));
      } while (this.match(","));
    }
    const close = this.expect(")", "after call arguments");
    return { kind: "call", callee, args, span: join(callee.span, close.span) };
  }

  /** Parameters and body of a function; `keyword` is the already consumed `fn`. */
  private functionRest(keyword: Token, name: string | null): FunctionExpr {
    this.expect("(", name === null ? "after 'fn'" : "after function name");
    const params: Identifier[] = [];
    const seen = new Set<string>();
    if (!this.check(")")) {
      do {
        if (this.check(")")) break;
        const param = this.identifier("as parameter name");
        if (seen.has(param.name)) {
          throw this.error(`duplicate parameter '${param.name}'`, param.span);
        }
        seen.add(param.name);
        params.push(param);
      } while (this.match(","));
    }
    this.expect(")", "after parameters");
    this.functionDepth++;
    const body = this.block("before function body");
    this.functionDepth--;
    return { kind: "function", name, params, body: body.body, span: join(keyword.span, body.span) };
  }

  // ---- token helpers ----------------------------------------------------

  private identifier(context: string): Identifier {
    const token = this.expect("identifier", context);
    return { kind: "identifier", name: token.text, span: token.span };
  }

  private peek(): Token {
    return this.tokens[this.pos]!;
  }

  private peekAt(offset: number): Token {
    return this.tokens[Math.min(this.pos + offset, this.tokens.length - 1)]!;
  }

  private advance(): Token {
    const token = this.tokens[this.pos]!;
    if (token.kind !== "eof") this.pos++;
    return token;
  }

  private check(kind: TokenKind): boolean {
    return this.peek().kind === kind;
  }

  private match(kind: TokenKind): boolean {
    if (!this.check(kind)) return false;
    this.advance();
    return true;
  }

  private expect(kind: TokenKind, context: string): Token {
    const token = this.peek();
    if (token.kind !== kind) {
      const wanted = kind === "identifier" ? "a name" : kind === "eof" ? "end of input" : `'${kind}'`;
      throw this.error(`expected ${wanted} ${context}, found ${describe(token)}`, token.span);
    }
    return this.advance();
  }

  private error(message: string, span: Span): LumoError {
    return new LumoError("syntax", message, span);
  }
}

function describe(token: Token): string {
  switch (token.kind) {
    case "eof":
      return "end of input";
    case "number":
    case "string":
      return token.text;
    case "identifier":
      return `name '${token.text}'`;
    default:
      return `'${token.kind}'`;
  }
}
