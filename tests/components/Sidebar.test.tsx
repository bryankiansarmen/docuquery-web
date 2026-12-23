import { act, createEvent, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DocumentList } from "../../app/components/DocumentList";
import { SessionList } from "../../app/components/SessionList";
import type { UploadTask } from "../../app/hooks/useUploads";
import {
  ApiError,
  getSessionMessages,
  listDocuments,
  listSessions,
  uploadDocument,
  type DocumentMeta,
} from "../../app/lib/api";
import Home from "../../app/routes/home";
import { stubViewport } from "../viewport";

vi.mock("../../app/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../app/lib/api")>()),
  listDocuments: vi.fn(),
  listSessions: vi.fn(),
  getSessionMessages: vi.fn(),
  uploadDocument: vi.fn(),
}));

const doc = (id: string): DocumentMeta => ({ document_id: id, file_name: `${id}.pdf`, uploaded_at: "" });
const pdf = (name: string) => new File(["x"], name, { type: "application/pdf" });
const button = (name: string | RegExp) => screen.getByRole("button", { name });

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

beforeEach(() => {
  stubViewport("desktop");
  vi.mocked(listDocuments).mockReset().mockResolvedValue({ documents: [doc("a"), doc("b")], total: 2 });
  vi.mocked(listSessions)
    .mockReset()
    .mockResolvedValue([{ session_id: "s1", title: "Earlier chat", message_count: 1 }]);
  vi.mocked(getSessionMessages).mockReset().mockResolvedValue([{ role: "assistant", content: "An earlier answer" }]);
  // Uploads stay in progress.
  vi.mocked(uploadDocument)
    .mockReset()
    .mockReturnValue(new Promise(() => {}));
});

describe("drawer", () => {
  const sidebar = () => document.getElementById(toggle().getAttribute("aria-controls")!)!;
  const toggle = () => screen.getByRole("button", { name: "Toggle documents and sessions", hidden: true });
  const conversation = () => screen.getByRole("region", { name: "Conversation", hidden: true });
  const backdrop = () => document.querySelector("[data-backdrop]");

  async function renderHome(size: "mobile" | "desktop" = "mobile") {
    const resize = stubViewport(size);
    const user = userEvent.setup();
    render(<Home />);
    await screen.findByText("a.pdf");
    return { user, resize };
  }

  it("makes the closed mobile drawer inert", async () => {
    await renderHome();

    expect(sidebar()).toHaveAttribute("inert");
    expect(toggle()).toHaveAttribute("aria-expanded", "false");
    expect(toggle().closest("[inert]")).toBeNull();
    expect(conversation().closest("[inert]")).toBeNull();
  });

  it("never makes the desktop sidebar inert", async () => {
    await renderHome("desktop");

    expect(document.querySelector("[inert]")).toBeNull();
  });

  it("moves focus inside when opened, and keeps the page behind out of reach", async () => {
    const { user } = await renderHome();

    await user.click(toggle());

    expect(sidebar()).not.toHaveAttribute("inert");
    expect(sidebar()).toContainElement(document.activeElement as HTMLElement);
    expect(toggle()).toHaveAttribute("aria-expanded", "true");
    expect(toggle().closest("[inert]")).not.toBeNull();
    expect(conversation().closest("[inert]")).not.toBeNull();
  });

  it("keeps Tab inside while open", async () => {
    const { user } = await renderHome();
    await user.click(toggle());
    const first = within(sidebar()).getByRole("button", { name: "Close" });
    expect(first).toHaveFocus();

    await user.tab({ shift: true });
    expect(button(/^b\.pdf/)).toHaveFocus();

    await user.tab();
    expect(first).toHaveFocus();
  });

  it("closes on Escape and returns focus to the toggle", async () => {
    const { user } = await renderHome();
    await user.click(toggle());

    await user.keyboard("{Escape}");

    expect(sidebar()).toHaveAttribute("inert");
    expect(toggle()).toHaveFocus();
    expect(toggle()).toHaveAttribute("aria-expanded", "false");
  });

  it("closes on a tap on the backdrop", async () => {
    const { user } = await renderHome();
    await user.click(toggle());

    await user.click(backdrop()!);

    expect(sidebar()).toHaveAttribute("inert");
    expect(backdrop()).toBeNull();
    expect(toggle()).toHaveFocus();
  });

  it("leaves nothing inert when the window grows, and stays closed when it shrinks again", async () => {
    const { user, resize } = await renderHome();
    await user.click(toggle());

    resize("desktop");
    expect(document.querySelector("[inert]")).toBeNull();
    expect(backdrop()).toBeNull();

    resize("mobile");
    expect(sidebar()).toHaveAttribute("inert");
    expect(backdrop()).toBeNull();
  });

  it("closes when a document or a session is selected, even the open one", async () => {
    const { user } = await renderHome();
    await user.click(toggle());
    await user.click(button(/^a\.pdf/));
    expect(sidebar()).toHaveAttribute("inert");
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("a.pdf");

    await user.click(toggle());
    await user.click(button(/^a\.pdf/));
    expect(sidebar()).toHaveAttribute("inert");
    expect(listSessions).toHaveBeenCalledTimes(1);

    await user.click(toggle());
    await user.click(button(/^Earlier chat/));
    expect(sidebar()).toHaveAttribute("inert");
    expect(screen.getByText("An earlier answer")).toBeInTheDocument();
  });

  it("stays open when files are chosen", async () => {
    const { user } = await renderHome();
    await user.click(toggle());

    await user.upload(document.querySelector<HTMLInputElement>('input[type="file"]')!, pdf("new.pdf"));

    expect(within(sidebar()).getByText("new.pdf")).toBeInTheDocument();
    expect(sidebar()).not.toHaveAttribute("inert");
  });

  it("hydrates the server's HTML on a small screen without a mismatch", async () => {
    stubViewport("mobile");
    const container = document.createElement("div");
    document.body.append(container);
    container.innerHTML = renderToString(<Home />);
    expect(container.querySelector("[inert]")).toBeNull();
    const onRecoverableError = vi.fn();
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

    let root!: ReturnType<typeof hydrateRoot>;
    await act(async () => {
      root = hydrateRoot(container, <Home />, { onRecoverableError });
    });

    expect(onRecoverableError).not.toHaveBeenCalled();
    expect(consoleError).not.toHaveBeenCalled();
    expect(container.querySelector("aside")).toHaveAttribute("inert");
    act(() => root.unmount());
    container.remove();
  });
});

describe("dropping files", () => {
  const files = (...dropped: File[]) => ({ dataTransfer: { types: ["Files"], files: dropped } });
  const text = { dataTransfer: { types: ["text/plain"], files: [] } };
  const overlay = () => screen.queryByText("Drop PDFs to upload");

  async function renderHome() {
    render(<Home />);
    await screen.findByText("a.pdf");
  }

  it("uploads dropped files and ignores dropped text", async () => {
    await renderHome();

    expect(fireEvent.dragOver(document.body, text)).toBe(true); // left to the browser
    expect(fireEvent.drop(document.body, text)).toBe(true);
    expect(uploadDocument).not.toHaveBeenCalled();

    const file = pdf("dropped.pdf");
    expect(fireEvent.dragOver(document.body, files())).toBe(false);
    // Not prevented, the browser would open the file in place of the page.
    await act(async () => {
      expect(fireEvent.drop(document.body, files(file, new File(["x"], "notes.txt")))).toBe(false);
    });

    expect(uploadDocument).toHaveBeenCalledExactlyOnceWith(file);
    expect(screen.getByText("dropped.pdf")).toBeInTheDocument();
    expect(button("Dismiss notes.txt")).toBeInTheDocument();
  });

  it("takes files while the library could not be loaded", async () => {
    vi.mocked(listDocuments).mockRejectedValue(new Error("503"));
    render(<Home />);
    await screen.findByRole("button", { name: "Try again" });

    await act(async () => {
      expect(fireEvent.drop(document.body, files(pdf("dropped.pdf")))).toBe(false);
    });

    expect(uploadDocument).toHaveBeenCalledOnce();
  });

  it("shows an overlay from the first file drag until the drop", async () => {
    await renderHome();
    fireEvent.dragEnter(document.body, text);
    fireEvent.dragOver(document.body, text);
    expect(overlay()).toBeNull();

    fireEvent.dragEnter(document.body, files());
    expect(overlay()!.closest("[aria-hidden]")).not.toBeNull();

    // Browsers enter the new element before they leave the old one.
    fireEvent.dragEnter(screen.getByText("a.pdf"), files());
    fireEvent.dragLeave(document.body, files());
    expect(overlay()).toBeInTheDocument();

    await act(async () => fireEvent.drop(document.body, files(pdf("dropped.pdf"))));
    expect(overlay()).toBeNull();
  });

  it("hides the overlay when the pointer leaves the window", async () => {
    await renderHome();
    fireEvent.dragEnter(document.body, files());

    fireEvent.dragLeave(document.body, files());

    expect(overlay()).toBeNull();
  });

  it("hides the overlay when a drag ends without telling the page", async () => {
    await renderHome();
    vi.useFakeTimers();
    try {
      fireEvent.dragEnter(document.body, files());
      act(() => vi.advanceTimersByTime(900));
      fireEvent.dragOver(document.body, files()); // repeated for as long as the drag lasts
      act(() => vi.advanceTimersByTime(900));
      expect(overlay()).toBeInTheDocument();

      act(() => vi.advanceTimersByTime(200));
      expect(overlay()).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("marks the drop as a copy", async () => {
    await renderHome();
    const event = createEvent.dragOver(document.body, files());

    fireEvent(document.body, event);

    expect((event as DragEvent).dataTransfer!.dropEffect).toBe("copy");
  });
});

describe("DocumentList", () => {
  type Props = Parameters<typeof DocumentList>[0];

  function setup(changes: Partial<Props> = {}) {
    const props: Props = {
      documents: [doc("a"), doc("b")],
      total: 2,
      status: "ready",
      uploads: [],
      activeId: "",
      onSelect: vi.fn(),
      onFiles: vi.fn(),
      onLoadMore: vi.fn(async () => {}),
      onRetry: vi.fn(async () => {}),
      onDismissUpload: vi.fn(),
      ...changes,
    };
    const user = userEvent.setup();
    const { rerender } = render(<DocumentList {...props} />);
    return {
      props,
      user,
      update: (next: Partial<Props>) => rerender(<DocumentList {...props} {...next} />),
    };
  }

  const failed: UploadTask = { id: "u1", fileName: "bad.pdf", status: "failed", message: "No text found" };

  it("shows an error with Try again when loading fails", async () => {
    const { user, props } = setup({ documents: [], total: 0, status: "error" });

    expect(screen.getByText("Couldn't load your documents")).toBeInTheDocument();
    expect(screen.queryByText("Upload a PDF")).not.toBeInTheDocument();

    await user.click(button("Try again"));
    expect(props.onRetry).toHaveBeenCalledOnce();
  });

  it("keeps the documents it has when loading fails", () => {
    setup({ status: "error" });

    expect(screen.getByText("Couldn't load your documents")).toBeInTheDocument();
    expect(button("Try again")).toBeInTheDocument();
    expect(button("a.pdf")).toBeInTheDocument();
  });

  it("shows that it is trying again, and keeps the focus on the button if that fails", async () => {
    const reply = deferred();
    const onRetry = vi.fn(() => reply.promise);
    const { user } = setup({ documents: [], total: 0, status: "error", onRetry });
    button("Try again").focus();

    await user.keyboard("{Enter}");
    expect(button("Loading…")).toHaveAttribute("aria-disabled", "true");
    await user.keyboard("{Enter}");
    expect(onRetry).toHaveBeenCalledOnce();

    await act(async () => reply.resolve());
    expect(button("Try again")).toHaveFocus();
  });

  it("moves focus to the first document when trying again works", async () => {
    const reply = deferred();
    const { user, update } = setup({ documents: [], total: 0, status: "error", onRetry: () => reply.promise });
    button("Try again").focus();
    await user.keyboard("{Enter}");

    update({ documents: [doc("a")], total: 1, status: "ready", onRetry: () => reply.promise });
    await act(async () => reply.resolve());

    expect(screen.queryByText("Couldn't load your documents")).not.toBeInTheDocument();
    expect(button("a.pdf")).toHaveFocus();
  });

  it.each<[string, Partial<Props>, boolean]>([
    ["ready", {}, true],
    ["loading", { status: "loading" }, false],
    ["failed", { status: "error" }, false],
    ["uploading", { uploads: [failed] }, false],
  ])("asks for an upload only when the library is ready and empty (%s)", (_, changes, asks) => {
    setup({ documents: [], total: 0, ...changes });

    expect(screen.queryAllByText("Upload a PDF")).toHaveLength(asks ? 1 : 0);
  });

  it("offers Load more only when documents remain", () => {
    const { update } = setup({ total: 3 });
    expect(button("Load more")).toBeInTheDocument();

    update({ total: 2 });
    expect(screen.queryByRole("button", { name: "Load more" })).not.toBeInTheDocument();
  });

  it("is busy while loading more, and keeps the focus when more remain", async () => {
    const reply = deferred();
    const onLoadMore = vi.fn(() => reply.promise);
    const { user, update } = setup({ total: 4, onLoadMore });
    button("Load more").focus();

    await user.keyboard("{Enter}");
    expect(button("Loading…")).toHaveAttribute("aria-disabled", "true");
    await user.keyboard("{Enter}");
    expect(onLoadMore).toHaveBeenCalledOnce();

    update({ documents: [doc("a"), doc("b"), doc("c")], total: 4, onLoadMore });
    await act(async () => reply.resolve());
    expect(button("Load more")).toHaveFocus();
  });

  it("moves focus to the first new document when nothing remains", async () => {
    const reply = deferred();
    const { user, update } = setup({ total: 4, onLoadMore: () => reply.promise });
    button("Load more").focus();
    await user.keyboard("{Enter}");

    // "new" was uploaded meanwhile, so it is not part of the page that was asked for.
    const documents = [doc("new"), doc("a"), doc("b"), doc("c"), doc("d")];
    update({ documents, total: 5, onLoadMore: () => reply.promise });
    await act(async () => reply.resolve());

    expect(button("c.pdf")).toHaveFocus();
  });

  it("does not take the focus from a user who moved on while more loaded", async () => {
    const reply = deferred();
    const { user, update } = setup({ total: 3, onLoadMore: () => reply.promise });
    await user.click(button("Load more"));
    button("a.pdf").focus();

    update({ documents: [doc("a"), doc("b"), doc("c")], total: 3, onLoadMore: () => reply.promise });
    await act(async () => reply.resolve());

    expect(button("a.pdf")).toHaveFocus();
  });

  it("marks the open document and gives its full name", async () => {
    const { user, props } = setup({ activeId: "b" });

    expect(button("b.pdf")).toHaveAttribute("aria-current", "true");
    expect(button("b.pdf")).toHaveAttribute("title", "b.pdf");
    expect(button("a.pdf")).not.toHaveAttribute("aria-current");

    await user.click(button("a.pdf"));
    expect(props.onSelect).toHaveBeenCalledWith("a");
  });

  it("shows each upload with its status and message, and dismisses only failed ones", async () => {
    const working: UploadTask = { id: "u2", fileName: "big.pdf", status: "processing", message: "Reading pages" };
    const { user, props } = setup({ uploads: [failed, working] });

    const [failedRow, workingRow] = within(screen.getByRole("list", { name: "Uploads" })).getAllByRole("listitem");
    expect(failedRow).toHaveTextContent(/bad\.pdf.*Failed.*No text found/);
    expect(workingRow).toHaveTextContent(/big\.pdf.*Processing….*Reading pages/);
    expect(within(workingRow).queryByRole("button")).not.toBeInTheDocument();

    await user.click(button("Dismiss bad.pdf"));
    expect(props.onDismissUpload).toHaveBeenCalledExactlyOnceWith("u1");
    expect(button("Upload")).toHaveFocus(); // the row, and the button in it, go away
  });

  it("accepts several files, and the same file twice", async () => {
    const { user, props } = setup();
    const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
    const file = pdf("a.pdf");

    await user.upload(input, [file, pdf("b.pdf")]);
    expect(vi.mocked(props.onFiles).mock.calls[0][0].map((f) => f.name)).toEqual(["a.pdf", "b.pdf"]);
    expect(input.value).toBe("");
    expect(input.files).toHaveLength(0);

    await user.upload(input, file);
    expect(props.onFiles).toHaveBeenCalledTimes(2);
  });
});

describe("Home", () => {
  it("says when more documents could not be loaded, and keeps the list", async () => {
    vi.mocked(listDocuments).mockResolvedValueOnce({ documents: [doc("a")], total: 2 });
    const user = userEvent.setup();
    render(<Home />);
    vi.mocked(listDocuments).mockRejectedValue(new ApiError("Down", 503));

    await user.click(await screen.findByRole("button", { name: "Load more" }));

    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't load more documents");
    expect(button("a.pdf")).toBeInTheDocument();
    expect(button("Load more")).toBeInTheDocument();
  });

  it("announces upload changes outside the drawer, which may be closed", async () => {
    stubViewport("mobile");
    vi.mocked(uploadDocument).mockRejectedValue(new ApiError("Storage is down", 503));
    render(<Home />);
    await screen.findByText("a.pdf");

    fireEvent.drop(document.body, { dataTransfer: { types: ["Files"], files: [pdf("new.pdf")] } });

    const announcement = await screen.findByText("new.pdf: Failed. Storage is down");
    expect(announcement.closest("[role=status]")).not.toBeNull();
    expect(announcement.closest("[inert]")).toBeNull();
  });

  it("announces the document that an upload opens", async () => {
    vi.mocked(uploadDocument).mockResolvedValue({ job_id: "", status: "completed", document_id: "a" });
    render(<Home />);
    await screen.findByText("a.pdf");

    fireEvent.drop(document.body, { dataTransfer: { types: ["Files"], files: [pdf("a.pdf")] } });

    await waitFor(() => expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("a.pdf"));
    expect(screen.getByText("a.pdf: Ready").closest("[role=status]")).not.toBeNull();
  });
});

describe("SessionList", () => {
  const sessions = [
    { session_id: "s1", title: "<b>First</b> **question**", message_count: 2 },
    { session_id: "s2", title: "Second", message_count: 1 },
  ];

  it("appears only when a document is open", () => {
    const props = { sessions: [], activeId: "", onOpen: vi.fn(), onNew: vi.fn() };
    const { rerender, container } = render(<SessionList {...props} hasDocument={false} />);
    expect(container).toBeEmptyDOMElement();

    rerender(<SessionList {...props} hasDocument />);
    expect(screen.getByRole("heading", { name: "Sessions" })).toBeInTheDocument();
  });

  it("marks the open session, shows titles as plain text and opens another", async () => {
    const onOpen = vi.fn();
    const user = userEvent.setup();
    render(<SessionList sessions={sessions} activeId="s1" hasDocument onOpen={onOpen} onNew={vi.fn()} />);

    expect(screen.getByText("<b>First</b> **question**").closest("button")).toHaveAttribute("aria-current", "true");
    expect(button(/^Second/)).not.toHaveAttribute("aria-current");

    await user.click(button(/^Second/));
    expect(onOpen).toHaveBeenCalledWith("s2");
  });
});
