import { render, screen } from "@testing-library/react";
import { StrictMode, type ReactNode } from "react";
import Markdown from "react-markdown";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChatThread } from "../../app/components/ChatThread";
import type { Message } from "../../app/hooks/useChat";

vi.mock("react-markdown", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-markdown")>();
  return { ...actual, default: vi.fn(actual.default) };
});

const SLOW = "takes long";
const BARELY = "takes half a second";
// Not a list or quote, so only noticed once parsed.
const REFUSED = "*a **a ".repeat(60) + "a** a*".repeat(60);

let lastId = 0;
const conversation = (...answers: string[]): Message[] =>
  answers.flatMap((content) => [
    { id: `m${++lastId}`, role: "user", content: "Why?" },
    { id: `m${++lastId}`, role: "assistant", content },
  ]);

const parsed = () => vi.mocked(Markdown).mock.calls.map(([options]) => options.children);
const strict = ({ children }: { children: ReactNode }) => <StrictMode>{children}</StrictMode>;
const thread = (messages: Message[], isStreaming = false) => (
  <ChatThread messages={messages} status={isStreaming ? "streaming" : "idle"} onRetry={() => {}} />
);

describe.each([
  ["", undefined],
  [" in StrictMode", strict],
])("a hostile conversation%s", (_, wrapper) => {
  beforeEach(async () => {
    vi.useFakeTimers();
    const { default: parse } = await vi.importActual<typeof import("react-markdown")>("react-markdown");
    vi.mocked(Markdown)
      .mockReset()
      .mockImplementation((options) => {
        if (options.children?.includes(SLOW)) vi.advanceTimersByTime(501);
        if (options.children?.includes(BARELY)) vi.advanceTimersByTime(500);
        return parse(options);
      });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("parses a refused answer once, also when it is rendered again", () => {
    const messages = conversation(REFUSED);
    const { rerender } = render(thread(messages), { wrapper });
    expect(screen.getByText(REFUSED)).toHaveClass("whitespace-pre-wrap");

    rerender(thread(messages.map((message) => ({ ...message, sources: [] }))));

    expect(screen.getByText(REFUSED)).toBeInTheDocument();
    expect(parsed()).toEqual([REFUSED]);
  });

  it("formats no more answers after one that takes over half a second", () => {
    const slow = Array.from({ length: 6 }, (_, i) => `**${SLOW}** ${i}`);
    const messages = conversation("**before**", ...slow, "**after**");
    const { rerender } = render(thread(messages), { wrapper });

    rerender(thread([...messages, ...conversation("**later**")]));

    expect(screen.getByText("before").tagName).toBe("STRONG");
    for (const text of [...slow, "**after**", "**later**"]) {
      expect(screen.getByText(text)).toHaveClass("whitespace-pre-wrap");
    }
    expect(parsed().filter((text) => text !== "**before**")).toEqual([slow[0]]);
  });

  it("parses a growing answer no further once that takes long", () => {
    const [question, answer] = conversation(`**${SLOW}**`);
    const grown = `**${SLOW}** and longer`;
    const { rerender } = render(thread([question, answer]), { wrapper });

    rerender(thread([question, { ...answer, content: grown }]));

    expect(screen.getByText(grown)).toBeInTheDocument();
    expect(parsed()).toEqual([`**${SLOW}**`]);
  });

  it("formats the answers of the next conversation", () => {
    const { rerender } = render(thread(conversation(`**${SLOW}**`)), { wrapper });

    rerender(thread(conversation("**next**")));

    expect(screen.getByText("next").tagName).toBe("STRONG");
  });

  it("keeps formatting after an answer that is refused quickly, or takes just half a second", () => {
    render(thread(conversation(REFUSED, `**${BARELY}**`, "**after**")), { wrapper });

    expect(screen.getByText(BARELY).tagName).toBe("STRONG");
    expect(screen.getByText("after").tagName).toBe("STRONG");
  });
});
