import { describe, expect, it } from "vitest";
import { parseExpression } from "../src/parser.js";
import { Source } from "../src/source.js";
import { pick, rng } from "./random.js";
import { sexpr } from "./sexpr.js";

/**
 * Randomized check of precedence and associativity. Trees are generated,
 * printed with the fewest parentheses an independent precedence table
 * allows, parsed back, and compared structurally. A parser that got any
 * level or associativity wrong would build a different tree.
 */

type Tree =
  | { t: "atom"; text: string }
  | { t: "unary"; op: string; operand: Tree }
  | { t: "binary"; op: string; left: Tree; right: Tree }
  | { t: "call"; callee: Tree; args: Tree[] }
  | { t: "assign"; name: string; value: Tree };

const LEVELS: readonly (readonly string[])[] = [
  ["||"],
  ["&&"],
  ["==", "!="],
  ["<", "<=", ">", ">="],
  ["+", "-"],
  ["*", "/", "%"],
];
const ASSIGN_PREC = 0;
const UNARY_PREC = LEVELS.length + 1;
const CALL_PREC = LEVELS.length + 2;
const ATOM_PREC = LEVELS.length + 3;
const NAMES = ["a", "b", "c", "f", "g"];

function binaryPrec(op: string): number {
  return LEVELS.findIndex((level) => level.includes(op)) + 1;
}

function prec(tree: Tree): number {
  switch (tree.t) {
    case "atom":
      return ATOM_PREC;
    case "unary":
      return UNARY_PREC;
    case "binary":
      return binaryPrec(tree.op);
    case "call":
      return CALL_PREC;
    case "assign":
      return ASSIGN_PREC;
  }
}

function generate(next: () => number, depth: number): Tree {
  const roll = next();
  if (depth === 0 || roll < 0.15) {
    return { t: "atom", text: next() < 0.5 ? pick(next, NAMES) : String(Math.floor(next() * 100)) };
  }
  if (roll < 0.25) {
    return { t: "unary", op: pick(next, ["-", "!"]), operand: generate(next, depth - 1) };
  }
  if (roll < 0.33) {
    const args = Array.from({ length: Math.floor(next() * 3) }, () => generate(next, depth - 1));
    return { t: "call", callee: generate(next, depth - 1), args };
  }
  if (roll < 0.38) {
    return { t: "assign", name: pick(next, NAMES), value: generate(next, depth - 1) };
  }
  const op = pick(next, pick(next, LEVELS));
  return { t: "binary", op, left: generate(next, depth - 1), right: generate(next, depth - 1) };
}

function render(tree: Tree): string {
  const wrap = (child: Tree, needsParens: boolean): string =>
    needsParens ? `(${render(child)})` : render(child);
  switch (tree.t) {
    case "atom":
      return tree.text;
    case "unary":
      // A space keeps "- -a" readable; the lexer has no "--" token anyway.
      return `${tree.op} ${wrap(tree.operand, prec(tree.operand) < UNARY_PREC)}`;
    case "call":
      return `${wrap(tree.callee, prec(tree.callee) < CALL_PREC)}(${tree.args.map(render).join(", ")})`;
    case "assign":
      return `${tree.name} = ${wrap(tree.value, prec(tree.value) < ASSIGN_PREC)}`;
    case "binary": {
      const p = binaryPrec(tree.op);
      const left = wrap(tree.left, prec(tree.left) < p);
      const right = wrap(tree.right, prec(tree.right) <= p);
      return `${left} ${tree.op} ${right}`;
    }
  }
}

function expected(tree: Tree): string {
  switch (tree.t) {
    case "atom":
      return tree.text;
    case "unary":
      return `(${tree.op} ${expected(tree.operand)})`;
    case "call":
      return `(call ${[tree.callee, ...tree.args].map(expected).join(" ")})`;
    case "assign":
      return `(= ${tree.name} ${expected(tree.value)})`;
    case "binary":
      return `(${tree.op} ${expected(tree.left)} ${expected(tree.right)})`;
  }
}

describe("parser on random expressions", () => {
  it("round-trips 2000 minimally parenthesized trees", () => {
    const next = rng(20261229);
    for (let i = 0; i < 2000; i++) {
      const tree = generate(next, 6);
      const text = render(tree);
      expect(sexpr(parseExpression(new Source(text))), text).toBe(expected(tree));
    }
  });
});
