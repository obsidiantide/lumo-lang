import type { Expr, Stmt } from "../src/ast.js";

/** Renders an AST as an s-expression, so tests can compare structure compactly. */
export function sexpr(node: Expr | Stmt): string {
  switch (node.kind) {
    case "number":
      return String(node.value);
    case "string":
      return JSON.stringify(node.value);
    case "boolean":
      return String(node.value);
    case "nil":
      return "nil";
    case "identifier":
      return node.name;
    case "unary":
      return `(${node.op} ${sexpr(node.operand)})`;
    case "binary":
    case "logical":
      return `(${node.op} ${sexpr(node.left)} ${sexpr(node.right)})`;
    case "assign":
      return `(= ${node.target.name} ${sexpr(node.value)})`;
    case "call":
      return `(call ${[node.callee, ...node.args].map(sexpr).join(" ")})`;
    case "function": {
      const params = node.params.map((p) => p.name).join(" ");
      return `(fn ${node.name ?? "_"} (${params}) ${body(node.body)})`;
    }
    case "let":
      return node.init === null ? `(let ${node.name.name})` : `(let ${node.name.name} ${sexpr(node.init)})`;
    case "expr":
      return sexpr(node.expr);
    case "block":
      return body(node.body);
    case "if": {
      const parts = [sexpr(node.condition), sexpr(node.then)];
      if (node.otherwise !== null) parts.push(sexpr(node.otherwise));
      return `(if ${parts.join(" ")})`;
    }
    case "while":
      return `(while ${sexpr(node.condition)} ${sexpr(node.body)})`;
    case "fn":
      return `(def ${sexpr(node.fn)})`;
    case "return":
      return node.value === null ? "(return)" : `(return ${sexpr(node.value)})`;
  }
}

function body(stmts: readonly Stmt[]): string {
  return `{${stmts.map(sexpr).join(" ")}}`;
}
