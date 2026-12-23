import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ChatStatus, Message } from "../hooks/useChat";
import { ArrowDownIcon, ChatIcon } from "./icons";
import { MessageBubble } from "./MessageBubble";

const FOLLOW_DISTANCE_PX = 80;
// New text arrives more often than this, and would undo each small step of a scroll.
const SCROLL_GESTURE_MS = 150;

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

/** Keep the end of the thread in view, unless the user has scrolled up to read. */
function useFollowEnd(messages: Message[], status: ChatStatus) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const followingRef = useRef(true);
  const gestureAtRef = useRef(-Infinity); // when the user last scrolled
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

  useLayoutEffect(() => {
    const isScrolling = performance.now() - gestureAtRef.current < SCROLL_GESTURE_MS;
    if (followingRef.current && !isScrolling) scrollToEnd();
  }, [messages, status]);

  useEffect(() => {
    const observer = new ResizeObserver((entries) => {
      // The composer or the window changed height, not the text.
      if (followingRef.current && entries.some((entry) => entry.target === scrollerRef.current)) scrollToEnd();
      else measure();
    });
    observer.observe(scrollerRef.current!);
    observer.observe(contentRef.current!);
    return () => observer.disconnect();
  }, []);

  function noteGesture() {
    gestureAtRef.current = performance.now();
  }

  return { scrollerRef, contentRef, isFollowing, measure, noteGesture, scrollToEnd };
}

function EmptyThread({ documentName }: { documentName?: string }) {
  return (
    <div className="text-center text-gray-400 dark:text-gray-600 mt-24">
      <div className="mx-auto w-14 h-14 rounded-2xl bg-blue-50 dark:bg-blue-950/50 flex items-center justify-center mb-4">
        <ChatIcon className="size-7 text-blue-500 dark:text-blue-400" />
      </div>
      <p className="text-lg font-medium text-gray-600 dark:text-gray-300 wrap-anywhere">
        {documentName ? `Ask about ${documentName}` : "Ask a question about your documents"}
      </p>
      <p className="text-sm mt-1.5">
        {documentName
          ? "Type a question below answers are grounded in the document's content."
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
              className="size-2 rounded-full bg-blue-400 animate-bounce motion-reduce:animate-none"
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
  const { scrollerRef, contentRef, isFollowing, measure, noteGesture, scrollToEnd } = useFollowEnd(
    messages,
    status,
  );
  const lastMessage = messages.at(-1);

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
        onScroll={measure}
        onWheel={noteGesture}
        onTouchMove={noteGesture}
        onKeyDown={noteGesture}
        role="region"
        aria-label="Conversation"
        tabIndex={0}
        className="h-full overflow-y-auto px-4 py-4 sm:px-6 sm:py-6 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500"
      >
        <div ref={contentRef} className="max-w-3xl mx-auto flex flex-col gap-4">
          {messages.length === 0 && status !== "loading" && <EmptyThread documentName={documentName} />}
          {messages.map((message) => {
            const isLast = message === lastMessage;
            return (
              <MessageBubble
                key={message.id}
                message={message}
                isStreaming={isLast && status === "streaming"}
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
          className="absolute bottom-3 left-1/2 -translate-x-1/2 inline-flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded-full border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 shadow-md hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors"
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
