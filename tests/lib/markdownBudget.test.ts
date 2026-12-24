import { describe, expect, it } from "vitest";
import { containerDepthBound, isTooDeepToParse } from "../../app/lib/markdownBudget";

describe("containerDepthBound", () => {
  it.each([
    ["plain text", "Hello - there > you", 0],
    ["quotes", ">>> a", 3],
    ["quotes with spaces", "> > > a", 4],
    ["bullets", "- + * a", 4],
    ["ordered items", "1. 123456789) a", 3],
    ["footnote definitions", "[^1]: [^a\\]b]: a", 3],
    ["a mix", "[^1]:> - 1.", 5],
    ["an empty item at the end of the text", "-", 1],
    ["ten digits", "1234567890. a", 0],
    ["a dash inside a word", "-a", 0],
    ["a reference, which opens nothing", "[^1] - a", 0],
    ["a label with a space", "[^a b]: - a", 0],
    ["spaces before text", "        a", 4],
    ["tabs, as four columns each", "\t\ta", 4],
    ["tabs between markers", "-\t-\ta", 6],
    ["spaces in the middle of a line", `a${" ".repeat(500)}b`, 0],
    // One indentation keeps every footnote of a chain open, however many there are.
    ["footnotes continued by one tab", "[^1]:[^1]:[^1]:\n\t[^1]:[^1]:\na\n\n\t[^1]:", 8],
    ["separate footnotes", "[^1]: a\n".repeat(200), 1],
    ["blank lines", `a\n${" ".repeat(500)}\n${"\t".repeat(500)}`, 0],
    ["spaces after the last marker", `>${" ".repeat(500)}\na`, 1],
  ])("counts %s", (_, markdown, bound) => {
    expect(containerDepthBound(markdown)).toBe(bound);
  });

  it.each(["\n", "\r\n", "\r"])("finds the deepest line after %j", (lineEnd) => {
    expect(containerDepthBound(["a", ">>>> a", "> a"].join(lineEnd))).toBe(4);
    expect(containerDepthBound(["-", "-", "-"].join(lineEnd))).toBe(1);
  });

  it("allows 50 levels and no more", () => {
    expect(isTooDeepToParse(">".repeat(50) + "a")).toBe(false);
    expect(isTooDeepToParse(">".repeat(51) + "a")).toBe(true);
  });

  it("skips a leading byte order mark, and only that", () => {
    expect(containerDepthBound("\uFEFF>>> a")).toBe(3);
    expect(containerDepthBound("\uFEFF\uFEFF>>> a")).toBe(0);
  });
});
