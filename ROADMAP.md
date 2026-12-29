# Roadmap

Built in this order. Each step lands with its tests.

- [x] TypeScript skeleton: strict tsconfig, ESLint, Vitest, CI, README with a language tour
- [x] Lexer with line/column positions
- [x] Pratt parser for expressions, then statements (let, if/else, while, fn, return, closures)
- [ ] Tree-walking interpreter as the reference implementation
- [ ] Bytecode compiler and stack VM, with differential tests against the interpreter over `tests/programs/*.lumo`
- [ ] Error messages with source excerpts
- [ ] Standard library: print, len, arrays, maps, strings
- [ ] Browser playground (Vite): editor, run button, bytecode disassembly view, deployed to GitHub Pages
