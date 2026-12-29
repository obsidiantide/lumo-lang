import { describe, expect, it } from "vitest";
import { main } from "../src/cli.js";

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
    expect(cli([])).toEqual({ code: 2, stdout: "", stderr: "usage: lumo <file.lumo>\n" });
    expect(cli(["a", "b"]).code).toBe(2);
    expect(cli(["--help"])).toEqual({ code: 0, stdout: "usage: lumo <file.lumo>\n", stderr: "" });
  });

  it("reports unreadable files", () => {
    expect(cli(["missing.lumo"])).toEqual({
      code: 2,
      stdout: "",
      stderr: "lumo: cannot read missing.lumo: no such file\n",
    });
  });
});
