import { readFileSync, readdirSync } from "node:fs";
import { basename, join } from "node:path";
import { describe, expect, it } from "vitest";
import { LumoError } from "../src/errors.js";
import { interpret } from "../src/interpreter.js";
import { Source } from "../src/source.js";

/**
 * Golden tests: every tests/programs/NAME.lumo runs and its output must match
 * NAME.out exactly. A program that fails ends its .out with the formatted
 * error line. The same files will drive the interpreter-vs-VM differential
 * test once the VM exists.
 */

const DIR = join(import.meta.dirname, "programs");
const programs = readdirSync(DIR)
  .filter((f) => f.endsWith(".lumo"))
  .sort();

function runProgram(file: string): string {
  const source = new Source(readFileSync(join(DIR, file), "utf8"), file);
  let output = "";
  try {
    interpret(source, { write: (text) => (output += text) });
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
    it(basename(file, ".lumo"), () => {
      const expected = readFileSync(join(DIR, file.replace(/\.lumo$/, ".out")), "utf8");
      expect(runProgram(file)).toBe(expected);
    });
  }
});
