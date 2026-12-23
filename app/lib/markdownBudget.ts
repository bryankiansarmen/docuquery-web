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

// As many lists and quotes opened on one line. A dashed rule ("- - -") looks the same, but is never this long.
const DEEP_LINE = new RegExp(String.raw`^[ \t]*(?:(?:>[ \t]*|(?:[-+*]|\d{1,9}[.)])[ \t]+)){${MAX_NESTING}}`, "m");

/** Whether the parser could take many seconds, only for the result to be refused. */
export function isTooDeepToParse(markdown: string): boolean {
  return DEEP_LINE.test(markdown);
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
