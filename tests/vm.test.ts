import { describe, expect, it } from "vitest";
import { LumoError } from "../src/errors.js";
import { interpret } from "../src/interpreter.js";
import type { RunOptions } from "../src/interpreter.js";
import { Source } from "../src/source.js";
import { execute } from "../src/vm.js";
import { pick, rng } from "./random.js";

type Outcome = { output: string; error: { message: string; at: string } | null };

/** Runs a program to the end or to its first error, keeping what it printed. */
function outcome(run: (source: Source, options: RunOptions) => void, text: string): Outcome {
  let output = "";
  try {
    run(new Source(text), { write: (t) => (output += t) });
    return { output, error: null };
  } catch (e) {
    if (!(e instanceof LumoError)) throw e;
    return { output, error: { message: e.message, at: text.slice(e.span.start, e.span.end) } };
  }
}

function vm(text: string): Outcome {
  return outcome(execute, text);
}

describe("vm", () => {
  it("runs a program", () => {
    expect(vm('let a = 2; print(a * 21, "x" + "y", !nil);')).toEqual({
      output: "42 xy true\n",
      error: null,
    });
  });

  it("keeps a captured variable alive after its scope ends", () => {
    const text = `
      let get;
      let set;
      {
        let v = 1;
        get = fn() { return v; };
        set = fn(x) { v = x; };
      }
      set(5);
      print(get());`;
    expect(vm(text).output).toBe("5\n");
  });

  it("closes upvalues when a block ends, not only when a function returns", () => {
    const text = `
      fn f() {
        let fs = nil;
        let i = 0;
        while i < 2 {
          let k = i;
          if fs == nil { fs = fn() { return k; }; } else { print(fs(), k); }
          i = i + 1;
        }
      }
      f();`;
    expect(vm(text).output).toBe("0 1\n");
  });

  it("lets programs shadow and reassign builtins", () => {
    expect(vm('let print = 1; { let p = print; }').error).toBeNull();
    const text = 'let say = print; print = fn(x) { say("!", x); }; print(1);';
    expect(vm(text).output).toBe("! 1\n");
  });

  it("rejects an assignment to an undeclared global before evaluating the value", () => {
    expect(vm('missing = print("side effect");')).toEqual({
      output: "",
      error: { message: "assignment to undeclared variable 'missing'", at: "missing" },
    });
  });

  it("reports an uninitialized capture on both reads and writes", () => {
    const read = "fn f() { fn g() { return x; } g(); let x; } f();";
    const write = "fn f() { fn g() { x = 1; } g(); let x; } f();";
    expect(vm(read).error).toEqual({ message: "undefined variable 'x'", at: "x" });
    expect(vm(write).error).toEqual({ message: "assignment to undeclared variable 'x'", at: "x" });
  });

  it("honours maxCallDepth", () => {
    const text = "fn d(n) { if n == 0 { return 0; } return d(n - 1); } print(d(50));";
    expect(outcome((s, o) => execute(s, { ...o, maxCallDepth: 51 }), text).output).toBe("0\n");
    expect(outcome((s, o) => execute(s, { ...o, maxCallDepth: 50 }), text).error).toEqual({
      message: "stack overflow (more than 50 nested calls)",
      at: "d(n - 1)",
    });
  });

  it("runs deep recursion without using the host stack", () => {
    const text = "fn d(n) { if n == 0 { return 0; } return 1 + d(n - 1); } print(d(100000));";
    const deep = outcome((s, o) => execute(s, { ...o, maxCallDepth: 200000 }), text);
    expect(deep).toEqual({ output: "100000\n", error: null });
  });
});

/**
 * Randomized differential test: generated programs run on both engines, which
 * must print the same text and stop with the same error at the same place.
 * Programs mix globals, shadowing blocks, loops, closures that capture and
 * assign, and expressions that often fail with type errors.
 */
describe("vm against the interpreter on random programs", () => {
  const VARS = ["a", "b", "c"];

  function generator(next: () => number) {
    let loops = 0;

    const atom = (names: readonly string[]): string => {
      const roll = next();
      if (roll < 0.35 && names.length > 0) return pick(next, names);
      if (roll < 0.6) return String(Math.floor(next() * 10));
      if (roll < 0.7) return pick(next, ['"s"', '"t"', '""']);
      if (roll < 0.8) return pick(next, ["true", "false", "nil"]);
      return pick(next, ["mk(1)()", "counter()", "inc(2)", "twice(inc, 3)"]);
    };

    const expr = (names: readonly string[], depth: number): string => {
      const roll = next();
      if (depth === 0 || roll < 0.3) return atom(names);
      if (roll < 0.4) return `${pick(next, ["-", "!"])}(${expr(names, depth - 1)})`;
      if (roll < 0.5) {
        const op = pick(next, ["&&", "||"]);
        return `(${expr(names, depth - 1)} ${op} ${expr(names, depth - 1)})`;
      }
      if (roll < 0.55) return `(${pick(next, VARS)} = ${expr(names, depth - 1)})`;
      const op = pick(next, ["+", "-", "*", "/", "%", "==", "!=", "<", "<=", ">", ">="]);
      return `(${expr(names, depth - 1)} ${op} ${expr(names, depth - 1)})`;
    };

    // Expressions only assign to VARS, never to a loop counter, so every
    // loop runs exactly three times.
    const stmt = (names: string[], depth: number): string => {
      const roll = next();
      if (depth === 0 || roll < 0.35) return `print(${expr(names, 3)});`;
      if (roll < 0.5) return `${pick(next, VARS)} = ${expr(names, 2)};`;
      if (roll < 0.65) {
        return `if ${expr(names, 2)} { ${block(names, depth - 1)} } else { ${block(names, depth - 1)} }`;
      }
      if (roll < 0.8) {
        // A block that reads a name before shadowing it.
        const name = pick(next, VARS);
        return `{ print(${name}); let ${name} = ${expr(names, 2)}; ${block(names, depth - 1)} }`;
      }
      if (roll < 0.9 && loops < 3) {
        const i = `i${loops++}`;
        const body = block([...names, i], depth - 1);
        return `{ let ${i} = 0; while ${i} < 3 { ${body} ${i} = ${i} + 1; } }`;
      }
      const body = `${pick(next, VARS)} = x; return ${expr([...names, "x"], 2)};`;
      return `{ let f = fn(x) { ${body} }; print(f(${expr(names, 1)})); }`;
    };

    const block = (names: string[], depth: number): string =>
      Array.from({ length: 1 + Math.floor(next() * 3) }, () => stmt(names, depth)).join(" ");

    return () => {
      loops = 0;
      const prelude = [
        "fn mk(v) { return fn() { v = v + 1; return v; }; }",
        "let counter = mk(0);",
        "fn inc(n) { return n + 1; }",
        "fn twice(f, x) { return f(f(x)); }",
        ...VARS.map((v) => `let ${v} = ${atom([])};`),
      ];
      return [...prelude, block([...VARS], 3), "print(counter());"].join("\n");
    };
  }

  it("agrees on 1500 generated programs", () => {
    const next = rng(20261230);
    const program = generator(next);
    let failed = 0;
    for (let n = 0; n < 1500; n++) {
      const text = program();
      const expected = outcome(interpret, text);
      if (expected.error !== null) failed++;
      expect(vm(text), text).toEqual(expected);
    }
    // Both outcomes are exercised: some programs finish, many hit errors.
    expect(failed).toBeGreaterThan(100);
    expect(failed).toBeLessThan(1400);
  });
});
