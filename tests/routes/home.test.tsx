import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { createElement, StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ApiError,
  getSessionMessages,
  getUploadStatus,
  listDocuments,
  listSessions,
  streamAnswer,
  uploadDocument,
} from "../../app/lib/api";
import Home from "../../app/routes/home";
import { stubViewport } from "../viewport";

vi.mock("../../app/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../app/lib/api")>()),
  listDocuments: vi.fn(),
  listSessions: vi.fn(),
  getSessionMessages: vi.fn(),
  streamAnswer: vi.fn(),
  uploadDocument: vi.fn(),
  getUploadStatus: vi.fn(),
}));

const doc = (id: string) => ({ document_id: id, file_name: `${id}.pdf`, uploaded_at: "" });
const library = (...ids: string[]) => ({ documents: ids.map(doc), total: ids.length });
const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
// Not the announcement for screen readers, which has the same words.
const toast = (text: string) => screen.getByText(text, { ignore: "[role=log] *" });
const heading = () => screen.getByRole("heading", { level: 1 }).textContent;

async function renderHome() {
  const view = render(createElement(Home));
  await advance(0);
  return view;
}

async function upload(container: HTMLElement, ...names: string[]) {
  const input = container.querySelector('input[type="file"]')!;
  const files = names.map((name) => new File(["x"], name, { type: "application/pdf" }));
  await act(async () => {
    fireEvent.change(input, { target: { files } });
  });
}

describe("Home", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    stubViewport("desktop");
    vi.mocked(listDocuments).mockReset().mockResolvedValue(library("old"));
    vi.mocked(listSessions).mockReset().mockResolvedValue([]);
    vi.mocked(getSessionMessages).mockReset().mockResolvedValue([{ role: "assistant", content: "An earlier answer" }]);
    vi.mocked(streamAnswer).mockReset();
    vi.mocked(uploadDocument)
      .mockReset()
      .mockImplementation(async (file) => ({
        job_id: `job-${file.name}`,
        status: "pending",
        document_id: file.name.replace(".pdf", ""),
      }));
    vi.mocked(getUploadStatus).mockReset().mockResolvedValue({ job_id: "j", status: "completed" });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("selects only the first upload to finish when nothing is selected", async () => {
    const { container } = await renderHome();
    vi.mocked(listDocuments).mockResolvedValue(library("b", "a", "old"));

    await upload(container, "a.pdf", "b.pdf");
    await advance(1500);

    expect(heading()).toBe("a.pdf");
    expect(toast("b.pdf is ready")).toBeInTheDocument();
    expect(listSessions).toHaveBeenCalledWith("a");
  });

  it("leaves the user in the conversation they are reading", async () => {
    localStorage.setItem("docuquery.documentId", "old");
    vi.mocked(listSessions).mockResolvedValue([{ session_id: "s1", title: "Earlier chat", message_count: 1 }]);
    const { container } = await renderHome();
    await act(async () => {
      fireEvent.click(screen.getByText("Earlier chat"));
    });
    vi.mocked(listDocuments).mockResolvedValue(library("a", "old"));

    await upload(container, "a.pdf");
    await advance(1500);

    expect(heading()).toBe("old.pdf");
    expect(screen.getByText("An earlier answer")).toBeInTheDocument();
    expect(toast("a.pdf is ready")).toBeInTheDocument();
  });

  it("names the uploaded file even when its document is not listed", async () => {
    localStorage.setItem("docuquery.documentId", "old");
    vi.mocked(uploadDocument).mockResolvedValue({ job_id: "", status: "completed", document_id: "ancient" });
    const { container } = await renderHome();

    await upload(container, "report.pdf");
    await advance(0);

    expect(toast("report.pdf is ready")).toBeInTheDocument();
    expect(heading()).toBe("old.pdf");
  });

  it("only announces a ready document whose row could not be loaded", async () => {
    const { container } = await renderHome();
    vi.mocked(listDocuments).mockRejectedValue(new Error("503"));

    await upload(container, "a.pdf");
    await advance(1500);

    expect(toast("a.pdf is ready")).toBeInTheDocument();
    expect(heading()).toBe("No document selected");
    expect(localStorage.getItem("docuquery.documentId")).toBeNull();
  });

  it("forgets a saved document that is no longer listed", async () => {
    localStorage.setItem("docuquery.documentId", "gone");
    localStorage.setItem("docuquery.sessionId", "s1");
    const notFound = new ApiError("Document not found", 404);
    vi.mocked(listSessions).mockRejectedValue(notFound);
    vi.mocked(getSessionMessages).mockRejectedValue(notFound);

    await renderHome();

    expect(localStorage.getItem("docuquery.documentId")).toBeNull();
    expect(localStorage.getItem("docuquery.sessionId")).toBeNull();
    expect(screen.queryByText("Document not found")).not.toBeInTheDocument();
  });

  it("forgets a saved document that is gone even when some pages are not loaded", async () => {
    localStorage.setItem("docuquery.documentId", "gone");
    vi.mocked(listDocuments).mockResolvedValue({ ...library("old"), total: 2 });
    vi.mocked(listSessions).mockRejectedValue(new ApiError("Document not found", 404));

    await renderHome();

    expect(heading()).toBe("No document selected");
    expect(localStorage.getItem("docuquery.documentId")).toBeNull();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("selects a finished upload when the saved document turns out to be gone", async () => {
    localStorage.setItem("docuquery.documentId", "gone");
    vi.mocked(listDocuments).mockRejectedValue(new Error("503"));
    const { container } = await renderHome();
    vi.mocked(listDocuments).mockResolvedValue(library("b", "a", "old"));

    await upload(container, "a.pdf", "b.pdf");
    await advance(1500);

    expect(heading()).toBe("a.pdf");
    expect(localStorage.getItem("docuquery.documentId")).toBe("a");
    expect(toast("b.pdf is ready")).toBeInTheDocument();
  });

  it("keeps a saved document that may be on a page not loaded yet", async () => {
    localStorage.setItem("docuquery.documentId", "ancient");
    localStorage.setItem("docuquery.sessionId", "s1");
    vi.mocked(listDocuments).mockResolvedValue({ ...library("old"), total: 2 });
    const { container } = await renderHome();

    expect(screen.getByText("An earlier answer")).toBeInTheDocument();
    expect(screen.getByRole("textbox")).toBeEnabled();

    vi.mocked(listDocuments).mockResolvedValue({ ...library("a", "old"), total: 3 });
    await upload(container, "a.pdf");
    await advance(1500);

    expect(toast("a.pdf is ready")).toBeInTheDocument();
    expect(localStorage.getItem("docuquery.documentId")).toBe("ancient");
  });

  it.each(["- ".repeat(1000) + "a", ">".repeat(3000) + "a"])(
    "restores a conversation with an answer nested too deeply to format",
    async (content) => {
      localStorage.setItem("docuquery.documentId", "old");
      localStorage.setItem("docuquery.sessionId", "s1");
      vi.mocked(getSessionMessages).mockResolvedValue([
        { role: "assistant", content: "An **earlier** answer" },
        { role: "assistant", content },
      ]);

      await renderHome();

      expect(screen.getByText(content)).toBeInTheDocument();
      expect(screen.getByText("earlier").tagName).toBe("STRONG");
      expect(screen.getByRole("textbox")).toBeEnabled();
    },
  );

  it("restores the saved conversation in StrictMode", async () => {
    localStorage.setItem("docuquery.documentId", "old");
    localStorage.setItem("docuquery.sessionId", "s1");

    render(createElement(StrictMode, null, createElement(Home)));
    await advance(0);

    expect(localStorage.getItem("docuquery.documentId")).toBe("old");
    expect(localStorage.getItem("docuquery.sessionId")).toBe("s1");
    expect(screen.getByText("An earlier answer")).toBeInTheDocument();
  });

  it("says why the saved conversation could not be loaded", async () => {
    localStorage.setItem("docuquery.documentId", "old");
    localStorage.setItem("docuquery.sessionId", "s1");
    vi.mocked(getSessionMessages).mockRejectedValue(new ApiError("Storage is down", 503));

    await renderHome();

    expect(screen.getByText("Storage is down")).toBeInTheDocument();
  });

  it("has one New chat button", async () => {
    localStorage.setItem("docuquery.documentId", "old");

    await renderHome();

    expect(screen.getAllByRole("button", { name: "New chat" })).toHaveLength(1);
  });

  it("streams an answer that can be stopped and retried", async () => {
    localStorage.setItem("docuquery.documentId", "old");
    vi.mocked(streamAnswer).mockImplementation(
      ({ signal, onDelta }) =>
        new Promise((_, reject) => {
          onDelta("Hel");
          signal.addEventListener("abort", () => reject(signal.reason));
        }),
    );
    await renderHome();
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Why?" } });

    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(screen.getByRole("textbox")).toHaveValue("");
    expect(screen.getByText("Hel")).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    });
    expect(screen.getByText("Hel")).toBeInTheDocument();
    expect(screen.getByText("Stopped")).toBeInTheDocument();

    vi.mocked(streamAnswer).mockRejectedValue(new ApiError("Model is busy", 502));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    });

    expect(screen.getAllByText("Why?")).toHaveLength(1);
    expect(screen.queryByText("Stopped")).not.toBeInTheDocument();
    // It is announced outside the conversation too.
    const conversation = screen.getByRole("region", { name: "Conversation" });
    expect(within(conversation).getByText("Model is busy")).toBeInTheDocument();
  });

  it("keeps the draft until the user switches document", async () => {
    localStorage.setItem("docuquery.documentId", "old");
    vi.mocked(listDocuments).mockResolvedValue(library("other", "old"));
    vi.mocked(streamAnswer).mockRejectedValue(new ApiError("Model is busy", 502));
    await renderHome();
    const box = () => screen.getByRole("textbox");
    fireEvent.change(box(), { target: { value: "Why?" } });
    fireEvent.keyDown(box(), { key: "Enter" });
    fireEvent.change(box(), { target: { value: "Next" } });
    await advance(0);
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
    expect(box()).toHaveValue("Next");

    await act(async () => {
      fireEvent.click(screen.getByText("other.pdf"));
    });

    expect(box()).toHaveValue("");
  });

  it("does not ask for an upload while the open document is not listed", async () => {
    localStorage.setItem("docuquery.documentId", "ancient");
    vi.mocked(listDocuments).mockResolvedValue({ ...library("old"), total: 2 });

    await renderHome();

    expect(screen.queryByText(/Upload a PDF/)).not.toBeInTheDocument();
    expect(screen.getByText("Ask about this document")).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Ask a question about this document" })).toBeEnabled();
  });

  it("says when the library could not be loaded", async () => {
    vi.mocked(listDocuments).mockRejectedValue(new Error("503"));

    await renderHome();

    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't load your documents");
    expect(screen.getByText("Offline")).toBeInTheDocument();
  });

  it("says that the server is waking up while the first load takes long", async () => {
    let load!: (value: ReturnType<typeof library>) => void;
    vi.mocked(listDocuments).mockReturnValue(new Promise((resolve) => (load = resolve)));
    await renderHome();
    await advance(2900);
    expect(screen.queryByText(/Waking up the server/)).not.toBeInTheDocument();

    await advance(100);
    expect(screen.getByText(/Waking up the server/).closest("[role=status]")).toBeInTheDocument();
    expect(screen.getByText("Waking up")).toBeInTheDocument();

    await act(async () => load(library("old")));
    expect(screen.queryByText(/Waking up/)).not.toBeInTheDocument();
    expect(screen.getByText("Connected")).toBeInTheDocument();
  });

  it("no longer says that the server is waking up once loading has failed", async () => {
    let fail!: (error: Error) => void;
    vi.mocked(listDocuments).mockReturnValue(new Promise((_, reject) => (fail = reject)));
    await renderHome();
    await advance(3000);
    expect(screen.getByText("Waking up")).toBeInTheDocument();

    await act(async () => fail(new ApiError("The server is still waking up", 503)));

    expect(screen.queryByText(/Waking up/)).not.toBeInTheDocument();
    expect(screen.getByText("Offline")).toBeInTheDocument();
  });

  it("is not offline when the server is only too busy to list the documents", async () => {
    vi.mocked(listDocuments).mockRejectedValue(new ApiError("Too many requests", 429));

    await renderHome();

    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't load your documents");
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
    expect(screen.queryByText("Offline")).not.toBeInTheDocument();
    expect(screen.getByText("Connected")).toHaveClass("text-green-800");
  });

  it("keeps another error on screen when the refresh after an upload fails", async () => {
    localStorage.setItem("docuquery.documentId", "old");
    vi.mocked(listSessions).mockResolvedValue([{ session_id: "s1", title: "Earlier chat", message_count: 1 }]);
    vi.mocked(getSessionMessages).mockRejectedValue(new ApiError("Storage is down", 503));
    const { container } = await renderHome();
    vi.mocked(listDocuments).mockRejectedValue(new Error("503"));
    await upload(container, "a.pdf");
    await advance(1000);
    await act(async () => {
      fireEvent.click(screen.getByText("Earlier chat"));
    });

    await advance(500);

    expect(screen.getByRole("alert")).toHaveTextContent("Storage is down");
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
    await advance(3500);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument(); // it was not kept for longer either
  });

  it("says that the refresh after an upload failed when no other error is showing", async () => {
    const { container } = await renderHome();
    vi.mocked(listDocuments).mockRejectedValue(new Error("503"));

    await upload(container, "a.pdf");
    await advance(1500);

    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't load your documents");
  });

  it("says when the first load fails even while another error is showing", async () => {
    localStorage.setItem("docuquery.documentId", "old");
    vi.mocked(listSessions).mockRejectedValue(new ApiError("Storage is down", 503));
    let fail!: (error: Error) => void;
    vi.mocked(listDocuments).mockReturnValue(new Promise((_, reject) => (fail = reject)));
    await renderHome();
    expect(screen.getByRole("alert")).toHaveTextContent("Storage is down");

    await act(async () => fail(new Error("503")));

    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't load your documents");
  });

  it("shows why an upload failed", async () => {
    const { container } = await renderHome();

    await upload(container, "notes.txt");

    expect(screen.getByText("notes.txt")).toBeInTheDocument();
    expect(screen.getByText("Only PDF files are supported")).toBeInTheDocument();
  });
});
