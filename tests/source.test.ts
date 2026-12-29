import { describe, expect, it } from "vitest";
import { Source } from "../src/source.js";

describe("Source", () => {
  it("maps offsets to 1-based line and column", () => {
    const src = new Source("let a = 1;\nlet b = 2;\n");
    expect(src.position(0)).toEqual({ line: 1, column: 1 });
    expect(src.position(4)).toEqual({ line: 1, column: 5 });
    expect(src.position(10)).toEqual({ line: 1, column: 11 });
    expect(src.position(11)).toEqual({ line: 2, column: 1 });
    expect(src.position(15)).toEqual({ line: 2, column: 5 });
  });

  it("counts a trailing newline as the start of an empty last line", () => {
    const src = new Source("a\nb\n");
    expect(src.lineCount).toBe(3);
    expect(src.position(4)).toEqual({ line: 3, column: 1 });
    expect(src.lineText(3)).toBe("");
  });

  it("clamps offsets outside the text", () => {
    const src = new Source("ab\ncd");
    expect(src.position(-5)).toEqual({ line: 1, column: 1 });
    expect(src.position(99)).toEqual({ line: 2, column: 3 });
  });

  it("handles empty input", () => {
    const src = new Source("");
    expect(src.lineCount).toBe(1);
    expect(src.position(0)).toEqual({ line: 1, column: 1 });
    expect(src.lineText(1)).toBe("");
  });

  it("returns line text without the terminator, including CRLF", () => {
    const src = new Source("first\r\nsecond\nthird");
    expect(src.lineText(1)).toBe("first");
    expect(src.lineText(2)).toBe("second");
    expect(src.lineText(3)).toBe("third");
    expect(() => src.lineText(0)).toThrow(RangeError);
    expect(() => src.lineText(4)).toThrow(RangeError);
  });

  it("agrees with a naive scan on every offset", () => {
    const text = "x\n\nfn f(a) {\n  return a;\n}\n\n";
    const src = new Source(text);
    let line = 1;
    let column = 1;
    for (let i = 0; i <= text.length; i++) {
      expect(src.position(i)).toEqual({ line, column });
      if (text[i] === "\n") {
        line++;
        column = 1;
      } else {
        column++;
      }
    }
  });

  it("describes a span as name:line:column", () => {
    const src = new Source("a\n  b", "main.lumo");
    expect(src.describe({ start: 4, end: 5 })).toBe("main.lumo:2:3");
  });
});
