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

Status: early. The project is built in the order listed in
[ROADMAP.md](ROADMAP.md); this README describes the language as it is meant to
be at v0.1 and says what is not there yet.

## Quick start

Requires Node 20 or newer.

```sh
npm install
npm run check   # typecheck, lint and tests
npm run build   # compiles src/ to dist/
```

## Language tour

### Values

Lumo has numbers (64-bit floats, written `42`, `3.5`), strings in double
quotes with `\n`, `\t`, `\r`, `\"` and `\\` escapes (a string cannot span
lines), the booleans `true` and
`false`, `nil`, and functions. Arrays and maps arrive with the standard
library.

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
outer one.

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
as is comparing values of different types with `<`. `==` never converts types:
`1 == "1"` is `false`.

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
no dangling-else ambiguity.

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
error.

### Syntax errors

Parsing stops at the first error and reports what it expected and what it
found, at the exact token. For `let total = 1` with the semicolon missing on
the first line of `main.lumo`:

```text
main.lumo:2:1: syntax error: expected ';' after variable declaration, found name 'print'
```

The full grammar is in [docs/grammar.md](docs/grammar.md).

### Comments

`//` starts a comment that runs to the end of the line.

## Project layout

```text
src/source.ts    source text and offset -> line/column mapping
src/errors.ts    LumoError: syntax and runtime errors with a source span
src/token.ts     token kinds and keywords
src/lexer.ts     source text -> tokens with line/column positions
src/ast.ts       AST node types
src/parser.ts    Pratt parser: tokens -> AST
docs/grammar.md  the grammar in EBNF
tests/           Vitest suites
```

## License

MIT
