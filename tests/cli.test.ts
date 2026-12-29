import { describe, expect, it } from "vitest";
import { main } from "../src/cli.js";

const USAGE = `usage: lumo [--interpret | --disasm] <file.lumo>

Runs the file on the bytecode VM.
  --interpret  run it on the tree-walking interpreter instead
  --disasm     print the compiled bytecode instead of running it
`;

function cli(args: string[], files: Record<string, string> = {}) {
  let stdout = "";
  let stderr = "";
  const code = main(args, {
    readFile: (path) => {
      const text = files[path];
      if (text === undefined) throw new Error("no such file");
      return text;
    },
    stdout: (t) => (stdout += t),
    stderr: (t) => (stderr += t),
  });
  return { code, stdout, stderr };
}

describe("lumo cli", () => {
  it("runs a file", () => {
    expect(cli(["hi.lumo"], { "hi.lumo": 'print("hi");' })).toEqual({
      code: 0,
      stdout: "hi\n",
      stderr: "",
    });
  });

  it("runs the same file on the interpreter with --interpret", () => {
    const files = { "c.lumo": "fn f(n) { return n * 2; } print(f(21));" };
    expect(cli(["--interpret", "c.lumo"], files)).toEqual(cli(["c.lumo"], files));
    expect(cli(["--interpret", "c.lumo"], files).stdout).toBe("42\n");
  });

  it("prints bytecode with --disasm without running the program", () => {
    const result = cli(["--disasm", "d.lumo"], { "d.lumo": 'print("hi");' });
    expect(result).toEqual({
      code: 0,
      stdout: [
        "== <script> (arity 0) ==",
        '0000  GetGlobal      0  "print"',
        '0002  Const          1  "hi"',
        "0004  Call           1",
        "0006  Pop",
        "0007  Nil",
        "0008  Return",
        "",
      ].join("\n"),
      stderr: "",
    });
    expect(cli(["--disasm", "e.lumo"], { "e.lumo": "let;" }).code).toBe(1);
  });

  it("reports syntax and runtime errors with exit code 1", () => {
    const syntax = cli(["a.lumo"], { "a.lumo": "let x = ;" });
    expect(syntax.code).toBe(1);
    expect(syntax.stderr).toBe("a.lumo:1:9: syntax error: expected an expression, found ';'\n");

    const runtime = cli(["b.lumo"], { "b.lumo": 'print("partial");\nprint(1 / 0);' });
    expect(runtime).toEqual({
      code: 1,
      stdout: "partial\n",
      stderr: "b.lumo:2:9: runtime error: division by zero\n",
    });
  });

  it("prints usage for wrong arguments and --help", () => {
    expect(cli([])).toEqual({ code: 2, stdout: "", stderr: USAGE });
    expect(cli(["a", "b"]).code).toBe(2);
    expect(cli(["--vm", "a"]).code).toBe(2);
    expect(cli(["toString", "a"]).code).toBe(2);
    expect(cli(["--disasm", "-"]).code).toBe(2);
    expect(cli(["--interpret"]).code).toBe(2);
    expect(cli(["--interpret", "--disasm", "a"]).code).toBe(2);
    expect(cli(["--help"])).toEqual({ code: 0, stdout: USAGE, stderr: "" });
  });

  it("reports unreadable files", () => {
    expect(cli(["missing.lumo"])).toEqual({
      code: 2,
      stdout: "",
      stderr: "lumo: cannot read missing.lumo: no such file\n",
    });
  });
});
