/**
 * Source text plus the bookkeeping needed to turn character offsets into
 * human-readable positions. Every later stage (lexer, parser, compiler, VM)
 * reports locations as offsets and asks the Source for line and column.
 */

/** A 1-based line and column. Columns count UTF-16 code units. */
export interface Position {
  readonly line: number;
  readonly column: number;
}

/** A half-open range [start, end) of character offsets into a Source. */
export interface Span {
  readonly start: number;
  readonly end: number;
}

export class Source {
  readonly name: string;
  readonly text: string;
  /** Offset of the first character of each line; lineStarts[0] is always 0. */
  private readonly lineStarts: readonly number[];

  constructor(text: string, name = "<input>") {
    this.text = text;
    this.name = name;
    this.lineStarts = computeLineStarts(text);
  }

  get lineCount(): number {
    return this.lineStarts.length;
  }

  /** Line and column of an offset. Offsets past the end clamp to the end. */
  position(offset: number): Position {
    const clamped = Math.max(0, Math.min(offset, this.text.length));
    // Binary search for the last line start <= clamped.
    let lo = 0;
    let hi = this.lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.lineStarts[mid]! <= clamped) {
        lo = mid;
      } else {
        hi = mid - 1;
      }
    }
    return { line: lo + 1, column: clamped - this.lineStarts[lo]! + 1 };
  }

  /** Text of a 1-based line, without its line terminator. */
  lineText(line: number): string {
    if (line < 1 || line > this.lineStarts.length) {
      throw new RangeError(`line ${line} is out of range 1..${this.lineStarts.length}`);
    }
    const start = this.lineStarts[line - 1]!;
    const next = this.lineStarts[line];
    const end = next === undefined ? this.text.length : next;
    return this.text.slice(start, end).replace(/\r?\n$/, "");
  }

  /** "name:line:column" for the start of a span, the format editors understand. */
  describe(span: Span): string {
    const { line, column } = this.position(span.start);
    return `${this.name}:${line}:${column}`;
  }
}

function computeLineStarts(text: string): number[] {
  const starts = [0];
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10 /* \n */) {
      starts.push(i + 1);
    }
  }
  return starts;
}
