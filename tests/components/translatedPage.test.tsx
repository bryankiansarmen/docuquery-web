import { render, screen } from "@testing-library/react";
import { StrictMode, type ReactNode } from "react";
import Markdown from "react-markdown";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ChatThread } from "../../app/components/ChatThread";
import { UploadRow } from "../../app/components/Uploads";
import type { ChatStatus } from "../../app/hooks/useChat";
import type { UploadTask } from "../../app/hooks/useUploads";

vi.mock("react-markdown", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-markdown")>();
  return { ...actual, default: vi.fn(actual.default) };
});

/** Replace every text node, as page translators do. React still holds the old ones. */
function translate(root: HTMLElement) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const texts: Text[] = [];
  while (walker.nextNode()) texts.push(walker.currentNode as Text);
  for (const text of texts) {
    if (!text.data.trim() || text.parentElement!.closest("font")) continue;
    const font = document.createElement("font");
    font.textContent = text.data;
    text.replaceWith(font);
  }
}

const strict = ({ children }: { children: ReactNode }) => <StrictMode>{children}</StrictMode>;

const thread = (answer: string, status: ChatStatus = "idle") => (
  <ChatThread
    messages={[
      { id: "m1", role: "user", content: "Which leave is there?" },
      { id: "m2", role: "assistant", content: "**Earlier** answer" },
      { id: "m3", role: "user", content: "And how long?" },
      { id: "m4", role: "assistant", content: answer },
    ]}
    status={status}
    onRetry={() => {}}
  />
);

const FIRST = "- **Leave**: 15 days\n";
// The blank line gives every item paragraphs, so the text of the first has to be removed.
const SECOND = `${FIRST}\n- **Sick days**: 10 days`;
const THIRD = `${SECOND}\n- **Holidays**: 12 days`;

describe.each([
  ["", undefined],
  [" in StrictMode", strict],
])("an answer that a page translator changed%s", (_, wrapper) => {
  const plain = () => document.querySelector("div.whitespace-pre-wrap:not(.bg-blue-600)");

  beforeEach(() => {
    vi.mocked(Markdown).mockClear();
    // React reports what the boundary catches.
    const original = console.error;
    vi.spyOn(console, "error").mockImplementation((...args) => {
      if (!args.some((arg) => arg instanceof DOMException && arg.name === "NotFoundError")) original(...args);
    });
  });

  it("becomes plain text when React cannot update it, and the page stays", () => {
    const { container, rerender } = render(thread(FIRST), { wrapper });
    translate(container);

    rerender(thread(SECOND));

    expect(plain()?.textContent).toBe(SECOND);
    expect(screen.getAllByText(/Leave/)).toHaveLength(1); // nothing is left of the formatted one
    expect(screen.getByText("Earlier").closest("strong")).toBeInTheDocument();
    expect(screen.getByText("And how long?")).toBeInTheDocument();
  });

  it("is formatted again when its text changes, even with the plain text translated", () => {
    const { container, rerender } = render(thread(FIRST), { wrapper });
    translate(container);
    rerender(thread(SECOND));
    translate(container);

    rerender(thread(THIRD));

    expect(plain()).toBeNull();
    expect(screen.getByText("Holidays").tagName).toBe("STRONG");
    expect(screen.getAllByRole("listitem")).toHaveLength(3);

    translate(container);
    rerender(thread(`${THIRD}\n\nAsk HR.\n\n1. a\n\n2. b`));
    expect(container).toHaveTextContent("Ask HR.");
    expect(container).toHaveTextContent("And how long?");
  });

  it("is not parsed again when that fails", () => {
    const { container, rerender } = render(thread(FIRST), { wrapper });
    translate(container);
    const before = vi.mocked(Markdown).mock.calls.length;

    rerender(thread(SECOND));

    expect(plain()).toBeInTheDocument();
    // StrictMode runs every calculation twice.
    expect(vi.mocked(Markdown).mock.calls.length - before).toBe(wrapper ? 2 : 1);
  });

  it("shows all of its text once it is finished", () => {
    const { container, rerender } = render(thread("**Leave** is 15", "streaming"), { wrapper });
    translate(container);

    rerender(thread("**Leave** is 15 days a year.", "idle"));

    expect(container).toHaveTextContent("Leave is 15 days a year.");
  });

  it("keeps its elements when it finishes on a page that is not translated", () => {
    const { rerender } = render(thread("See [the policy](https://e.com/) for", "streaming"), { wrapper });
    const link = screen.getByRole("link");
    link.focus();

    rerender(thread("See [the policy](https://e.com/) for details.", "idle"));

    expect(screen.getByRole("link")).toBe(link);
    expect(link).toHaveFocus();
  });

  it("can become plain text because of its length", () => {
    const { container, rerender } = render(thread(FIRST), { wrapper });
    translate(container);
    const long = SECOND.padEnd(10_001, "x");

    rerender(thread(long));

    expect(plain()?.textContent).toBe(long);
    translate(container);
    rerender(thread(`${long} more`));
    expect(plain()?.textContent).toBe(`${long} more`);
    expect(container).toHaveTextContent("And how long?");
  });
});

describe("an upload that a page translator changed", () => {
  const row = (task: Partial<UploadTask>) => (
    <UploadRow task={{ id: "u1", fileName: "a.pdf", status: "uploading", ...task }} onDismiss={() => {}} />
  );

  it("still shows each new status", () => {
    const { container, rerender } = render(row({}));
    const steps: [Partial<UploadTask>, string][] = [
      [{ status: "waiting" }, "Waiting"],
      [{ status: "uploading" }, "Uploading…"],
      [{ status: "pending" }, "Queued"],
      [{ status: "processing" }, "Processing…"],
      [{ status: "failed", message: "It may be a scan." }, "Failed · It may be a scan."],
    ];

    for (const [task, text] of steps) {
      translate(container);
      rerender(row(task));
      expect(container).toHaveTextContent(`a.pdf${text}`);
    }
  });
});
