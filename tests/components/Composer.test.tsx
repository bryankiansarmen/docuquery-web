import { createEvent, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { Composer } from "../../app/components/Composer";

const onSend = vi.fn();
const onStop = vi.fn();
const composer = (props: Partial<Parameters<typeof Composer>[0]> = {}) => (
  <Composer disabled={false} busy={false} documentName="a.pdf" onSend={onSend} onStop={onStop} {...props} />
);
const box = () => screen.getByRole("textbox", { name: "Ask a question about a.pdf" });

describe("Composer", () => {
  it("fades the colours of a Send that does nothing, not its focus ring", () => {
    render(<Composer disabled={false} busy={false} documentName="a.pdf" onSend={vi.fn()} onStop={vi.fn()} />);

    const { className } = screen.getByRole("button", { name: "Send" });
    expect(className).toContain("aria-disabled:bg-blue-600/50");
    expect(className).not.toContain("opacity");
  });

  beforeEach(() => {
    onSend.mockReset();
    onStop.mockReset();
  });

  it("sends on Enter, not on Shift+Enter or during composition", async () => {
    const user = userEvent.setup();
    render(composer());

    await user.type(box(), "One{Shift>}{Enter}{/Shift}two");
    expect(box()).toHaveValue("One\ntwo");
    fireEvent.keyDown(box(), { key: "Enter", isComposing: true });
    // Safari ends the composition first, leaving only the key code.
    fireEvent.keyDown(box(), { key: "Enter", keyCode: 229 });
    expect(onSend).not.toHaveBeenCalled();

    await user.keyboard("{Enter}");
    expect(onSend).toHaveBeenCalledExactlyOnceWith("One\ntwo");
    expect(box()).toHaveValue("");
    expect(box()).toHaveFocus();
  });

  it("does not send a blank question", async () => {
    render(composer());

    await userEvent.type(box(), "  {Enter}");

    expect(onSend).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Send" })).toHaveAttribute("aria-disabled", "true");
  });

  it("returns to the box after a mouse click on Send, if the user was there", async () => {
    const user = userEvent.setup();
    render(composer());
    const send = screen.getByRole("button", { name: "Send" });
    await user.type(box(), "Why?");
    await user.click(send);
    expect(onSend).toHaveBeenCalledExactlyOnceWith("Why?");
    expect(box()).toHaveFocus();

    fireEvent.change(box(), { target: { value: "And?" } });
    await user.tab();
    await user.click(send);
    expect(box()).not.toHaveFocus();
  });

  it("does not take focus when Send is tapped", async () => {
    const user = userEvent.setup();
    render(composer());
    await user.type(box(), "Why?");

    await user.pointer({ keys: "[TouchA]", target: screen.getByRole("button", { name: "Send" }) });

    expect(onSend).toHaveBeenCalledExactlyOnceWith("Why?");
    expect(box()).not.toHaveFocus();
  });

  it("offers Stop while busy and keeps the draft", async () => {
    const user = userEvent.setup();
    render(composer({ busy: true }));

    await user.type(box(), "Next{Enter}");
    expect(box()).toHaveValue("Next");
    expect(screen.queryByRole("button", { name: "Send" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Stop" }));

    expect(onStop).toHaveBeenCalledOnce();
    expect(onSend).not.toHaveBeenCalled();
    expect(box()).toHaveValue("Next");
  });

  it("does not send the draft with the click that stops an answer", async () => {
    render(composer({ busy: true }));
    const stop = screen.getByRole("button", { name: "Stop" });

    // The button turns into Send before the browser acts on the click.
    const click = createEvent.click(stop);
    fireEvent(stop, click);

    expect(click.defaultPrevented).toBe(true);
  });

  it("keeps keyboard focus on a usable button after Stop", async () => {
    const user = userEvent.setup();
    const { rerender } = render(composer({ busy: true }));
    onStop.mockImplementation(() => rerender(composer()));
    screen.getByRole("button", { name: "Stop" }).focus();

    await user.keyboard("{Enter}");

    const send = screen.getByRole("button", { name: "Send" });
    expect(send).toHaveFocus();
    expect(send).toBeEnabled();
    await user.keyboard("{Enter}");
    expect(onSend).not.toHaveBeenCalled();
  });

  it("obeys impatient clicks on Stop", async () => {
    vi.useFakeTimers({ toFake: ["performance"] });
    onTestFinished(() => void vi.useRealTimers());
    const { rerender } = render(composer());
    fireEvent.change(box(), { target: { value: "Why?" } });
    onSend.mockImplementation(() => rerender(composer({ busy: true })));
    fireEvent.click(screen.getByRole("button", { name: "Send" }), { detail: 1 });

    fireEvent.click(screen.getByRole("button", { name: "Stop" }), { detail: 2 });
    expect(onStop).not.toHaveBeenCalled();
    vi.advanceTimersByTime(600);
    fireEvent.click(screen.getByRole("button", { name: "Stop" }), { detail: 3 });

    expect(onStop).toHaveBeenCalledOnce();
  });

  it("does not send the draft with a double click on Stop", async () => {
    const { rerender } = render(composer({ busy: true }));
    await userEvent.type(box(), "Next");
    onStop.mockImplementation(() => rerender(composer()));

    await userEvent.dblClick(screen.getByRole("button", { name: "Stop" }));

    expect(onStop).toHaveBeenCalledOnce();
    expect(onSend).not.toHaveBeenCalled();
  });

  it("does not send the draft with impatient clicks on Stop", () => {
    vi.useFakeTimers({ toFake: ["performance"] });
    onTestFinished(() => void vi.useRealTimers());
    const { rerender } = render(composer({ busy: true }));
    fireEvent.change(box(), { target: { value: "Next" } });
    onStop.mockImplementation(() => rerender(composer()));
    const button = screen.getByRole("button", { name: "Stop" });

    for (const detail of [1, 2, 3, 4]) {
      fireEvent.click(button, { detail });
      vi.advanceTimersByTime(220);
    }
    expect(onStop).toHaveBeenCalledOnce();
    expect(onSend).not.toHaveBeenCalled();

    vi.advanceTimersByTime(500);
    fireEvent.click(button, { detail: 1 });
    expect(onSend).toHaveBeenCalledExactlyOnceWith("Next");
  });

  it("takes a double click as one", async () => {
    const { rerender } = render(composer());
    await userEvent.type(box(), "Why?");
    onSend.mockImplementation(() => rerender(composer({ busy: true })));

    await userEvent.dblClick(screen.getByRole("button", { name: "Send" }));

    expect(onSend).toHaveBeenCalledOnce();
    expect(onStop).not.toHaveBeenCalled();
  });

  it("counts characters near the limit and says when it is reached", () => {
    render(composer());
    expect(box()).toHaveAttribute("maxlength", "4000");

    fireEvent.change(box(), { target: { value: "x".repeat(3599) } });
    expect(screen.queryByText(/4,000/)).not.toBeInTheDocument();
    fireEvent.change(box(), { target: { value: "x".repeat(3600) } });
    expect(screen.getByText("3,600 / 4,000")).toBeInTheDocument();
    expect(box()).toHaveAccessibleDescription("3,600 / 4,000");
    expect(screen.queryByText("Character limit reached")).not.toBeInTheDocument();

    fireEvent.change(box(), { target: { value: "x".repeat(4000) } });
    expect(screen.getByText("Character limit reached")).toHaveAttribute("aria-live", "polite");
  });

  it("cannot be used without a document", () => {
    render(composer({ disabled: true, documentName: undefined }));

    expect(screen.getByRole("textbox")).toBeDisabled();
    expect(screen.getByRole("textbox")).toHaveAttribute("placeholder", "Select a document to start");
    expect(screen.getByRole("button", { name: "Send" })).toHaveAttribute("aria-disabled", "true");
  });
});
