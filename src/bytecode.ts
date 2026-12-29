import type { BinaryOp } from "./ast.js";
import type { Span } from "./source.js";

/**
 * The bytecode format shared by the compiler and the VM.
 *
 * Code is a flat array of numbers: an opcode followed by its operands. Every
 * operand is a plain non-negative integer (a constant index, a stack slot, a
 * jump target or a count), so the array needs no decoding beyond knowing how
 * many operands each opcode takes. Jump targets are absolute offsets into the
 * same function's code.
 */
export const Op = {
  /** CONST k: push constants[k]. */
  Const: 0,
  Nil: 1,
  True: 2,
  False: 3,
  Pop: 4,
  /** RESERVE n: push n uninitialized slots for the names a scope declares. */
  Reserve: 5,
  /** END_SCOPE n: close upvalues over the top n slots, then pop them. */
  EndScope: 6,
  /** GET_LOCAL s / SET_LOCAL s: slots are relative to the frame base. SET keeps the value. */
  GetLocal: 7,
  SetLocal: 8,
  /** DEFINE_LOCAL s: pop the value into slot s, ending its uninitialized state. */
  DefineLocal: 9,
  GetUpvalue: 10,
  SetUpvalue: 11,
  /** Globals are looked up by name (constants[k]) at run time, like the interpreter does. */
  GetGlobal: 12,
  SetGlobal: 13,
  DefineGlobal: 14,
  /** CHECK_GLOBAL k: fail unless the global exists, before an assignment evaluates its value. */
  CheckGlobal: 15,
  /** BINARY b: pop two operands, push BINARY_OPS[b] applied to them. */
  Binary: 16,
  Negate: 17,
  Not: 18,
  Jump: 19,
  /** JUMP_IF_FALSE t / JUMP_IF_TRUE t look at the top of the stack without popping it. */
  JumpIfFalse: 20,
  JumpIfTrue: 21,
  /** CALL n: the callee sits below its n arguments. */
  Call: 22,
  /** CLOSURE k: make a closure of the function prototype constants[k]. */
  Closure: 23,
  Return: 24,
  /** FAIL k: raise a runtime error with message constants[k]. */
  Fail: 25,
} as const;

export type Op = (typeof Op)[keyof typeof Op];

const OP_NAMES = Object.fromEntries(Object.entries(Op).map(([name, op]) => [op, name])) as Record<
  Op,
  string
>;

/** Operand count per opcode; everything not listed takes none. */
const OPERANDS: Partial<Record<Op, number>> = {
  [Op.Const]: 1,
  [Op.Reserve]: 1,
  [Op.EndScope]: 1,
  [Op.GetLocal]: 1,
  [Op.SetLocal]: 1,
  [Op.DefineLocal]: 1,
  [Op.GetUpvalue]: 1,
  [Op.SetUpvalue]: 1,
  [Op.GetGlobal]: 1,
  [Op.SetGlobal]: 1,
  [Op.DefineGlobal]: 1,
  [Op.CheckGlobal]: 1,
  [Op.Binary]: 1,
  [Op.Jump]: 1,
  [Op.JumpIfFalse]: 1,
  [Op.JumpIfTrue]: 1,
  [Op.Call]: 1,
  [Op.Closure]: 1,
  [Op.Fail]: 1,
};

export function operandCount(op: Op): number {
  return OPERANDS[op] ?? 0;
}

export const BINARY_OPS: readonly BinaryOp[] = [
  "+",
  "-",
  "*",
  "/",
  "%",
  "==",
  "!=",
  "<",
  "<=",
  ">",
  ">=",
];

/** Where a closure finds a captured variable: a slot of the enclosing frame, or one of its upvalues. */
export interface Capture {
  /** The variable's name, for error messages and the disassembler. */
  readonly name: string;
  readonly isLocal: boolean;
  readonly index: number;
}

export type Constant = number | string | FunctionProto;

/** A compiled function: its code, constants and how to build its closures. */
export class FunctionProto {
  readonly name: string | null;
  readonly arity: number;
  readonly code: number[] = [];
  readonly constants: Constant[] = [];
  /** spans[i] is the source span of the instruction starting at offset i, if it can fail. */
  readonly spans: (Span | undefined)[] = [];
  readonly captures: Capture[] = [];

  constructor(name: string | null, arity: number) {
    this.name = name;
    this.arity = arity;
  }

  /** Appends one instruction and returns its offset. */
  emit(op: Op, operand?: number, span?: Span): number {
    if ((operand === undefined ? 0 : 1) !== operandCount(op)) {
      throw new Error(`${OP_NAMES[op]} takes ${operandCount(op)} operand(s)`);
    }
    const offset = this.code.length;
    this.code.push(op);
    if (operand !== undefined) this.code.push(operand);
    if (span !== undefined) this.spans[offset] = span;
    return offset;
  }

  /** Index of a constant, reusing an existing entry for equal numbers and strings. */
  constant(value: Constant): number {
    if (typeof value !== "object") {
      const existing = this.constants.findIndex((c) => Object.is(c, value));
      if (existing !== -1) return existing;
    }
    return this.constants.push(value) - 1;
  }

  /** Sets the jump target of the instruction at `offset`. */
  patch(offset: number, target: number): void {
    this.code[offset + 1] = target;
  }
}

/**
 * A readable listing of a function and every function nested in it, one
 * instruction per line: offset, opcode, operand and what the operand means.
 */
export function disassemble(proto: FunctionProto): string {
  const lines: string[] = [];
  const pending: FunctionProto[] = [proto];
  for (let fn = pending.shift(); fn !== undefined; fn = pending.shift()) {
    if (lines.length > 0) lines.push("");
    lines.push(`== ${fn.name ?? (fn === proto ? "<script>" : "<fn>")} (arity ${fn.arity}) ==`);
    for (let offset = 0; offset < fn.code.length; ) {
      const op = fn.code[offset] as Op;
      const operand = fn.code[offset + 1];
      let text = `${String(offset).padStart(4, "0")}  ${OP_NAMES[op]}`;
      if (operandCount(op) === 1) {
        text = `${text.padEnd(20)} ${operand}${describeOperand(fn, op, operand!)}`;
      }
      lines.push(text);
      offset += 1 + operandCount(op);
    }
    for (const c of fn.constants) if (c instanceof FunctionProto) pending.push(c);
  }
  return lines.join("\n") + "\n";
}

function describeOperand(fn: FunctionProto, op: Op, operand: number): string {
  switch (op) {
    case Op.Const:
    case Op.GetGlobal:
    case Op.SetGlobal:
    case Op.DefineGlobal:
    case Op.CheckGlobal:
    case Op.Fail: {
      const c = fn.constants[operand]!;
      return `  ${typeof c === "string" ? JSON.stringify(c) : String(c)}`;
    }
    case Op.Closure: {
      const inner = fn.constants[operand] as FunctionProto;
      const captures = inner.captures.map(
        (c) => `${c.name}: ${c.isLocal ? "local" : "upvalue"} ${c.index}`,
      );
      const name = inner.name === null ? "<fn>" : `<fn ${inner.name}>`;
      return captures.length === 0 ? `  ${name}` : `  ${name} [${captures.join(", ")}]`;
    }
    case Op.Binary:
      return `  ${BINARY_OPS[operand]}`;
    default:
      return "";
  }
}
