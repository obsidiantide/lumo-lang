# lumo

A small dynamically typed programming language written in TypeScript, with no
runtime dependencies. The goal is to build the whole pipeline by hand (lexer,
Pratt parser, a tree-walking interpreter as the reference, then a bytecode
compiler and a stack VM checked against it) and to keep each stage small
enough to read in one sitting. A browser playground comes at the end.

```text
fn make_counter() {
  let count = 0;
  return fn() {
    count = count + 1;
    return count;
  };
}

let next = make_counter();
next();
next();
print(next());

fn fib(n) {
  if n < 2 { return n; }
  return fib(n - 1) + fib(n - 2);
}
print(fib(20));
```

```text
3
6765
```

Status: the lexer, parser, the tree-walking interpreter and the bytecode
compiler and VM work, so programs like the one above run today on both
engines, with identical output and errors. The standard library and the
playground come next, in the order listed in [ROADMAP.md](ROADMAP.md). Where
this README describes something that is not there yet, it says so.

## Quick start

Requires Node 20.19 or newer.

```sh
npm install
npm run check                          # typecheck, lint and tests
npm run build                          # compiles src/ to dist/
node dist/bin.js tests/programs/fib.lumo
npm run bench                          # times both engines, see Performance
```

The `lumo` command (`dist/bin.js`) runs one file on the bytecode VM.
`--interpret` runs it on the tree-walking interpreter instead, and `--disasm`
prints the compiled bytecode without running anything. It exits with 0 on
success, 1 when the program has a syntax or runtime error, and 2 for usage
problems. Output written before a runtime error is kept.

```text
$ node dist/bin.js --disasm counter.lumo
...
== make_counter (arity 0) ==
0000  Reserve        1
0002  Const          0  0
0004  DefineLocal    0
0006  Closure        1  <fn> [count: local 0]
0008  Return
0009  Nil
0010  Return

== <fn> (arity 0) ==
0000  GetUpvalue     0
0002  Const          0  1
0004  Binary         0  +
0006  SetUpvalue     0
0008  Pop
0009  GetUpvalue     0
0011  Return
0012  Nil
0013  Return
```

Each line is an offset, an instruction, its operand and what the operand
refers to. The closure line says the inner function captures `count` from
slot 0 of `make_counter`.

## Language tour

### Values

Lumo has numbers (64-bit floats, written `42`, `3.5`), strings in double
quotes with `\n`, `\t`, `\r`, `\"` and `\\` escapes (a string cannot span
lines), the booleans `true` and
`false`, `nil`, and functions. Arrays and maps arrive with the standard
library; for now the only builtin is `print`, which writes its arguments
separated by spaces and a newline.

Only `false` and `nil` are falsy. `0` and `""` are true, so `if count { ... }`
does not mean "if count is non-zero".

### Variables and scope

```text
let name = "lumo";
let answer;          // nil until assigned
answer = 42;
```

`let` declares a variable in the current block. Assigning to a name that was
never declared is an error rather than a silent global, which catches typos
early. Blocks (`{ ... }`) open a new scope, and an inner `let` shadows an
outer one; declaring the same name twice in one scope is an error. Scoping is
lexical: a function sees the variables of the place where it was written, not
of its caller. Builtins sit in a scope above the program, so a program may
define its own `print`.

### Operators

From lowest to highest precedence:

| Operators            | Associativity |
|----------------------|---------------|
| `=`                  | right         |
| `\|\|`               | left          |
| `&&`                 | left          |
| `==` `!=`            | left          |
| `<` `<=` `>` `>=`    | left          |
| `+` `-`              | left          |
| `*` `/` `%`          | left          |
| `!` `-` (unary)      | prefix        |
| `f(...)` (call)      | postfix       |

`&&` and `||` short-circuit and return one of their operands, not a boolean.
`+` adds two numbers or joins two strings; mixing the two is a runtime error,
as is comparing values of different types with `<` (strings compare by UTF-16
code units). `==` never converts types: `1 == "1"` is `false`, and functions
are equal only to themselves. `/` and `%` by zero are errors rather than
`Infinity` or `NaN`; `%` takes the sign of the left operand, so `-7 % 3` is
`-1`.

### Control flow

```text
if n < 0 {
  print("negative");
} else if n == 0 {
  print("zero");
} else {
  print("positive");
}

let i = 0;
while i < 3 {
  print(i);
  i = i + 1;
}
```

Conditions need no parentheses, and braces are always required, so there is
no dangling-else ambiguity. Each pass through a `while` body gets a fresh
scope, so a closure created in the loop keeps that iteration's variables.

### Functions and closures

```text
fn add(a, b) { return a + b; }
let twice = fn(f, x) { return f(f(x)); };
print(twice(fn(x) { return x * 2; }, 5));   // 20
```

`fn name(...) { ... }` declares a function in the current scope, so it can call
itself recursively. `fn(...) { ... }` is an expression that makes an anonymous
function. Functions are values: they can be stored, passed and returned, and
they capture the variables they use by reference (the counter above shares
`count` between calls). A function that ends without `return`, or with a bare
`return;`, returns `nil`. Calling with the wrong number of arguments is an
error, and so is nesting more than 200 calls (`stack overflow`), which keeps a
runaway recursion from taking the host down with it.

### Errors

Errors carry the file, line and column of the exact token at fault: the
operator for a type error, the name for an undefined variable, the call for
a wrong argument count.

```text
$ node dist/bin.js tests/programs/error-type.lumo
before
tests/programs/error-type.lumo:3:15: runtime error: operator '+' needs two numbers or two strings, got number and string
```

Parsing stops at the first syntax error and reports what it expected and
what it found. For `let total = 1` with the semicolon missing on the first
line of `main.lumo`:

```text
main.lumo:2:1: syntax error: expected ';' after variable declaration, found name 'print'
```

The full grammar is in [docs/grammar.md](docs/grammar.md).

### Comments

`//` starts a comment that runs to the end of the line.

## How it works

```text
source --tokenize--> tokens --parse--> AST --interpret-----------------> output
                                         \--compile--> bytecode --VM--> output
```

- `Source` keeps the text and a table of line starts. Everything downstream
  stores plain character offsets and asks `Source` for line and column only
  when an error is printed.
- The lexer scans the whole input up front into an array, so the parser can
  look ahead freely (it needs one token of lookahead to tell `fn name` from
  `fn (`).
- The parser is a Pratt parser: one table of binding powers drives all binary
  operators, so adding an operator is one table entry instead of one grammar
  function per precedence level.
- The interpreter walks the AST. Scopes are a chain of maps, closures hold a
  reference to the scope they were created in, and `return` unwinds with a
  thrown signal object.
- The compiler turns each function into a flat array of numbers (opcode,
  then operands) plus a constant table and a span for every instruction that
  can fail. Variables inside functions and blocks become stack slots; a
  variable that a nested function uses becomes an upvalue, which points at
  the slot while its scope is alive and takes the value over when the scope
  ends, so every closure over it keeps sharing one variable.
- The VM runs one loop over that code with an explicit stack of call frames,
  so Lumo recursion does not use the host's stack. The call depth limit is
  the same as the interpreter's, to keep the two engines in step.

## Performance

`npm run bench` on Node 22, best of 7 runs, parsing included:

| Program                    | Interpreter | VM     | Speedup |
|----------------------------|-------------|--------|---------|
| fib(25)                    | 128 ms      | 45 ms  | 2.9x    |
| 300k closure calls         | 177 ms      | 89 ms  | 2.0x    |
| 1M loop iterations, locals | 217 ms      | 153 ms | 1.4x    |

The VM wins most on calls, where the interpreter allocates a scope map per
call and unwinds `return` with an exception. Arithmetic on two numbers takes
a fast path in the VM; everything else goes through the same `binary`
function the interpreter uses, so the two cannot drift apart. The benchmark
runs the compiled build with plain Node rather than under Vitest: Vitest's
module transform turns every imported constant, such as each `Op.*` in the
VM's dispatch loop, into a property lookup, which made the VM look three
times slower than the interpreter.

## Design decisions

- **The interpreter is the reference, not the product.** It is written to be
  obviously correct, not fast. The bytecode VM has to produce the same output
  and the same errors on every program in `tests/programs/` and on 1500
  generated programs, which is how its correctness gets checked.
- **The VM copies the interpreter's semantics, including its timing.**
  Top-level names stay globals looked up by name at run time, so a function
  may call one declared after it. Each block reserves its slots on entry and
  leaves them uninitialized until the `let` runs, which keeps local mutual
  recursion working. Errors the interpreter finds while running, such as a
  redeclaration, compile to a `FAIL` instruction at the same place instead of
  rejecting the whole program up front.
- **Mandatory braces, optional parentheses.** `if x { ... }` cannot dangle an
  `else`, and the parser needs no special case for it.
- **No implicit globals, no implicit conversions.** Assigning an undeclared
  name, `1 + "1"` and `1 / 0` are errors. Silent results like `"11"` or
  `Infinity` are harder to debug in a small language with no type checker.
- **Stop at the first syntax error.** Error recovery would add a lot of
  parser code for little benefit on programs this size. Rejected for now, may
  return with the playground.
- **Errors are values of one class, `LumoError`, with a span.** Bugs in the
  implementation stay ordinary exceptions, so a test can tell the two apart.

## Limitations

- Numbers are doubles only; there is no integer type.
- No arrays, maps or string functions yet (planned with the standard
  library), no `break`/`continue`, no modules.
- The interpreter is slow: every variable access walks the scope chain by
  name.
- One known difference between the engines: a nested function that reads a
  name its enclosing block declares later, called before that declaration,
  fails with "undefined variable" in the VM. The interpreter would find an
  outer variable of the same name, if there is one.

## Project layout

```text
src/source.ts       source text and offset -> line/column mapping
src/errors.ts       LumoError: syntax and runtime errors with a source span
src/token.ts        token kinds and keywords
src/lexer.ts        source text -> tokens with line/column positions
src/ast.ts          AST node types
src/parser.ts       Pratt parser: tokens -> AST
src/value.ts        runtime values: closures, native functions, printing
src/interpreter.ts  tree-walking interpreter, the reference implementation
src/bytecode.ts     opcodes, compiled functions and the disassembler
src/compiler.ts     AST -> bytecode, resolving names to slots, upvalues or globals
src/vm.ts           the stack VM that runs the bytecode
src/cli.ts          the `lumo` command; src/bin.ts is its entry point
docs/grammar.md     the grammar in EBNF
tests/programs/     golden programs: NAME.lumo and its expected NAME.out,
                    checked on both engines
tests/              Vitest suites
bench/run.js        timing of both engines on the compiled build
```

## License

MIT
