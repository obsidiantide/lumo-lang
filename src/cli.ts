import { LumoError } from "./errors.js";
import { interpret } from "./interpreter.js";
import { Source } from "./source.js";

export interface CliIo {
  readonly readFile: (path: string) => string;
  readonly stdout: (text: string) => void;
  readonly stderr: (text: string) => void;
}

const USAGE = "usage: lumo <file.lumo>\n";

/** Runs `lumo <file>` and returns the process exit code. */
export function main(args: readonly string[], io: CliIo): number {
  if (args.length === 1 && (args[0] === "-h" || args[0] === "--help")) {
    io.stdout(USAGE);
    return 0;
  }
  if (args.length !== 1) {
    io.stderr(USAGE);
    return 2;
  }
  const path = args[0]!;
  let text: string;
  try {
    text = io.readFile(path);
  } catch (e) {
    io.stderr(`lumo: cannot read ${path}: ${e instanceof Error ? e.message : String(e)}\n`);
    return 2;
  }
  const source = new Source(text, path);
  try {
    interpret(source, { write: io.stdout });
    return 0;
  } catch (e) {
    if (e instanceof LumoError) {
      io.stderr(e.format(source) + "\n");
      return 1;
    }
    throw e;
  }
}
