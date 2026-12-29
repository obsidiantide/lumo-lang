import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FunctionProto, Op, disassemble, operandCount } from "../src/bytecode.js";
import { compile } from "../src/compiler.js";
import { parse } from "../src/parser.js";
import { Source } from "../src/source.js";

function compileText(text: string): FunctionProto {
  return compile(parse(new Source(text)));
}

function listing(text: string): string {
  return disassemble(compileText(text));
}

/** The opcodes and operands of one function, without offsets or comments. */
function ops(proto: FunctionProto): string[] {
  const out: string[] = [];
  for (let offset = 0; offset < proto.code.length; ) {
    const op = proto.code[offset] as Op;
    const name = Object.entries(Op).find(([, value]) => value === op)![0];
    out.push(operandCount(op) === 1 ? `${name} ${proto.code[offset + 1]}` : name);
    offset += 1 + operandCount(op);
  }
  return out;
}

/** The function called `name`, at any depth inside `proto`. */
function nested(proto: FunctionProto, name: string): FunctionProto {
  const found = find(proto, name);
  if (found === null) throw new Error(`no function ${name}`);
  return found;
}

function find(proto: FunctionProto, name: string): FunctionProto | null {
  for (const c of proto.constants) {
    if (!(c instanceof FunctionProto)) continue;
    if (c.name === name) return c;
    const found = find(c, name);
    if (found !== null) return found;
  }
  return null;
}

describe("compiler", () => {
  it("compiles globals, operators and control flow", () => {
    expect(listing('let x = 1;\nif x < 2 && true { print(x); } else { x = -x; }')).toBe(
      [
        "== <script> (arity 0) ==",
        "0000  Const          0  1",
        '0002  DefineGlobal   1  "x"',
        '0004  GetGlobal      1  "x"',
        "0006  Const          2  2",
        "0008  Binary         7  <",
        "0010  JumpIfFalse    14",
        "0012  Pop",
        "0013  True",
        "0014  JumpIfFalse    26",
        "0016  Pop",
        '0017  GetGlobal      3  "print"',
        '0019  GetGlobal      1  "x"',
        "0021  Call           1",
        "0023  Pop",
        "0024  Jump           35",
        "0026  Pop",
        '0027  CheckGlobal    1  "x"',
        '0029  GetGlobal      1  "x"',
        "0031  Negate",
        '0032  SetGlobal      1  "x"',
        "0034  Pop",
        "0035  Nil",
        "0036  Return",
        "",
      ].join("\n"),
    );
  });

  it("keeps block variables in stack slots reserved when the block starts", () => {
    const script = compileText("{ let a = 1; let b = a; print(b); }");
    expect(ops(script)).toEqual([
      "Reserve 2",
      "Const 0",
      "DefineLocal 0",
      "GetLocal 0",
      "DefineLocal 1",
      "GetGlobal 1",
      "GetLocal 1",
      "Call 1",
      "Pop",
      "EndScope 2",
      "Nil",
      "Return",
    ]);
  });

  it("gives parameters the first slots and the body's names the next ones", () => {
    const f = nested(compileText("fn f(a, b) { let c = a + b; return c; }"), "f");
    expect(f.arity).toBe(2);
    expect(ops(f)).toEqual([
      "Reserve 1",
      "GetLocal 0",
      "GetLocal 1",
      "Binary 0",
      "DefineLocal 2",
      "GetLocal 2",
      "Return",
      "Nil",
      "Return",
    ]);
  });

  it("resolves a name the block declares later to the outer variable", () => {
    // At `print(x)` the interpreter has not run the inner `let x` yet.
    const script = compileText("let x = 1; { print(x); let x = x + 1; }");
    expect(ops(script).filter((op) => op.startsWith("Get"))).toEqual([
      "GetGlobal 2",
      "GetGlobal 1",
      "GetGlobal 1",
    ]);
  });

  it("lets nested functions capture names declared further down the block", () => {
    const outer = nested(
      compileText(`
        fn outer() {
          fn even(n) { if n == 0 { return true; } return odd(n - 1); }
          fn odd(n) { if n == 0 { return false; } return even(n - 1); }
          return even(4);
        }`),
      "outer",
    );
    expect(nested(outer, "even").captures).toEqual([{ name: "odd", isLocal: true, index: 1 }]);
    expect(nested(outer, "odd").captures).toEqual([{ name: "even", isLocal: true, index: 0 }]);
  });

  it("threads captures through intermediate functions and shares repeated ones", () => {
    const script = compileText(`
      fn a() {
        let x = 1;
        fn b() {
          fn c() { return x + x; }
          return c;
        }
        return b;
      }`);
    expect(nested(script, "b").captures).toEqual([{ name: "x", isLocal: true, index: 0 }]);
    expect(nested(script, "c").captures).toEqual([{ name: "x", isLocal: false, index: 0 }]);
    expect(ops(nested(script, "c"))).toEqual([
      "GetUpvalue 0",
      "GetUpvalue 0",
      "Binary 0",
      "Return",
      "Nil",
      "Return",
    ]);
  });

  it("compiles a redeclaration to a runtime failure after the initializer", () => {
    const script = compileText("{ let a; let a = 2; }");
    expect(ops(script)).toEqual([
      "Reserve 1",
      "Nil",
      "DefineLocal 0",
      "Const 0",
      "Fail 1",
      "EndScope 1",
      "Nil",
      "Return",
    ]);
    expect(script.constants[1]).toBe("'a' is already declared in this scope");
  });

  it("reuses constants for equal numbers and strings", () => {
    const script = compileText('print(1, 1, "a", "a");');
    expect(script.constants).toEqual(["print", 1, "a"]);
  });

  describe("on every test program", () => {
    const dir = join(import.meta.dirname, "programs");
    const files = readdirSync(dir).filter((f) => f.endsWith(".lumo"));
    const failing = new Set<Op>([
      Op.GetUpvalue,
      Op.SetUpvalue,
      Op.GetGlobal,
      Op.SetGlobal,
      Op.DefineGlobal,
      Op.CheckGlobal,
      Op.Binary,
      Op.Negate,
      Op.Call,
      Op.Fail,
    ]);

    for (const file of files) {
      it(`${file}: jumps land on instructions and failing instructions have spans`, () => {
        const pending = [compileText(readFileSync(join(dir, file), "utf8"))];
        for (let fn = pending.pop(); fn !== undefined; fn = pending.pop()) {
          const starts = new Set<number>();
          for (let at = 0; at < fn.code.length; at += 1 + operandCount(fn.code[at] as Op)) {
            starts.add(at);
          }
          for (const offset of starts) {
            const op = fn.code[offset] as Op;
            if (op === Op.Jump || op === Op.JumpIfFalse || op === Op.JumpIfTrue) {
              expect(starts.has(fn.code[offset + 1]!)).toBe(true);
            }
            if (failing.has(op)) expect(fn.spans[offset]).toBeDefined();
          }
          expect(fn.code.at(-1)).toBe(Op.Return);
          for (const c of fn.constants) if (c instanceof FunctionProto) pending.push(c);
        }
      });
    }
  });
});
