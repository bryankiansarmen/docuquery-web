import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type TouchEvent,
  type WheelEvent,
} from "react";
import type { ChatStatus, Message } from "../hooks/useChat";
import { ArrowDownIcon, ChatIcon } from "./icons";
import { MessageBubble, newParsingRecord } from "./MessageBubble";

const FOLLOW_DISTANCE_PX = 80;
// New text arrives more often than this, and would undo each small step of a scroll.
const SCROLL_GESTURE_MS = 150;
// Rest between two updates of a growing answer, which is parsed from the start each time.
const GROWTH_INTERVAL_MS = 100;

const isAnswering = (status: ChatStatus) => status === "waiting" || status === "streaming";

/** The question asked last. Ids are never reused, so it also tells conversations apart. */
const lastQuestionId = (messages: Message[]) => messages.filter((m) => m.role === "user").at(-1)?.id;

/** What to tell screen readers about the answer to the last question. */
function useAnnouncement(messages: Message[], status: ChatStatus): string {
  const [announcement, setAnnouncement] = useState("");
  const answeringRef = useRef<string | undefined>(undefined); // the question being answered
  const questionId = lastQuestionId(messages);
  const answering = isAnswering(status);

  useEffect(() => {
    if (answering) {
      answeringRef.current = questionId;
      setAnnouncement("Answer in progress");
      return;
    }
    // Otherwise the user opened another conversation, which is not news.
    const hasEnded = questionId !== undefined && answeringRef.current === questionId;
    answeringRef.current = undefined;
    const answer = messages.at(-1);
    if (!hasEnded) setAnnouncement("");
    else if (answer?.state === "failed") setAnnouncement(answer.error ?? "");
    else setAnnouncement(answer?.state === "stopped" ? "Answer stopped" : "Answer ready");
  }, [answering, questionId]);

  return announcement;
}

/** The messages to show: at most ten updates a second while an answer grows. */
function usePacedMessages(messages: Message[], status: ChatStatus): Message[] {
  const [paced, setPaced] = useState<Message[]>([]);
  const latestRef = useRef(messages);
  const isStreaming = status === "streaming";

  useEffect(() => {
    latestRef.current = messages;
  });

  // Starts again after each update, so that a slow one is still followed by a rest.
  useEffect(() => {
    if (!isStreaming) return;
    const timer = window.setInterval(() => setPaced(latestRef.current), GROWTH_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [isStreaming, paced]);

  const isSameAnswer = paced.at(-1)?.id === messages.at(-1)?.id;
  return isStreaming && isSameAnswer ? paced : messages;
}

/** Keep the end of the thread in view, unless the user has scrolled up to read. */
function useFollowEnd(messages: Message[], status: ChatStatus) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const followingRef = useRef(true);
  const pausedAtRef = useRef(-Infinity); // when the user last did something that may leave the end
  const touchYRef = useRef(0);
  const [isFollowing, setIsFollowing] = useState(true);
  const firstId = messages[0]?.id;
  const questionId = lastQuestionId(messages);

  function scrollToEnd() {
    const scroller = scrollerRef.current!;
    scroller.scrollTop = scroller.scrollHeight;
    followingRef.current = true;
    setIsFollowing(true);
  }

  function measure() {
    const { scrollHeight, scrollTop, clientHeight } = scrollerRef.current!;
    followingRef.current = scrollHeight - scrollTop - clientHeight <= FOLLOW_DISTANCE_PX;
    setIsFollowing(followingRef.current);
  }

  // Another conversation, or the user's own new message.
  useLayoutEffect(scrollToEnd, [firstId, questionId]);

  const isPaused = () => performance.now() - pausedAtRef.current < SCROLL_GESTURE_MS;

  useLayoutEffect(() => {
    if (followingRef.current && !isPaused()) scrollToEnd();
  }, [messages, status]);

  // The composer or the window changed height, or the content did without new text.
  useEffect(() => {
    const observer = new ResizeObserver(() => {
      // A crash of the page removes the thread before this is disconnected.
      if (!scrollerRef.current) return;
      if (followingRef.current && !isPaused()) scrollToEnd();
      else measure();
    });
    observer.observe(scrollerRef.current!);
    observer.observe(contentRef.current!);
    return () => observer.disconnect();
  }, []);

  function pause() {
    pausedAtRef.current = performance.now();
  }

  const handlers = {
    onScroll: measure,
    onClick: pause, // passages open below what was clicked
    onWheel: (event: WheelEvent) => {
      if (event.deltaY < 0) pause();
    },
    onKeyDown: (event: KeyboardEvent) => {
      const { key, shiftKey } = event;
      if (["ArrowUp", "PageUp", "Home"].includes(key) || (key === " " && shiftKey)) pause();
    },
    onTouchStart: (event: TouchEvent) => {
      touchYRef.current = event.touches[0].clientY;
    },
    onTouchMove: (event: TouchEvent) => {
      const { clientY } = event.touches[0];
      if (clientY > touchYRef.current) pause(); // the finger pulls earlier text down
      touchYRef.current = clientY;
    },
  };

  return { scrollerRef, contentRef, isFollowing, handlers, scrollToEnd };
}

function EmptyThread({ documentName }: { documentName?: string }) {
  return (
    <div className="text-center text-gray-500 dark:text-gray-400 mt-24">
      <div className="mx-auto w-14 h-14 rounded-2xl bg-blue-50 dark:bg-blue-950/50 flex items-center justify-center mb-4">
        <ChatIcon className="size-7 text-blue-500 dark:text-blue-400" />
      </div>
      <p className="text-lg font-medium text-gray-600 dark:text-gray-300 wrap-anywhere">
        {documentName ? `Ask about ${documentName}` : "Ask a question about your documents"}
      </p>
      <p className="text-sm mt-1.5">
        {documentName
          ? "Ask anything about this document. Answers come from its text."
          : "Upload a PDF and select it to begin a conversation."}
      </p>
    </div>
  );
}

function BusyIndicator({ label }: { label: string }) {
  return (
    <div className="self-start rounded-2xl rounded-bl-sm bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 px-4 py-3 shadow-sm">
      <div className="flex items-center gap-2">
        <div className="flex gap-1.5">
          {[0, 1, 2].map((i) => (
            <span
              key={i}
              className="size-2 rounded-full bg-blue-400 animate-bounce"
              style={{ animationDelay: `${i * 0.15}s` }}
            />
          ))}
        </div>
        <span className="text-xs text-gray-500 dark:text-gray-400">{label}</span>
      </div>
    </div>
  );
}

type ChatThreadProps = {
  messages: Message[];
  status: ChatStatus;
  /** What to call the open document. Without one, no document is open. */
  documentName?: string;
  onRetry: () => void;
};

export function ChatThread({ messages, status, documentName, onRetry }: ChatThreadProps) {
  const announcement = useAnnouncement(messages, status);
  const shown = usePacedMessages(messages, status);
  const { scrollerRef, contentRef, isFollowing, handlers, scrollToEnd } = useFollowEnd(shown, status);
  const lastMessage = shown.at(-1);
  // Ids are never reused, so another conversation starts afresh.
  const parsingRecord = useMemo(newParsingRecord, [shown[0]?.id]);

  // Retry and "Jump to latest" disappear when pressed, which would lose the keyboard's place.
  const takeFocus = useCallback(() => scrollerRef.current?.focus({ preventScroll: true }), []);
  const retry = useCallback(() => {
    onRetry();
    takeFocus();
  }, [onRetry, takeFocus]);

  function jumpToEnd() {
    scrollToEnd();
    takeFocus();
  }

  const isThinking = status === "waiting" || (status === "streaming" && !lastMessage?.content);

  return (
    <div className="relative flex-1 min-h-0">
      <div
        ref={scrollerRef}
        {...handlers}
        role="region"
        aria-label="Conversation"
        tabIndex={0}
        className="h-full overflow-y-auto px-4 py-4 sm:px-6 sm:py-6 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500"
      >
        <div ref={contentRef} className="max-w-3xl mx-auto flex flex-col gap-4">
          {shown.length === 0 && status !== "loading" && <EmptyThread documentName={documentName} />}
          {shown.map((message) => {
            const isLast = message === lastMessage;
            return (
              <MessageBubble
                key={message.id}
                message={message}
                isStreaming={isLast && status === "streaming"}
                parsingRecord={parsingRecord}
                onRetry={isLast ? retry : undefined}
              />
            );
          })}
          {status === "loading" && <BusyIndicator label="Loading conversation…" />}
          {isThinking && <BusyIndicator label="Thinking…" />}
        </div>
      </div>
      {!isFollowing && (
        <button
          type="button"
          onClick={jumpToEnd}
          className="absolute bottom-3 left-1/2 -translate-x-1/2 inline-flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 max-md:min-h-10 rounded-full border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 shadow-md hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors"
        >
          <ArrowDownIcon className="size-3.5" />
          Jump to latest
        </button>
      )}
      {/* The thread itself is not live: screen readers would read every piece of an answer. */}
      <div role="status" className="sr-only">
        {announcement}
      </div>
    </div>
  );
}
