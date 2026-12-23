import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ChatThread } from "../../app/components/ChatThread";
import type { ChatStatus, Message } from "../../app/hooks/useChat";

const markdownRenders = vi.hoisted(() => vi.fn());
vi.mock("react-markdown", async (importOriginal) => {
  const { default: Markdown } = await importOriginal<typeof import("react-markdown")>();
  return {
    default: (props: Parameters<typeof Markdown>[0]) => {
      markdownRenders(props.children);
      return <Markdown {...props} />;
    },
  };
});

const question = (id: string, content = "Why?"): Message => ({ id, role: "user", content });
const answer = (id: string, content: string, rest: Partial<Message> = {}): Message => ({
  id,
  role: "assistant",
  content,
  ...rest,
});

const onRetry = vi.fn();
const thread = (messages: Message[], status: ChatStatus = "idle", documentName: string | undefined = "a.pdf") => (
  <ChatThread messages={messages} status={status} documentName={documentName} onRetry={onRetry} />
);

describe("ChatThread", () => {
  beforeEach(() => {
    markdownRenders.mockClear();
  });

  it("invites a question about the open document", () => {
    const { rerender } = render(thread([]));
    expect(screen.getByText("Ask about a.pdf")).toBeInTheDocument();
    expect(screen.queryByText(/Upload a PDF/)).not.toBeInTheDocument();

    rerender(<ChatThread messages={[]} status="idle" onRetry={onRetry} />);
    expect(screen.getByText(/Upload a PDF/)).toBeInTheDocument();
  });

  it("shows a typing indicator until text arrives", () => {
    const { rerender } = render(thread([question("u1")], "waiting"));
    expect(screen.getByText("Thinking…")).toBeInTheDocument();

    rerender(thread([question("u1"), answer("a1", "")], "streaming"));
    expect(screen.getByText("Thinking…")).toBeInTheDocument();

    rerender(thread([question("u1"), answer("a1", "Hel")], "streaming"));
    expect(screen.queryByText("Thinking…")).not.toBeInTheDocument();
  });

  it("offers Retry on the last message only", () => {
    const failed = (id: string) => answer(id, "", { state: "failed", error: `${id} failed` });
    render(thread([question("u1"), failed("a1"), question("u2"), failed("a2")]));

    expect(screen.getByText("a1 failed")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Retry" })).toHaveLength(1);
  });

  it("keeps the focus in the conversation when Retry disappears", async () => {
    onRetry.mockClear();
    render(thread([question("u1"), answer("a1", "", { state: "stopped" })]));

    await userEvent.click(screen.getByRole("button", { name: "Retry" }));

    expect(onRetry).toHaveBeenCalledOnce();
    expect(screen.getByRole("region", { name: "Conversation" })).toHaveFocus();
  });

  it("renders only the growing answer again", () => {
    const earlier = [question("u1"), answer("a1", "First"), question("u2")];
    const { rerender } = render(thread([...earlier, answer("a2", "Sec")], "streaming"));
    markdownRenders.mockClear();

    rerender(thread([...earlier, answer("a2", "Second")], "streaming"));

    expect(markdownRenders.mock.calls).toEqual([["Second"]]);
  });

  describe("announcements", () => {
    const status = () => screen.getByRole("status");

    it("announces when the answer is ready", () => {
      const { rerender } = render(thread([]));
      expect(status()).toBeEmptyDOMElement();

      rerender(thread([question("u1")], "waiting"));
      expect(status()).toHaveTextContent("Answer in progress");
      rerender(thread([question("u1"), answer("a1", "Hel")], "streaming"));
      expect(status()).toHaveTextContent("Answer in progress");
      rerender(thread([question("u1"), answer("a1", "Hello")]));
      expect(status()).toHaveTextContent("Answer ready");
    });

    it("announces a stopped or failed answer, and its retry", () => {
      const { rerender } = render(thread([question("u1")], "waiting"));
      rerender(thread([question("u1"), answer("a1", "", { state: "stopped" })]));
      expect(status()).toHaveTextContent("Answer stopped");

      rerender(thread([question("u1")], "waiting"));
      expect(status()).toHaveTextContent("Answer in progress");
      rerender(thread([question("u1"), answer("a2", "", { state: "failed", error: "Model is busy" })]));
      expect(status()).toHaveTextContent("Model is busy");
    });

    it("says nothing about a conversation that was opened", () => {
      const { rerender } = render(thread([], "loading"));
      rerender(thread([question("u1"), answer("a1", "Hello")]));
      expect(status()).toBeEmptyDOMElement();

      // Left while answering, even if the loading state is never rendered.
      rerender(thread([question("u1"), answer("a1", "Hello"), question("u2")], "waiting"));
      rerender(thread([question("u3"), answer("a3", "Other")]));
      expect(status()).toBeEmptyDOMElement();
    });

    it("forgets the last announcement in a new chat", () => {
      const { rerender } = render(thread([question("u1")], "waiting"));
      rerender(thread([question("u1"), answer("a1", "Hello")]));
      rerender(thread([]));
      expect(status()).toBeEmptyDOMElement();
    });

    it("does not make the thread a live region", () => {
      render(thread([question("u1"), answer("a1", "Hel")], "streaming"));

      expect(screen.getByText("Hel").closest("[aria-live], [role=status], [role=log]")).toBeNull();
    });
  });

  describe("scrolling", () => {
    // jsdom has no layout: the thread is 500 px high and `contentHeight` long.
    let contentHeight = 0;
    const scroller = () => screen.getByRole("region", { name: "Conversation" });
    const jump = () => screen.queryByRole("button", { name: "Jump to latest" });
    const scrollTo = (top: number) => {
      scroller().scrollTop = top;
      fireEvent.scroll(scroller());
    };
    const opened = [question("u1"), answer("a1", "One")];

    beforeEach(() => {
      contentHeight = 2000;
      vi.spyOn(Element.prototype, "scrollHeight", "get").mockImplementation(() => contentHeight);
      vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(500);
      let top = 0;
      vi.spyOn(Element.prototype, "scrollTop", "get").mockImplementation(() => top);
      vi.spyOn(Element.prototype, "scrollTop", "set").mockImplementation((value) => {
        top = Math.max(0, Math.min(value, contentHeight - 500));
      });
    });

    it("opens a conversation at its end", () => {
      const { rerender } = render(thread(opened));
      expect(scroller().scrollTop).toBe(1500);

      scrollTo(0);
      expect(jump()).toBeInTheDocument();
      rerender(thread([question("u8"), answer("a8", "Other")]));

      expect(scroller().scrollTop).toBe(1500);
      expect(jump()).not.toBeInTheDocument();
    });

    it("follows new text within 80 px of the end", () => {
      const { rerender } = render(thread(opened, "streaming"));
      scrollTo(1420);

      contentHeight = 2300;
      rerender(thread([opened[0], answer("a1", "One two")], "streaming"));

      expect(scroller().scrollTop).toBe(1800);
      expect(jump()).not.toBeInTheDocument();
    });

    it("leaves a reader further up alone and offers a way back", async () => {
      const { rerender } = render(thread(opened, "streaming"));
      scrollTo(1419);

      contentHeight = 2300;
      rerender(thread([opened[0], answer("a1", "One two")], "streaming"));
      expect(scroller().scrollTop).toBe(1419);

      await userEvent.click(jump()!);
      expect(scroller().scrollTop).toBe(1800);
      expect(jump()).not.toBeInTheDocument();
      expect(scroller()).toHaveFocus();
    });

    it("does not pull back a user who is starting to scroll up", () => {
      vi.useFakeTimers();
      const { rerender } = render(thread(opened, "streaming"));
      fireEvent.wheel(scroller());
      scrollTo(1480);

      rerender(thread([opened[0], answer("a1", "One two")], "streaming"));
      expect(scroller().scrollTop).toBe(1480);

      vi.advanceTimersByTime(1000);
      rerender(thread([opened[0], answer("a1", "One two three")], "streaming"));
      expect(scroller().scrollTop).toBe(1500);
      vi.useRealTimers();
    });

    it("scrolls to the user's own new message", () => {
      const { rerender } = render(thread(opened));
      scrollTo(0);

      contentHeight = 2300;
      rerender(thread([...opened, question("u2")], "waiting"));

      expect(scroller().scrollTop).toBe(1800);
    });
  });
});
