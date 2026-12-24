import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
    // The pace at which a growing answer is shown.
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("invites a question about the open document", () => {
    const { rerender } = render(thread([]));
    expect(screen.getByText("Ask about a.pdf")).toBeInTheDocument();
    expect(screen.getByText("Ask anything about this document. Answers come from its text.")).toBeInTheDocument();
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

  // Parsing one of these takes the browser over ten seconds.
  it.each(["- ".repeat(4989) + "a", "Intro\n" + "1. > ".repeat(1500) + "a"])(
    "shows lists nested thousands deep without parsing them",
    (content) => {
      render(thread([question("u1"), answer("a1", content)]));

      expect(markdownRenders).not.toHaveBeenCalled();
      expect(screen.getByText(/^(- - -|Intro)/).textContent).toBe(content);
    },
  );

  it("does not parse a fast answer again for every piece", () => {
    const growing = (content: string) => thread([question("u1"), answer("a1", content)], "streaming");
    const { rerender } = render(growing("1"));
    act(() => vi.advanceTimersByTime(100));
    markdownRenders.mockClear();

    for (const content of ["12", "123", "1234"]) rerender(growing(content));
    expect(markdownRenders).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(100));
    expect(markdownRenders.mock.calls).toEqual([["1234"]]);

    rerender(growing("12345"));
    rerender(thread([question("u1"), answer("a1", "12345")]));
    expect(screen.getByText("12345")).toBeInTheDocument();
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
    let threadHeight = 0;
    let notifyResize: (target: Element) => void;
    const scroller = () => screen.getByRole("region", { name: "Conversation" });
    const jump = () => screen.queryByRole("button", { name: "Jump to latest" });
    const scrollTo = (top: number) => {
      scroller().scrollTop = top;
      fireEvent.scroll(scroller());
    };
    const opened = [question("u1"), answer("a1", "One")];

    beforeEach(() => {
      contentHeight = 2000;
      threadHeight = 500;
      vi.stubGlobal(
        "ResizeObserver",
        class {
          constructor(callback: (entries: { target: Element }[]) => void) {
            notifyResize = (target) => act(() => callback([{ target }]));
          }
          observe() {}
          disconnect() {}
        },
      );
      vi.spyOn(Element.prototype, "scrollHeight", "get").mockImplementation(() => contentHeight);
      vi.spyOn(Element.prototype, "clientHeight", "get").mockImplementation(() => threadHeight);
      let top = 0;
      vi.spyOn(Element.prototype, "scrollTop", "get").mockImplementation(() => top);
      vi.spyOn(Element.prototype, "scrollTop", "set").mockImplementation((value) => {
        top = Math.max(0, Math.min(value, contentHeight - threadHeight));
      });
    });

    it("ignores a resize reported after the thread has gone", () => {
      const { unmount } = render(thread(opened));
      unmount();

      // A crash of the page removes the elements before the observer is disconnected.
      expect(() => notifyResize(document.body)).not.toThrow();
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
      fireEvent.wheel(scroller(), { deltaY: -20 });
      scrollTo(1480);

      rerender(thread([opened[0], answer("a1", "One two")], "streaming"));
      expect(scroller().scrollTop).toBe(1480);

      vi.advanceTimersByTime(1000);
      rerender(thread([opened[0], answer("a1", "One two three")], "streaming"));
      act(() => vi.advanceTimersByTime(100));
      expect(scroller().scrollTop).toBe(1500);
    });

    it.each([
      ["wheel", () => fireEvent.wheel(scroller(), { deltaY: 100 })],
      ["key", () => fireEvent.keyDown(scroller(), { key: "End" })],
      [
        "touch",
        () => {
          fireEvent.touchStart(scroller(), { touches: [{ clientY: 300 }] });
          fireEvent.touchMove(scroller(), { touches: [{ clientY: 200 }] });
        },
      ],
    ])("keeps following when the user scrolls down by %s", (_, scrollDown) => {
      const { rerender } = render(thread(opened, "streaming"));
      scrollDown();

      contentHeight = 2300;
      rerender(thread([opened[0], answer("a1", "One two")], "streaming"));

      expect(scroller().scrollTop).toBe(1800);
    });

    it.each([
      ["key", () => fireEvent.keyDown(scroller(), { key: "ArrowUp" })],
      [
        "touch",
        () => {
          fireEvent.touchStart(scroller(), { touches: [{ clientY: 200 }] });
          fireEvent.touchMove(scroller(), { touches: [{ clientY: 210 }] });
        },
      ],
    ])("lets go when the user scrolls up by %s", (_, scrollUp) => {
      const { rerender } = render(thread(opened, "streaming"));
      scrollUp();

      contentHeight = 2300;
      rerender(thread([opened[0], answer("a1", "One two")], "streaming"));

      expect(scroller().scrollTop).toBe(1500);
    });

    it("keeps the end in view when the composer grows", () => {
      render(thread(opened));

      threadHeight = 400;
      notifyResize(scroller());

      expect(scroller().scrollTop).toBe(1600);
      expect(jump()).not.toBeInTheDocument();
    });

    it("keeps the end in view when the content grows after layout", () => {
      render(thread(opened));

      contentHeight = 2300; // a font has loaded
      notifyResize(scroller().firstElementChild!);

      expect(scroller().scrollTop).toBe(1800);
    });

    it("stays in place when the user opens the passages", async () => {
      const sources = [{ page: 3, excerpt: "Fifteen days" }];
      render(thread([question("u1"), answer("a1", "One", { sources })]));
      await userEvent.click(screen.getByText("Passages used (1)"));

      contentHeight = 2300;
      notifyResize(scroller().firstElementChild!);

      expect(scroller().scrollTop).toBe(1500);
      expect(jump()).toBeInTheDocument();
    });

    it("leaves a reader further up alone when sizes change", () => {
      render(thread(opened));
      scrollTo(200);

      threadHeight = 400;
      notifyResize(scroller());

      expect(scroller().scrollTop).toBe(200);
      expect(jump()).toBeInTheDocument();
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
