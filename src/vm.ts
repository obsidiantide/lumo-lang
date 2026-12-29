import { BINARY_OPS, Op } from "./bytecode.js";
import type { FunctionProto } from "./bytecode.js";
import { compile } from "./compiler.js";
import { LumoError } from "./errors.js";
import { DEFAULT_MAX_CALL_DEPTH, binary, builtins, checkArity } from "./interpreter.js";
import type { RunOptions } from "./interpreter.js";
import { parse } from "./parser.js";
import type { Source } from "./source.js";
import { NativeFunction, VmClosure, isTruthy, typeName } from "./value.js";
import type { Value } from "./value.js";

/**
 * A stack VM for the bytecode the compiler produces. It must behave exactly
 * like the interpreter: same output, same errors at the same spans. The
 * differential tests hold it to that.
 */

/** Parses, compiles and runs a program. Throws LumoError for syntax and runtime errors. */
export function execute(source: Source, options: RunOptions = {}): void {
  new VM(options).run(compile(parse(source)));
}

/** What a reserved slot holds until its `let` or `fn` has run. Never a Lumo value. */
export const UNINITIALIZED: unique symbol = Symbol("uninitialized");

type Slot = Value | typeof UNINITIALIZED;

/**
 * A captured variable. While the variable's scope is alive the upvalue points
 * at its stack slot, so the function that declared it and every closure over
 * it share one variable. When the scope ends the value moves into the upvalue.
 */
export class Upvalue {
  private stack: Slot[] | null;
  readonly slot: number;
  private value: Slot = UNINITIALIZED;

  constructor(stack: Slot[], slot: number) {
    this.stack = stack;
    this.slot = slot;
  }

  get(): Slot {
    return this.stack === null ? this.value : this.stack[this.slot]!;
  }

  set(value: Value): void {
    if (this.stack === null) this.value = value;
    else this.stack[this.slot] = value;
  }

  close(): void {
    this.value = this.get();
    this.stack = null;
  }
}

interface Frame {
  readonly closure: VmClosure;
  /** Stack index of the frame's slot 0, the first argument. The callee sits just below. */
  readonly base: number;
  ip: number;
}

export class VM {
  private readonly globals = new Map<string, Value>();
  private readonly natives: Map<string, Value>;
  private readonly maxCallDepth: number;
  private readonly stack: Slot[] = [];
  private readonly frames: Frame[] = [];
  /** Upvalues that still point into the stack, in no particular order. */
  private open: Upvalue[] = [];

  constructor(options: RunOptions = {}) {
    this.natives = new Map<string, Value>(builtins(options.write ?? (() => {})));
    this.maxCallDepth = options.maxCallDepth ?? DEFAULT_MAX_CALL_DEPTH;
  }

  run(script: FunctionProto): void {
    const closure = new VmClosure(script, []);
    this.stack.push(closure);
    this.frames.push({ closure, base: 1, ip: 0 });
    try {
      this.loop();
    } finally {
      this.stack.length = 0;
      this.frames.length = 0;
      this.open = [];
    }
  }

  private loop(): void {
    const { stack } = this;
    let frame = this.frames[this.frames.length - 1]!;
    let { proto } = frame.closure;
    let { code } = proto;
    // No helper closures in here: a variable captured by a closure lives in
    // a heap context, which made every instruction several times slower.
    for (;;) {
      const start = frame.ip;
      const op = code[frame.ip++] as Op;
      switch (op) {
        case Op.Const:
          stack.push(proto.constants[code[frame.ip++]!] as number | string);
          break;
        case Op.Nil:
          stack.push(null);
          break;
        case Op.True:
          stack.push(true);
          break;
        case Op.False:
          stack.push(false);
          break;
        case Op.Pop:
          stack.pop();
          break;
        case Op.Reserve:
          for (let n = code[frame.ip++]!; n > 0; n--) stack.push(UNINITIALIZED);
          break;
        case Op.EndScope: {
          const first = stack.length - code[frame.ip++]!;
          this.closeUpvalues(first);
          stack.length = first;
          break;
        }
        case Op.GetLocal:
          // The compiler only reads a slot of the running function after
          // its declaration, so the slot is always initialized here.
          stack.push(stack[frame.base + code[frame.ip++]!]!);
          break;
        case Op.SetLocal:
          stack[frame.base + code[frame.ip++]!] = stack[stack.length - 1]!;
          break;
        case Op.DefineLocal:
          stack[frame.base + code[frame.ip++]!] = stack.pop() as Value;
          break;
        case Op.GetUpvalue: {
          const index = code[frame.ip++]!;
          const value = frame.closure.upvalues[index]!.get();
          if (value === UNINITIALIZED) {
            throw this.error(proto, start, `undefined variable '${proto.captures[index]!.name}'`);
          }
          stack.push(value);
          break;
        }
        case Op.SetUpvalue: {
          const index = code[frame.ip++]!;
          const upvalue = frame.closure.upvalues[index]!;
          if (upvalue.get() === UNINITIALIZED) {
            const { name } = proto.captures[index]!;
            throw this.error(proto, start, `assignment to undeclared variable '${name}'`);
          }
          upvalue.set(stack[stack.length - 1] as Value);
          break;
        }
        case Op.GetGlobal: {
          const key = proto.constants[code[frame.ip++]!] as string;
          const scope = this.scopeOf(key);
          if (scope === null) throw this.error(proto, start, `undefined variable '${key}'`);
          stack.push(scope.get(key)!);
          break;
        }
        case Op.CheckGlobal: {
          const key = proto.constants[code[frame.ip++]!] as string;
          if (this.scopeOf(key) === null) {
            throw this.error(proto, start, `assignment to undeclared variable '${key}'`);
          }
          break;
        }
        case Op.SetGlobal: {
          const key = proto.constants[code[frame.ip++]!] as string;
          const scope = this.scopeOf(key);
          if (scope === null) {
            throw this.error(proto, start, `assignment to undeclared variable '${key}'`);
          }
          scope.set(key, stack[stack.length - 1] as Value);
          break;
        }
        case Op.DefineGlobal: {
          const key = proto.constants[code[frame.ip++]!] as string;
          if (this.globals.has(key)) {
            throw this.error(proto, start, `'${key}' is already declared in this scope`);
          }
          this.globals.set(key, (stack.pop() as Value));
          break;
        }
        case Op.Binary: {
          const index = code[frame.ip++]!;
          const right = stack.pop() as Value;
          const left = stack.pop() as Value;
          if (typeof left === "number" && typeof right === "number") {
            const result = arithmetic(index, left, right);
            if (result !== undefined) {
              stack.push(result);
              break;
            }
          }
          const op = BINARY_OPS[index]!;
          stack.push(binary({ op, opSpan: proto.spans[start]! }, left, right));
          break;
        }
        case Op.Negate: {
          const operand = stack.pop() as Value;
          if (typeof operand !== "number") {
            throw this.error(proto, start, `unary '-' needs a number, got ${typeName(operand)}`);
          }
          stack.push(-operand);
          break;
        }
        case Op.Not:
          stack.push(!isTruthy(stack.pop() as Value));
          break;
        case Op.Jump:
          frame.ip = code[frame.ip]!;
          break;
        case Op.JumpIfFalse:
          if (isTruthy(stack[stack.length - 1] as Value)) frame.ip++;
          else frame.ip = code[frame.ip]!;
          break;
        case Op.JumpIfTrue:
          if (isTruthy(stack[stack.length - 1] as Value)) frame.ip = code[frame.ip]!;
          else frame.ip++;
          break;
        case Op.Call: {
          const argc = code[frame.ip++]!;
          const callee = stack[stack.length - 1 - argc] as Value;
          const span = proto.spans[start]!;
          if (callee instanceof NativeFunction) {
            checkArity(callee.name, callee.arity, argc, span);
            const args = stack.splice(stack.length - argc) as Value[];
            stack[stack.length - 1] = callee.fn(args);
            break;
          }
          if (!(callee instanceof VmClosure)) {
            throw this.error(proto, start, `can only call functions, got ${typeName(callee)}`);
          }
          const closure = callee;
          checkArity(closure.name, closure.arity, argc, span);
          if (this.frames.length - 1 >= this.maxCallDepth) {
            const limit = this.maxCallDepth;
            throw this.error(proto, start, `stack overflow (more than ${limit} nested calls)`);
          }
          frame = { closure, base: stack.length - argc, ip: 0 };
          this.frames.push(frame);
          ({ proto } = closure);
          ({ code } = proto);
          break;
        }
        case Op.Closure: {
          const inner = proto.constants[code[frame.ip++]!] as FunctionProto;
          const upvalues = inner.captures.map((c) =>
            c.isLocal ? this.capture(frame.base + c.index) : frame.closure.upvalues[c.index]!,
          );
          stack.push(new VmClosure(inner, upvalues));
          break;
        }
        case Op.Return: {
          const result = stack.pop() as Value;
          this.closeUpvalues(frame.base);
          stack.length = frame.base - 1;
          this.frames.pop();
          if (this.frames.length === 0) return;
          stack.push(result);
          frame = this.frames[this.frames.length - 1]!;
          ({ proto } = frame.closure);
          ({ code } = proto);
          break;
        }
        case Op.Fail:
          throw this.error(proto, start, proto.constants[code[frame.ip]!] as string);
          break;
        default:
          throw new Error(`unknown opcode ${String(op)} at ${start}`);
      }
    }
  }

  private error(proto: FunctionProto, offset: number, message: string): LumoError {
    return new LumoError("runtime", message, proto.spans[offset]!);
  }

  /** Programs' own globals shadow the builtins, as in the interpreter. */
  private scopeOf(name: string): Map<string, Value> | null {
    if (this.globals.has(name)) return this.globals;
    if (this.natives.has(name)) return this.natives;
    return null;
  }

  private capture(slot: number): Upvalue {
    const existing = this.open.find((u) => u.slot === slot);
    if (existing !== undefined) return existing;
    const created = new Upvalue(this.stack, slot);
    this.open.push(created);
    return created;
  }

  /** Moves every variable at or above `first` off the stack into its upvalue. */
  private closeUpvalues(first: number): void {
    if (this.open.length === 0) return;
    this.open = this.open.filter((u) => {
      if (u.slot < first) return true;
      u.close();
      return false;
    });
  }
}

/**
 * The binary operators on two numbers, without the allocation and checks of
 * the shared `binary`. Returns undefined where that one must decide: `/` and
 * `%` by zero.
 */
function arithmetic(index: number, a: number, b: number): number | boolean | undefined {
  switch (BINARY_OPS[index]) {
    case "+":
      return a + b;
    case "-":
      return a - b;
    case "*":
      return a * b;
    case "/":
      return b === 0 ? undefined : a / b;
    case "%":
      return b === 0 ? undefined : a % b;
    case "==":
      return a === b;
    case "!=":
      return a !== b;
    case "<":
      return a < b;
    case "<=":
      return a <= b;
    case ">":
      return a > b;
    case ">=":
      return a >= b;
    default:
      return undefined;
  }
}
