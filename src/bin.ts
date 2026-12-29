#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { main } from "./cli.js";

process.exitCode = main(process.argv.slice(2), {
  readFile: (path) => readFileSync(path, "utf8"),
  stdout: (text) => process.stdout.write(text),
  stderr: (text) => process.stderr.write(text),
});
