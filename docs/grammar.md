# Grammar

The grammar of Lumo in EBNF. It is kept in step with `src/parser.ts`: any
change to the parser updates this file in the same commit.

Notation: `{ x }` is zero or more, `[ x ]` is optional, `|` separates
alternatives, terminals are quoted.

## Programs and statements

```ebnf
program     = { statement } EOF ;

statement   = letStmt
            | fnDecl
            | ifStmt
            | whileStmt
            | returnStmt
            | block
            | exprStmt ;

letStmt     = "let" IDENT [ "=" expression ] ";" ;
fnDecl      = "fn" IDENT params block ;
ifStmt      = "if" expression block [ "else" ( ifStmt | block ) ] ;
whileStmt   = "while" expression block ;
returnStmt  = "return" [ expression ] ";" ;      (* only inside a function body *)
block       = "{" { statement } "}" ;
exprStmt    = expression ";" ;

params      = "(" [ IDENT { "," IDENT } [ "," ] ] ")" ;   (* names must be distinct *)
```

A statement that starts with `fn` followed by a name is a declaration;
`fn` followed by `(` starts an expression statement, so
`fn() { ... }();` is a call of an anonymous function.

## Expressions

The parser is a Pratt parser, so the grammar below is the layered form of
the precedence table, from loosest to tightest.

```ebnf
expression  = assignment ;
assignment  = IDENT "=" assignment | logicOr ;   (* right-associative *)
logicOr     = logicAnd { "||" logicAnd } ;
logicAnd    = equality { "&&" equality } ;
equality    = comparison { ( "==" | "!=" ) comparison } ;
comparison  = term { ( "<" | "<=" | ">" | ">=" ) term } ;
term        = factor { ( "+" | "-" ) factor } ;
factor      = unary { ( "*" | "/" | "%" ) unary } ;
unary       = ( "-" | "!" ) unary | call ;
call        = primary { "(" [ expression { "," expression } [ "," ] ] ")" } ;
primary     = NUMBER | STRING | "true" | "false" | "nil" | IDENT
            | "(" expression ")"
            | "fn" params block ;
```

The target of `=` must be a plain name; `f() = 1` and `a + b = c` are syntax
errors.

## Tokens

```ebnf
IDENT       = letter { letter | digit } ;            (* not a keyword *)
NUMBER      = digit { digit } [ "." digit { digit } ] ;
STRING      = '"' { char | escape } '"' ;            (* no raw newlines *)
escape      = "\" ( "n" | "t" | "r" | '"' | "\" ) ;
letter      = "a".."z" | "A".."Z" | "_" ;
digit       = "0".."9" ;
comment     = "//" { any character except newline } ;
```

Keywords: `let fn if else while return true false nil`.

A number directly followed by a letter, digit, `_` or `.` (`12abc`, `1.`) is
rejected as one malformed literal.
