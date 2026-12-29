// Times the same programs on both engines, using the compiled build:
// `npm run bench` builds first. Each figure is the best of several runs.
import { performance } from "node:perf_hooks";
import { stdout } from "node:process";
import { execute, interpret, Source } from "../dist/index.js";

const PROGRAMS = {
  "fib(25)": `
    fn fib(n) { if n < 2 { return n; } return fib(n - 1) + fib(n - 2); }
    fib(25);`,
  "300k closure calls": `
    fn make_counter() { let n = 0; return fn() { n = n + 1; return n; }; }
    let next = make_counter();
    let i = 0;
    while i < 300000 { next(); i = i + 1; }`,
  "1M loop iterations, locals": `
    fn run() {
      let sum = 0;
      let i = 0;
      while i < 1000000 { sum = sum + i % 7; i = i + 1; }
      return sum;
    }
    run();`,
};

const RUNS = 7;

function best(run, source) {
  let fastest = Infinity;
  for (let n = 0; n < RUNS; n++) {
    const start = performance.now();
    run(source);
    fastest = Math.min(fastest, performance.now() - start);
  }
  return fastest;
}

stdout.write("program                       interpreter        vm   speedup\n");
for (const [name, text] of Object.entries(PROGRAMS)) {
  const source = new Source(text, name);
  const tree = best(interpret, source);
  const vm = best(execute, source);
  const row = [
    name.padEnd(28),
    `${tree.toFixed(0)} ms`.padStart(12),
    `${vm.toFixed(0)} ms`.padStart(9),
    `${(tree / vm).toFixed(1)}x`.padStart(9),
  ];
  stdout.write(row.join(" ") + "\n");
}
