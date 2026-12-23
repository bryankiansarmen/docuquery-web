import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { MessageBubble } from "../../app/components/MessageBubble";
import type { Message } from "../../app/hooks/useChat";

const answer = (content: string, rest: Partial<Message> = {}): Message => ({
  id: "a1",
  role: "assistant",
  content,
  ...rest,
});

describe("MessageBubble", () => {
  it("renders bold text and tables", () => {
    render(<MessageBubble message={answer("You get **15 days**.\n\n| Type | Days |\n|---|---|\n| Sick | 10 |")} />);

    expect(screen.getByText("15 days").tagName).toBe("STRONG");
    const table = screen.getByRole("table");
    expect(within(table).getByRole("columnheader", { name: "Days" })).toBeInTheDocument();
    expect(within(table).getByRole("cell", { name: "10" })).toBeInTheDocument();
  });

  it("does not render raw HTML", () => {
    const { container } = render(<MessageBubble message={answer("Hi <img src=x onerror=alert(1)> <b>there</b>")} />);

    expect(container.querySelector("img, b")).toBeNull();
    expect(container).toHaveTextContent("<img src=x onerror=alert(1)>");
  });

  it("shows user markdown literally", () => {
    render(<MessageBubble message={{ id: "u1", role: "user", content: "What is **this**?" }} />);

    expect(screen.getByText("What is **this**?")).toBeInTheDocument();
  });

  it("keeps the page's own heading the only top-level one", () => {
    render(<MessageBubble message={answer("# Leave")} />);

    expect(screen.getByRole("heading", { name: "Leave", level: 2 })).toBeInTheDocument();
  });

  it.each(["https://example.com/a", "http://example.com/a", "mailto:hr@example.com"])(
    "opens %s in a new tab",
    (url) => {
      render(<MessageBubble message={answer(`[the policy](${url})`)} />);

      const link = screen.getByRole("link", { name: "the policy" });
      expect(link).toHaveAttribute("href", url);
      expect(link).toHaveAttribute("target", "_blank");
      expect(link).toHaveAttribute("rel", "noopener noreferrer");
    },
  );

  it.each(["javascript:alert(1)", "JaVaScRiPt:alert(1)", "data:text/html,x", "irc://example.com", "//example.com", "/api/documents"])(
    "shows a link to %s as plain text",
    (url) => {
      const { container } = render(<MessageBubble message={answer(`[the policy](${url})`)} />);

      expect(screen.getByText("the policy")).toBeInTheDocument();
      expect(container.querySelector("a")).toBeNull();
    },
  );

  it("shows an image's alt text instead of loading it", () => {
    const { container } = render(<MessageBubble message={answer("Chart: ![x](https://example.com/a.png)")} />);

    expect(screen.getByText("Chart: x")).toBeInTheDocument();
    expect(container.innerHTML).not.toContain("example.com");
  });

  it("lists passages with page numbers", async () => {
    const sources = [
      { page: 3, excerpt: "Fifteen days of leave" },
      { page: null, excerpt: "Ten days of sick leave" },
    ];
    render(<MessageBubble message={answer("15 days", { sources })} />);
    expect(screen.getByText("Fifteen days of leave")).not.toBeVisible();

    await userEvent.click(screen.getByText("Passages used (2)"));

    const [first, second] = screen.getAllByRole("listitem");
    expect(first).toHaveTextContent("Page 3Fifteen days of leave");
    expect(second).toHaveTextContent("ExcerptTen days of sick leave");
    expect(first).toBeVisible();
  });

  it("does not mention passages when there are none", () => {
    render(<MessageBubble message={answer("Hello", { sources: [] })} />);

    expect(screen.queryByText(/Passages used/)).not.toBeInTheDocument();
  });

  it("copies the answer's Markdown and says so", async () => {
    const user = userEvent.setup();
    render(<MessageBubble message={answer("**15 days**")} />);

    await user.click(screen.getByRole("button", { name: "Copy" }));

    expect(await navigator.clipboard.readText()).toBe("**15 days**");
    expect(screen.getByText("Copied")).toHaveAttribute("aria-live", "polite");
  });

  it("says when copying was refused", async () => {
    const user = userEvent.setup();
    vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(new Error("denied"));
    render(<MessageBubble message={answer("Hello")} />);

    await user.click(screen.getByRole("button", { name: "Copy" }));

    expect(screen.getByText("Could not copy")).toBeInTheDocument();
  });

  it("offers no Copy without a clipboard", () => {
    vi.stubGlobal("navigator", {});
    render(<MessageBubble message={answer("Hello")} />);

    expect(screen.queryByRole("button", { name: "Copy" })).not.toBeInTheDocument();
  });

  it("offers Copy only on finished answers", () => {
    userEvent.setup(); // provides a clipboard
    const { rerender } = render(<MessageBubble message={answer("Hello")} />);
    expect(screen.getByRole("button", { name: "Copy" })).toBeInTheDocument();

    rerender(<MessageBubble message={answer("Hel")} isStreaming />);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    rerender(<MessageBubble message={answer("Hel", { state: "stopped" })} />);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    rerender(<MessageBubble message={{ id: "u1", role: "user", content: "Hi" }} />);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("keeps partial text with its error and Retry", async () => {
    const onRetry = vi.fn();
    render(
      <MessageBubble message={answer("Hel", { state: "failed", error: "Model is busy" })} onRetry={onRetry} />,
    );
    expect(screen.getByText("Hel")).toBeInTheDocument();
    expect(screen.getByText("Model is busy")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Retry" }));

    expect(onRetry).toHaveBeenCalledOnce();
  });

  it("shows only the state of an answer without text", () => {
    const { container, rerender } = render(<MessageBubble message={answer("", { state: "stopped" })} />);
    expect(container).toHaveTextContent(/^Stopped$/);

    rerender(<MessageBubble message={answer("")} isStreaming />);
    expect(container).toBeEmptyDOMElement();
  });
});
