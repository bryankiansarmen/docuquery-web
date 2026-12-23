import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { MessageBubble } from "../../app/components/MessageBubble";
import type { Message } from "../../app/hooks/useChat";
import { silenceNestingErrors } from "../silenceNestingErrors";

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

  it.each([
    ["[](https://e.com/a/b?c=d)", "e.com"],
    ["[![](https://example.com/a.png)](https://e.com)", "e.com"],
    ["[ ![ ](x) ](https://e.com)", "e.com"],
    ["[](mailto:hr@e.com?subject=Leave)", "hr@e.com"],
    [`[](https://${"sub.".repeat(30)}e.com)`, "sub.".repeat(15)],
    ["[](https://)", "https://"],
  ])("names the link %s by where it goes", (markdown, name) => {
    render(<MessageBubble message={answer(markdown)} />);

    expect(screen.getByRole("link").textContent).toBe(name);
  });

  it("shows footnotes without dead links or repeated ids", () => {
    const noted = "Leave[^1] and more[^1]\n\n[^1]: See page 3";
    const { container } = render(
      <>
        <MessageBubble message={answer(noted)} />
        <MessageBubble message={answer(noted, { id: "a2" })} />
      </>,
    );

    expect(screen.getAllByText("See page 3")).toHaveLength(2);
    expect(container).not.toHaveTextContent("↩");
    expect(container.querySelector("[id], [aria-describedby], a")).toBeNull();
  });

  it.each([
    // Not a list or quote, so only noticed once parsed.
    ["emphasis", "*a **a ".repeat(60) + "a** a*".repeat(60)],
    ["lists", "- ".repeat(1000) + "a"],
    ["quotes", ">".repeat(3000) + "a"],
  ])("shows the text of %s nested too deeply to format", (_, content) => {
    silenceNestingErrors();
    render(<MessageBubble message={answer(content)} />);

    expect(screen.getByText(content)).toHaveClass("whitespace-pre-wrap");
  });

  const staircase = (lines: number, items: number) =>
    Array.from({ length: lines }, (_, i) => "\t".repeat(Math.ceil((i * items) / 2)) + "- ".repeat(items) + "a")
      .join("\n")
      .padEnd(9990, "\n");

  // The parser would block the browser for seconds on these.
  it.each([
    ["in a footnote", "[^1]: " + "- ".repeat(4990) + "a"],
    ["after a byte order mark", "\uFEFF" + "- ".repeat(4990) + "a"],
    ["with footnotes in between", ("- ".repeat(90) + "[^1]: ").repeat(53) + "a"],
    ["over 10 lines", staircase(10, 99)],
    ["over 2 lines", staircase(2, 99)],
    ["over 15 lines", staircase(15, 20)],
    ["over 40 lines", staircase(40, 5)],
  ])("shows the text of lists nested very deeply %s", (_, content) => {
    const { container } = render(<MessageBubble message={answer(content)} />);

    expect(container.querySelector(".whitespace-pre-wrap")?.textContent).toBe(content);
    expect(container.querySelector("li")).toBeNull();
  });

  it.each([
    ["lists", Array.from({ length: 6 }, (_, i) => " ".repeat(4 * i) + "- a").join("\n"), "li", 6],
    ["quotes", "> > > > > a", "blockquote", 5],
    ["indented code", "```\n" + " ".repeat(60) + "a\n```", "pre code", 1],
    ["a spaced rule", "a\n\n- - -\n\nb", "hr", 1],
    ["a table", "|a|b|\n|-|-|\n|c|d|", "tr", 2],
    ["a long gap in a paragraph", `*a*${" ".repeat(500)}b`, "em", 1],
  ])("formats %s", (_, content, selector, count) => {
    const { container } = render(<MessageBubble message={answer(content)} />);

    expect(container.querySelectorAll(`.answer ${selector}`)).toHaveLength(count);
  });

  const table = (columns: number, rows: number) =>
    "|a".repeat(columns) + "|\n" + "|-".repeat(columns) + "|\n" + "a\n".repeat(rows);

  // Each is under the length limit, but would become far more than it is.
  it.each([
    ["a table that pads its short rows", table(1240, 2450)],
    ["many small tables", (table(40, 9) + "\n").repeat(10)],
    ["a long URL shared by many links", "[][a]".repeat(1000) + "\n\n[a]: https://e.com/" + "日".repeat(4900)],
    ["a shorter URL shared by many links", "[b][a]".repeat(200) + "\n\n[a]: https://e.com/" + "日".repeat(1900)],
    ["a title shared by many links", "[b][a]".repeat(200) + '\n\n[a]: https://e.com "' + "t".repeat(3000) + '"'],
    ["a long image address", "![a](https://e.com/" + "a".repeat(2000) + ")"],
    // Eight nested items a line, for 15 elements. Fewer elements to a line would take much longer.
    ["thousands of elements", "- + - + - + - +\n".repeat(340)],
  ])("shows the text of %s", (_, content) => {
    silenceNestingErrors();
    const { container } = render(<MessageBubble message={answer(content)} />);

    expect(container.querySelector(".whitespace-pre-wrap")?.textContent).toBe(content);
    expect(container.querySelector("table, a, li")).toBeNull();
  });

  it("formats an ordinary large table and many links", () => {
    const row = "|" + " cell |".repeat(20);
    const links = Array.from({ length: 30 }, (_, i) => `[link ${i}](https://example.com/policies/${i})`).join(" ");
    const largeTable = [row, "|" + "-|".repeat(20), ...Array(49).fill(row)].join("\n");
    const { rerender } = render(<MessageBubble message={answer(largeTable)} />);
    expect(screen.getAllByRole("row")).toHaveLength(50);

    rerender(<MessageBubble message={answer(links)} />);
    expect(screen.getAllByRole("link")).toHaveLength(30);
  });

  it("formats a growing answer again once it can be parsed", () => {
    silenceNestingErrors();
    const { rerender } = render(<MessageBubble message={answer("*a **a ".repeat(60) + "a** a*".repeat(60))} isStreaming />);

    rerender(<MessageBubble message={answer("**15 days**")} isStreaming />);

    expect(screen.getByText("15 days").tagName).toBe("STRONG");
  });

  it("does not format an answer that would take too long to parse", () => {
    const { rerender } = render(<MessageBubble message={answer("**a** ".padEnd(10_000, "b"))} />);
    expect(screen.getByText("a").tagName).toBe("STRONG");

    const long = "**a** ".padEnd(10_001, "b");
    rerender(<MessageBubble message={answer(long)} />);
    expect(screen.getByText(long)).toHaveClass("whitespace-pre-wrap");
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
