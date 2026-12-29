import { disassemble } from "./bytecode.js";
import { compile } from "./compiler.js";
import { LumoError } from "./errors.js";
import { interpret } from "./interpreter.js";
import { parse } from "./parser.js";
import { Source } from "./source.js";
import { execute } from "./vm.js";

export interface CliIo {
  readonly readFile: (path: string) => string;
  readonly stdout: (text: string) => void;
  readonly stderr: (text: string) => void;
}

const USAGE = `usage: lumo [--interpret | --disasm] <file.lumo>

Runs the file on the bytecode VM.
  --interpret  run it on the tree-walking interpreter instead
  --disasm     print the compiled bytecode instead of running it
`;

type Mode = "vm" | "interpret" | "disasm";

const FLAGS: ReadonlyMap<string, Mode> = new Map([
  ["--interpret", "interpret"],
  ["--disasm", "disasm"],
]);

/** Runs `lumo [flag] <file>` and returns the process exit code. */
export function main(args: readonly string[], io: CliIo): number {
  if (args.length === 1 && (args[0] === "-h" || args[0] === "--help")) {
    io.stdout(USAGE);
    return 0;
  }
  const mode = args.length === 1 ? "vm" : FLAGS.get(args[0] ?? "");
  const path = args[args.length - 1];
  if (args.length > 2 || mode === undefined || path === undefined || path.startsWith("-")) {
    io.stderr(USAGE);
    return 2;
  }
  let text: string;
  try {
    text = io.readFile(path);
  } catch (e) {
    io.stderr(`lumo: cannot read ${path}: ${e instanceof Error ? e.message : String(e)}\n`);
    return 2;
  }
  const source = new Source(text, path);
  try {
    if (mode === "disasm") io.stdout(disassemble(compile(parse(source))));
    else if (mode === "interpret") interpret(source, { write: io.stdout });
    else execute(source, { write: io.stdout });
    return 0;
  } catch (e) {
    if (e instanceof LumoError) {
      io.stderr(e.format(source) + "\n");
      return 1;
    }
    throw e;
  }
}
