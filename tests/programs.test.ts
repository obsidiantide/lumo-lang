import { readFileSync, readdirSync } from "node:fs";
import { basename, join } from "node:path";
import { describe, expect, it } from "vitest";
import { LumoError } from "../src/errors.js";
import { interpret } from "../src/interpreter.js";
import type { RunOptions } from "../src/interpreter.js";
import { Source } from "../src/source.js";
import { execute } from "../src/vm.js";

/**
 * Golden tests: every tests/programs/NAME.lumo runs on both the interpreter
 * and the bytecode VM, and each one's output must match NAME.out exactly. A
 * program that fails ends its .out with the formatted error line, so the two
 * engines must also agree on every error message and position.
 */

const ENGINES = { interpreter: interpret, vm: execute } as const;

const DIR = join(import.meta.dirname, "programs");
const programs = readdirSync(DIR)
  .filter((f) => f.endsWith(".lumo"))
  .sort();

function runProgram(run: (source: Source, options: RunOptions) => void, file: string): string {
  const source = new Source(readFileSync(join(DIR, file), "utf8"), file);
  let output = "";
  try {
    run(source, { write: (text) => (output += text) });
  } catch (e) {
    if (!(e instanceof LumoError)) throw e;
    output += e.format(source) + "\n";
  }
  return output;
}

describe("tests/programs", () => {
  it("has programs to run", () => {
    expect(programs.length).toBeGreaterThan(0);
  });

  for (const file of programs) {
    for (const [engine, run] of Object.entries(ENGINES)) {
      it(`${basename(file, ".lumo")} (${engine})`, () => {
        const expected = readFileSync(join(DIR, file.replace(/\.lumo$/, ".out")), "utf8");
        expect(runProgram(run, file)).toBe(expected);
      });
    }
  }
});
