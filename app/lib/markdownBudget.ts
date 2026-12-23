/**
 * Limits on what an answer's Markdown may turn into. Short text can become a
 * huge page: tables pad every row to the header's width, and each link repeats
 * the address it refers to. Going over a limit throws.
 */

// Far more than a real answer has, and far less than what freezes or crashes the browser tab.
const MAX_NESTING = 100;
const MAX_TABLE_CELLS = 2_000;
const MAX_URL_LENGTH = 2_000;
const MAX_ELEMENTS = 5_000;
const MAX_CHARACTERS = 200_000; // text and attribute values

// Lists, quotes and footnotes inside each other. The parser takes time for each of them on every line.
const MAX_CONTAINER_DEPTH = 50;

const isSpace = (char: string | undefined) => char === " " || char === "\t";
const isLineEnd = (char: string | undefined) => char === undefined || char === "\n" || char === "\r";
const isDigit = (char: string | undefined) => char !== undefined && char >= "0" && char <= "9";

/** The length of what opens a quote, list item or footnote at `start`, or 0. */
function markerLength(text: string, start: number): number {
  const first = text[start];
  if (first === ">") return 1;

  let end = start;
  if (first === "[") {
    if (text[start + 1] !== "^") return 0;
    end += 2;
    while (text[end] !== "]") {
      if (text[end] === "\\" && "[\\]".includes(text[end + 1])) end++;
      else if (text[end] === "[") return 0;
      if (isSpace(text[end]) || isLineEnd(text[end])) return 0;
      end++;
    }
    return text[end + 1] === ":" ? end + 2 - start : 0;
  }

  if (first === "-" || first === "+" || first === "*") {
    end++;
  } else {
    while (isDigit(text[end]) && end - start < 9) end++;
    if (end === start || (text[end] !== "." && text[end] !== ")")) return 0;
    end++;
  }
  return isSpace(text[end]) || isLineEnd(text[end]) ? end - start : 0;
}

/**
 * How deeply lists, quotes and footnotes can at most be nested, found without
 * parsing. To stay open on a later line, a list item needs at least two columns
 * of indentation there and a quote its `>`. A line without them may leave them
 * open but opens nothing inside them, and neither does a blank line. Footnotes
 * differ: the parser keeps all that are directly nested open for one
 * indentation of four columns.
 */
export function containerDepthBound(markdown: string): number {
  let bound = 0;
  let footnotes = 0; // the most that can be open
  let index = markdown.startsWith("\uFEFF") ? 1 : 0; // the parser skips a byte order mark
  while (index < markdown.length) {
    let markers = 0;
    let newFootnotes = 0;
    let columns = 0;
    let spaces = 0; // not counted until something follows them
    while (!isLineEnd(markdown[index])) {
      if (isSpace(markdown[index])) {
        spaces += markdown[index] === "\t" ? 4 : 1;
        index++;
        continue;
      }
      columns += spaces;
      spaces = 0;
      const length = markerLength(markdown, index);
      if (length === 0) break;
      if (markdown[index] === "[") newFootnotes++;
      else markers++;
      index += length;
    }
    const lineFootnotes = newFootnotes + (columns >= 4 ? footnotes : 0);
    footnotes = Math.max(footnotes, lineFootnotes);
    bound = Math.max(bound, markers + lineFootnotes + Math.floor(columns / 2));
    while (!isLineEnd(markdown[index])) index++;
    index++;
  }
  return bound;
}

/** Whether parsing could take many seconds. */
export function isTooDeepToParse(markdown: string): boolean {
  return containerDepthBound(markdown) > MAX_CONTAINER_DEPTH;
}

type MarkdownNode = { type: string; url?: string; children?: MarkdownNode[] };
type HtmlNode = { type: string; value?: string; properties?: Record<string, unknown>; children?: HtmlNode[] };

function check(amount: number, limit: number) {
  if (amount > limit) throw new RangeError("Too large to format");
}

/** Visit all nodes level by level, as recursion would run out of stack. */
function walk<Node extends { children?: Node[] }>(root: Node, visit: (node: Node, depth: number) => void) {
  let level = [root];
  for (let depth = 0; level.length > 0; depth++) {
    level = level.flatMap((node) => {
      visit(node, depth);
      return node.children ?? [];
    });
  }
}

/** Remark plugin for what grows during the conversion to HTML, where it is too late to count. */
export function limitMarkdown() {
  return (root: MarkdownNode) => {
    let cells = 0;
    walk(root, ({ type, url, children: rows }) => {
      if (type === "table" && rows) check((cells += rows.length * (rows[0]?.children?.length ?? 0)), MAX_TABLE_CELLS);
      if (url) check(url.length, MAX_URL_LENGTH);
    });
  };
}

/** Rehype plugin for the elements to be rendered. */
export function limitHtml() {
  return (root: HtmlNode) => {
    let elements = 0;
    let characters = 0;
    walk(root, ({ type, value = "", properties = {} }, depth) => {
      check(depth, MAX_NESTING);
      if (type === "element") check(++elements, MAX_ELEMENTS);
      characters += value.length;
      for (const property of Object.values(properties)) characters += String(property).length;
      check(characters, MAX_CHARACTERS);
    });
  };
}
