import { Component, memo, useEffect, useRef, useState, type ReactNode } from "react";
import Markdown, { type Components, type ExtraProps } from "react-markdown";
import remarkGfm from "remark-gfm";
import type { Message } from "../hooks/useChat";
import type { Source } from "../lib/api";
import { CopyIcon } from "./icons";

const COPY_FEEDBACK_MS = 2000;
// Hostile Markdown of this length takes over a second to parse, growing with its square.
const MAX_FORMATTED_LENGTH = 10_000;
// Far more than a real answer has, and far less than what crashes the browser tab.
const MAX_NESTING = 100;

// Answers are written from untrusted documents. A URL that is not allowed
// becomes empty, and its link plain text.
const allowedUrl = (url: string) => (/^(https?|mailto):/i.test(url) ? url : "");


type HtmlNode = NonNullable<ExtraProps["node"]>;
type HtmlChild = HtmlNode["children"][number];

/** Whether a link has something to click on. Images count by their alt text. */
function hasText(node: HtmlNode | HtmlChild): boolean {
  if (node.type === "text") return node.value.trim() !== "";
  if (node.type !== "element") return false;
  return node.tagName === "img" ? String(node.properties.alt ?? "").trim() !== "" : node.children.some(hasText);
}

/** Refuse what is nested too deeply to be laid out. Goes level by level, as recursion would run out of stack. */
function limitNesting() {
  return (root: { children: HtmlChild[] }) => {
    let level = root.children;
    for (let depth = 1; level.length > 0; depth++) {
      if (depth > MAX_NESTING) throw new RangeError("Nested too deeply to format");
      level = level.flatMap((node) => (node.type === "element" ? node.children : []));
    }
  };
}

const remarkPlugins = [remarkGfm];
const rehypePlugins = [limitNesting];

// Scrollable parts take focus so that the keyboard can scroll them.
const components: Components = {
  a: ({ node, href, children }) => {
    // The way back from a footnote is an in-page link, which is not allowed.
    if (node?.properties.dataFootnoteBackref !== undefined) return null;
    if (!href) return <>{children}</>;
    return (
      <a href={href} target="_blank" rel="noopener noreferrer">
        {node && hasText(node) ? children : href}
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

type FormattedAnswerProps = { content: string };
type FormattedAnswerState = { content: string; hasFailed: boolean };

/**
 * An answer's Markdown, or its plain text if that cannot be formatted, which
 * deep nesting causes. Tries again when the text changes.
 */
class FormattedAnswer extends Component<FormattedAnswerProps, FormattedAnswerState> {
  state: FormattedAnswerState = { content: this.props.content, hasFailed: false };

  static getDerivedStateFromError() {
    return { hasFailed: true };
  }

  static getDerivedStateFromProps({ content }: FormattedAnswerProps, state: FormattedAnswerState) {
    return content === state.content ? null : { content, hasFailed: false };
  }

  render(): ReactNode {
    const { content } = this.props;
    if (this.state.hasFailed || content.length > MAX_FORMATTED_LENGTH) {
      return <div className="whitespace-pre-wrap wrap-anywhere">{content}</div>;
    }
    return (
      <div className="answer">
        <Markdown
          remarkPlugins={remarkPlugins}
          rehypePlugins={rehypePlugins}
          components={components}
          urlTransform={allowedUrl}
        >
          {content}
        </Markdown>
      </div>
    );
  }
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
        className="-ml-1.5 inline-flex items-center gap-1.5 px-1.5 py-1 rounded-md font-medium hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors"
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
      <summary className="w-fit cursor-pointer py-1 font-medium">Passages used ({sources.length})</summary>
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
  onRetry?: () => void;
};

/** Memoised: every piece of a streamed answer renders the whole thread. */
export const MessageBubble = memo(function MessageBubble({ message, isStreaming = false, onRetry }: MessageBubbleProps) {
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
      {content && <FormattedAnswer content={content} />}
      {sources && sources.length > 0 && <Passages sources={sources} />}
      {state && (
        <div className={`flex items-center gap-3 text-xs ${content ? "mt-2" : ""}`}>
          <span className={state === "failed" ? "text-red-700 dark:text-red-300" : "opacity-70"}>
            {state === "failed" ? error : "Stopped"}
          </span>
          {onRetry && (
            <button type="button" onClick={onRetry} className="font-medium underline">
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
