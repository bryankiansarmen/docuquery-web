import { Component, memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from "react";
import Markdown, { type Components, type ExtraProps } from "react-markdown";
import remarkGfm from "remark-gfm";
import type { Message } from "../hooks/useChat";
import type { Source } from "../lib/api";
import { isTooDeepToParse, limitHtml, limitMarkdown } from "../lib/markdownBudget";
import { CopyIcon } from "./icons";

const COPY_FEEDBACK_MS = 2000;
// Hostile Markdown of this length takes over a second to parse, growing with its square.
const MAX_FORMATTED_LENGTH = 10_000;
const MAX_PARSE_MS = 500;
const MAX_LINK_NAME_LENGTH = 60;

// Answers are written from untrusted documents. A URL that is not allowed
// becomes empty, and its link plain text.
const allowedUrl = (url: string) => (/^(https?|mailto):/i.test(url) ? url : "");

/** A short name for a link that has no text: its host, or a mail address. */
function linkName(href: string): string {
  const url = URL.canParse(href) ? new URL(href) : undefined;
  return (url?.hostname || url?.pathname || href).slice(0, MAX_LINK_NAME_LENGTH);
}

type HtmlNode = NonNullable<ExtraProps["node"]>;

/** Whether a link has something to click on. Images count by their alt text. */
function hasText(node: HtmlNode | HtmlNode["children"][number]): boolean {
  if (node.type === "text") return node.value.trim() !== "";
  if (node.type !== "element") return false;
  return node.tagName === "img" ? String(node.properties.alt ?? "").trim() !== "" : node.children.some(hasText);
}

const remarkPlugins = [remarkGfm, limitMarkdown];
const rehypePlugins = [limitHtml];

// Scrollable parts take focus so that the keyboard can scroll them.
const components: Components = {
  a: ({ node, href, children }) => {
    // The way back from a footnote is an in-page link, which is not allowed.
    if (node?.properties.dataFootnoteBackref !== undefined) return null;
    if (!href) return <>{children}</>;
    return (
      <a href={href} target="_blank" rel="noopener noreferrer">
        {node && hasText(node) ? children : linkName(href)}
      </a>
    );
  },
  // Loading an image would tell its server that the answer was read.
  img: ({ alt }) => <>{alt}</>,
  table: ({ children }) => (
    <div className="overflow-x-auto" role="group" aria-label="Table" tabIndex={0}>
      <table>{children}</table>
    </div>
  ),
  pre: ({ children }) => (
    <pre className="overflow-x-auto" role="group" aria-label="Code" tabIndex={0}>
      {children}
    </pre>
  ),
  // Footnotes and their heading have ids, which would repeat in the next answer.
  li: ({ node, id, ...props }) => <li {...props} />,
  h2: ({ node, id, ...props }) => <h3 {...props} />,
  // The page has its own h1, so every heading moves down a level.
  h1: "h2",
  h3: "h4",
  h4: "h5",
  h5: "h6",
};

/** What parsing the answers of one conversation has shown. Changed while rendering, and shared by its bubbles. */
export type ParsingRecord = {
  /** Answers that cannot be formatted or would become too large. */
  refused: Set<string>;
  /** One took too long, so the next may as well. */
  isTooSlow: boolean;
};

export const newParsingRecord = (): ParsingRecord => ({ refused: new Set(), isTooSlow: false });

/** An answer's Markdown as elements, or null if it should be shown as plain text. */
function format(content: string, record: ParsingRecord): ReactElement | null {
  if (record.isTooSlow || record.refused.has(content)) return null;
  if (content.length > MAX_FORMATTED_LENGTH || isTooDeepToParse(content)) return null;

  const start = performance.now();
  let formatted: ReactElement | null = null;
  try {
    // Called and not rendered: when a component throws, React renders it again, which would parse again.
    formatted = Markdown({ children: content, remarkPlugins, rehypePlugins, components, urlTransform: allowedUrl });
  } catch {
    record.refused.add(content);
  }
  if (performance.now() - start <= MAX_PARSE_MS) return formatted;
  record.isTooSlow = true;
  return null;
}

type AnswerBoundaryProps = { content: string; fallback: ReactNode; children: ReactNode };
type AnswerBoundaryState = { content: string; hasFailed: boolean };

/**
 * Shows `fallback` when React cannot update the formatted elements, which page
 * translators cause by replacing text nodes. Tries again when the text changes.
 */
class AnswerBoundary extends Component<AnswerBoundaryProps, AnswerBoundaryState> {
  state: AnswerBoundaryState = { content: this.props.content, hasFailed: false };

  static getDerivedStateFromError() {
    return { hasFailed: true };
  }

  static getDerivedStateFromProps({ content }: AnswerBoundaryProps, state: AnswerBoundaryState) {
    return content === state.content ? null : { content, hasFailed: false };
  }

  render() {
    return this.state.hasFailed ? this.props.fallback : this.props.children;
  }
}

type FormattedAnswerProps = { content: string; record: ParsingRecord; isStreaming: boolean };

function FormattedAnswer({ content, record, isStreaming }: FormattedAnswerProps) {
  // An answer that is formatted stays so when a later one turns out to be too slow.
  const formatted = useMemo(() => format(content, record), [content, record]);
  const answerRef = useRef<HTMLDivElement>(null);
  const [redraws, setRedraws] = useState(0);

  // Page translators put text in <font> elements. What React adds to the text that was there
  // is not shown, and nothing reports it, so a finished answer is drawn afresh. Only then:
  // it takes away the reader's focus, selection and place in a wide table.
  useLayoutEffect(() => {
    if (!isStreaming && answerRef.current?.querySelector("font")) setRedraws((count) => count + 1);
  }, [isStreaming]);

  // The key makes it a new element, as the nodes in the formatted one may not be those that React knows.
  const plain = (
    <div key="plain" className="whitespace-pre-wrap wrap-anywhere">
      {content}
    </div>
  );
  if (!formatted) return plain;
  return (
    <AnswerBoundary key={redraws} content={content} fallback={plain}>
      <div ref={answerRef} className="answer">{formatted}</div>
    </AnswerBoundary>
  );
}

function CopyButton({ text }: { text: string }) {
  const [feedback, setFeedback] = useState("");
  const timerRef = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(timerRef.current), []);

  async function copy() {
    let result = "Copied";
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      result = "Could not copy";
    }
    setFeedback(result);
    window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setFeedback(""), COPY_FEEDBACK_MS);
  }

  return (
    <div className="mt-2 flex items-center gap-2 text-xs text-gray-500 dark:text-gray-400">
      <button
        type="button"
        onClick={copy}
        className="-ml-1.5 inline-flex items-center gap-1.5 px-1.5 py-1 max-md:min-h-10 max-md:min-w-10 rounded-md font-medium hover:bg-gray-100 hover:text-gray-700 dark:hover:bg-gray-700 dark:hover:text-gray-200 transition-colors"
      >
        <CopyIcon className="size-3.5" />
        Copy
      </button>
      <span aria-live="polite">{feedback}</span>
    </div>
  );
}

/** What the model was given to answer from, which does not prove what it used. */
function Passages({ sources }: { sources: Source[] }) {
  return (
    <details className="mt-2 text-xs text-gray-500 dark:text-gray-400">
      <summary className="w-fit cursor-pointer py-1 max-md:py-3 font-medium">Passages used ({sources.length})</summary>
      <ul className="mt-1 space-y-2">
        {sources.map((source, index) => (
          <li key={index} className="border-l-2 border-gray-200 dark:border-gray-600 pl-3">
            <div className="font-medium text-gray-700 dark:text-gray-200">
              {source.page === null ? "Excerpt" : `Page ${source.page}`}
            </div>
            <p className="wrap-anywhere">{source.excerpt}</p>
          </li>
        ))}
      </ul>
    </details>
  );
}

type MessageBubbleProps = {
  message: Message;
  /** The answer is still being written. */
  isStreaming?: boolean;
  /** Shared by the answers of a conversation, so that only one of them can block the page for long. */
  parsingRecord?: ParsingRecord;
  onRetry?: () => void;
};

/** Memoised: every piece of a streamed answer renders the whole thread. */
export const MessageBubble = memo(function MessageBubble({
  message,
  isStreaming = false,
  parsingRecord,
  onRetry,
}: MessageBubbleProps) {
  const [ownRecord] = useState(newParsingRecord);
  const { role, content, sources, state, error } = message;

  if (role === "user") {
    return (
      <div className="max-w-[85%] self-end rounded-2xl rounded-br-sm px-4 py-2.5 text-sm leading-relaxed whitespace-pre-wrap wrap-anywhere bg-blue-600 text-white">
        {content}
      </div>
    );
  }

  if (!content && !state) return null;
  const isFinished = !state && !isStreaming;

  return (
    <div
      className={`max-w-[85%] self-start rounded-2xl rounded-bl-sm px-4 py-2.5 text-sm leading-relaxed ${
        state === "failed" && !content
          ? "bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300"
          : "bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 text-gray-900 dark:text-gray-100 shadow-sm"
      }`}
    >
      {content && <FormattedAnswer isStreaming={isStreaming} content={content} record={parsingRecord ?? ownRecord} />}
      {sources && sources.length > 0 && <Passages sources={sources} />}
      {state && (
        <div className={`flex items-center gap-3 text-xs ${content ? "mt-2" : ""}`}>
          <span className={state === "failed" ? "text-red-700 dark:text-red-300" : "text-gray-500 dark:text-gray-400"}>
            {state === "failed" ? error : "Stopped"}
          </span>
          {onRetry && (
            <button type="button" onClick={onRetry} className="font-medium underline max-md:min-h-10 max-md:min-w-10">
              Retry
            </button>
          )}
        </div>
      )}
      {/* Browsers provide no clipboard over plain HTTP. */}
      {isFinished && navigator.clipboard && <CopyButton text={content} />}
    </div>
  );
});
