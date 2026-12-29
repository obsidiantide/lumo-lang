import type { Expr, FunctionExpr, Program, Stmt } from "./ast.js";
import { BINARY_OPS, FunctionProto, Op } from "./bytecode.js";
import type { Capture } from "./bytecode.js";
import type { Span } from "./source.js";

/**
 * Compiles an AST to bytecode for the VM.
 *
 * Top-level names are globals, looked up by name at run time exactly as the
 * interpreter does, so a function may call another one declared after it.
 * Everything inside a block or a function lives in a stack slot instead.
 *
 * Every scope reserves a slot for each name it declares as soon as it is
 * entered. A slot stays uninitialized until its `let` or `fn` runs, which is
 * what lets a nested function refer to a name declared further down the
 * same block (two local functions that call each other). The compiler itself
 * never fails: problems the interpreter would report at run time, such as a
 * redeclaration, compile to a FAIL instruction at the same point.
 */
export function compile(program: Program): FunctionProto {
  const script = new FunctionCompiler(null, new FunctionProto(null, 0));
  script.statements(program.body);
  script.proto.emit(Op.Nil);
  script.proto.emit(Op.Return);
  return script.proto;
}

interface Local {
  readonly slot: number;
  /** False until the declaration has been compiled. */
  declared: boolean;
}

type Scope = Map<string, Local>;

type Resolved =
  | { readonly kind: "local"; readonly slot: number }
  | { readonly kind: "upvalue"; readonly index: number }
  | { readonly kind: "global" };

class FunctionCompiler {
  readonly proto: FunctionProto;
  private readonly enclosing: FunctionCompiler | null;
  /** Open scopes, innermost last. Empty at the top level of the script. */
  private readonly scopes: Scope[] = [];
  private nextSlot = 0;

  constructor(enclosing: FunctionCompiler | null, proto: FunctionProto) {
    this.enclosing = enclosing;
    this.proto = proto;
  }

  // ---- scopes -----------------------------------------------------------

  /** Opens a scope with the given names already declared (parameters), plus the names `body` declares. */
  private beginScope(body: readonly Stmt[], params: readonly string[] = []): number {
    const scope: Scope = new Map();
    for (const name of params) scope.set(name, { slot: this.nextSlot++, declared: true });
    let reserved = 0;
    for (const stmt of body) {
      if (stmt.kind !== "let" && stmt.kind !== "fn") continue;
      const { name } = stmt.name;
      if (scope.has(name)) continue;
      scope.set(name, { slot: this.nextSlot++, declared: false });
      reserved++;
    }
    this.scopes.push(scope);
    if (reserved > 0) this.proto.emit(Op.Reserve, reserved);
    return scope.size;
  }

  private endScope(size: number): void {
    this.scopes.pop();
    this.nextSlot -= size;
    if (size > 0) this.proto.emit(Op.EndScope, size);
  }

  private get isGlobalScope(): boolean {
    return this.enclosing === null && this.scopes.length === 0;
  }

  /**
   * Finds the variable a name refers to. Within one function, a name the
   * current block declares further down is skipped, because at that point
   * the interpreter would not see it yet either. A nested function runs
   * later, so for it the name may already be defined: it captures the slot,
   * and the VM checks on access that the slot has been initialized.
   */
  private resolve(name: string): Resolved {
    const slot = this.findLocal(name, false);
    if (slot !== null) return { kind: "local", slot };
    const index = this.findUpvalue(name);
    if (index !== null) return { kind: "upvalue", index };
    return { kind: "global" };
  }

  private findLocal(name: string, includeUndeclared: boolean): number | null {
    for (let i = this.scopes.length - 1; i >= 0; i--) {
      const local = this.scopes[i]!.get(name);
      if (local !== undefined && (local.declared || includeUndeclared)) return local.slot;
    }
    return null;
  }

  private findUpvalue(name: string): number | null {
    if (this.enclosing === null) return null;
    const slot = this.enclosing.findLocal(name, true);
    if (slot !== null) return this.addCapture({ name, isLocal: true, index: slot });
    const index = this.enclosing.findUpvalue(name);
    if (index !== null) return this.addCapture({ name, isLocal: false, index });
    return null;
  }

  private addCapture(capture: Capture): number {
    const { captures } = this.proto;
    const existing = captures.findIndex(
      (c) => c.isLocal === capture.isLocal && c.index === capture.index,
    );
    if (existing !== -1) return existing;
    return captures.push(capture) - 1;
  }

  // ---- statements -------------------------------------------------------

  statements(stmts: readonly Stmt[]): void {
    for (const stmt of stmts) this.statement(stmt);
  }

  private statement(stmt: Stmt): void {
    const { proto } = this;
    switch (stmt.kind) {
      case "expr":
        this.expression(stmt.expr);
        proto.emit(Op.Pop);
        return;
      case "let":
        if (stmt.init === null) proto.emit(Op.Nil);
        else this.expression(stmt.init);
        this.define(stmt.name.name, stmt.name.span);
        return;
      case "fn":
        // The interpreter declares the name before it builds the closure.
        // Building one has no side effects and cannot fail, so defining the
        // name afterwards behaves the same, redeclaration error included.
        this.function(stmt.fn);
        this.define(stmt.name.name, stmt.name.span);
        return;
      case "block": {
        const size = this.beginScope(stmt.body);
        this.statements(stmt.body);
        this.endScope(size);
        return;
      }
      case "if": {
        this.expression(stmt.condition);
        const toElse = proto.emit(Op.JumpIfFalse, 0);
        proto.emit(Op.Pop);
        this.statement(stmt.then);
        const toEnd = proto.emit(Op.Jump, 0);
        proto.patch(toElse, proto.code.length);
        proto.emit(Op.Pop);
        if (stmt.otherwise !== null) this.statement(stmt.otherwise);
        proto.patch(toEnd, proto.code.length);
        return;
      }
      case "while": {
        const start = proto.code.length;
        this.expression(stmt.condition);
        const toExit = proto.emit(Op.JumpIfFalse, 0);
        proto.emit(Op.Pop);
        // The body is a block, so each iteration enters a fresh scope.
        this.statement(stmt.body);
        proto.emit(Op.Jump, start);
        proto.patch(toExit, proto.code.length);
        proto.emit(Op.Pop);
        return;
      }
      case "return":
        if (stmt.value === null) proto.emit(Op.Nil);
        else this.expression(stmt.value);
        proto.emit(Op.Return);
        return;
    }
  }

  /** Stores the value on top of the stack in a newly declared name. */
  private define(name: string, span: Span): void {
    if (this.isGlobalScope) {
      this.proto.emit(Op.DefineGlobal, this.proto.constant(name), span);
      return;
    }
    const local = this.scopes[this.scopes.length - 1]!.get(name)!;
    if (local.declared) {
      const message = `'${name}' is already declared in this scope`;
      this.proto.emit(Op.Fail, this.proto.constant(message), span);
      return;
    }
    local.declared = true;
    this.proto.emit(Op.DefineLocal, local.slot);
  }

  // ---- expressions ------------------------------------------------------

  private expression(expr: Expr): void {
    const { proto } = this;
    switch (expr.kind) {
      case "number":
      case "string":
        proto.emit(Op.Const, proto.constant(expr.value));
        return;
      case "boolean":
        proto.emit(expr.value ? Op.True : Op.False);
        return;
      case "nil":
        proto.emit(Op.Nil);
        return;
      case "identifier": {
        const target = this.resolve(expr.name);
        if (target.kind === "local") proto.emit(Op.GetLocal, target.slot);
        else if (target.kind === "upvalue") proto.emit(Op.GetUpvalue, target.index, expr.span);
        else proto.emit(Op.GetGlobal, proto.constant(expr.name), expr.span);
        return;
      }
      case "assign": {
        const { name, span } = expr.target;
        const target = this.resolve(name);
        if (target.kind === "global") {
          // The interpreter rejects an undeclared target before it
          // evaluates the value, so its side effects never happen.
          proto.emit(Op.CheckGlobal, proto.constant(name), span);
        }
        this.expression(expr.value);
        if (target.kind === "local") proto.emit(Op.SetLocal, target.slot);
        else if (target.kind === "upvalue") proto.emit(Op.SetUpvalue, target.index, span);
        else proto.emit(Op.SetGlobal, proto.constant(name), span);
        return;
      }
      case "unary":
        this.expression(expr.operand);
        if (expr.op === "!") proto.emit(Op.Not);
        else proto.emit(Op.Negate, undefined, expr.span);
        return;
      case "binary":
        this.expression(expr.left);
        this.expression(expr.right);
        proto.emit(Op.Binary, BINARY_OPS.indexOf(expr.op), expr.opSpan);
        return;
      case "logical": {
        this.expression(expr.left);
        const toEnd = proto.emit(expr.op === "&&" ? Op.JumpIfFalse : Op.JumpIfTrue, 0);
        proto.emit(Op.Pop);
        this.expression(expr.right);
        proto.patch(toEnd, proto.code.length);
        return;
      }
      case "call":
        this.expression(expr.callee);
        for (const arg of expr.args) this.expression(arg);
        proto.emit(Op.Call, expr.args.length, expr.span);
        return;
      case "function":
        this.function(expr);
        return;
    }
  }

  private function(fn: FunctionExpr): void {
    const inner = new FunctionCompiler(this, new FunctionProto(fn.name, fn.params.length));
    // Parameters and body share one scope, as in the interpreter. The
    // function's own RETURN pops the frame, so the scope is never ended.
    inner.beginScope(fn.body, fn.params.map((p) => p.name));
    inner.statements(fn.body);
    inner.proto.emit(Op.Nil);
    inner.proto.emit(Op.Return);
    this.proto.emit(Op.Closure, this.proto.constant(inner.proto));
  }
}
