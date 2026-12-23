import { act, renderHook } from "@testing-library/react";
import { createElement, StrictMode, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useUploads } from "../../app/hooks/useUploads";
import { ApiError, getUploadStatus, uploadDocument, type UploadJob } from "../../app/lib/api";

vi.mock("../../app/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../app/lib/api")>()),
  uploadDocument: vi.fn(),
  getUploadStatus: vi.fn(),
}));

const upload = vi.mocked(uploadDocument);
const poll = vi.mocked(getUploadStatus);

const pdf = (name = "a.pdf") => new File(["x"], name, { type: "application/pdf" });
const job = (status: UploadJob["status"], message?: string): UploadJob => ({ job_id: "j1", status, message });
const accepted = (id = "d1") => ({ job_id: `job-${id}`, status: "pending" as const, document_id: id });
const busy = new ApiError("Too many requests", 429);

const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

function setup(options: { wrapper?: (props: { children: ReactNode }) => ReactNode } = {}) {
  const onReady = vi.fn();
  const hook = renderHook(() => useUploads({ onReady }), options);
  const start = (...files: File[]) => act(() => hook.result.current.uploadFiles(files));
  return { ...hook, onReady, start };
}

describe("useUploads", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    upload.mockReset().mockResolvedValue(accepted());
    poll.mockReset().mockResolvedValue(job("processing"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("polls every 1.5 s five times, then every 4 s", async () => {
    const { start } = setup();
    await start(pdf());

    await advance(1499);
    expect(poll).toHaveBeenCalledTimes(0);
    await advance(1);
    expect(poll).toHaveBeenCalledTimes(1);
    await advance(6000);
    expect(poll).toHaveBeenCalledTimes(5);
    await advance(3999);
    expect(poll).toHaveBeenCalledTimes(5);
    await advance(1);
    expect(poll).toHaveBeenCalledTimes(6);
    expect(poll).toHaveBeenLastCalledWith("job-d1");
  });

  it.each([
    ["a 429", busy],
    ["a 503", new ApiError("Storage unavailable", 503)],
    ["a network error", new TypeError("Failed to fetch")],
  ])("keeps polling after %s", async (_name, error) => {
    poll.mockRejectedValueOnce(error).mockResolvedValue(job("completed"));
    const { result, onReady, start } = setup();
    await start(pdf());

    await advance(30_000);

    expect(onReady).toHaveBeenCalledTimes(1);
    expect(onReady).toHaveBeenCalledWith("d1", "a.pdf");
    expect(result.current.uploads).toEqual([]);
    expect(poll).toHaveBeenCalledTimes(2);
  });

  it("gives up after 10 consecutive failures", async () => {
    poll.mockRejectedValue(busy);
    const { result, start } = setup();
    await start(pdf());

    await advance(120_000);

    expect(poll).toHaveBeenCalledTimes(10);
    expect(result.current.uploads).toMatchObject([
      { status: "failed", message: "Could not check progress. Refresh to see if the document is ready." },
    ]);
  });

  it("counts failures from zero after a successful poll", async () => {
    for (let i = 0; i < 9; i++) poll.mockRejectedValueOnce(busy);
    poll.mockResolvedValueOnce(job("processing"));
    for (let i = 0; i < 9; i++) poll.mockRejectedValueOnce(busy);
    poll.mockResolvedValue(job("completed"));
    const { onReady, start } = setup();
    await start(pdf());

    await advance(120_000);

    expect(onReady).toHaveBeenCalledTimes(1);
  });

  it.each([
    [404, "Job not found", "This upload is no longer being tracked."],
    [401, "Invalid API key", "Invalid API key"],
  ])("fails at once on a %i", async (status, detail, message) => {
    poll.mockRejectedValue(new ApiError(detail, status));
    const { result, start } = setup();
    await start(pdf());

    await advance(30_000);

    expect(poll).toHaveBeenCalledTimes(1);
    expect(result.current.uploads).toMatchObject([{ status: "failed", message }]);
  });

  it.each([
    ["Scanned PDF has no text", "Scanned PDF has no text"],
    [undefined, "Processing failed. Please try uploading the document again."],
  ])("shows why a job failed (%s)", async (reported, shown) => {
    poll.mockResolvedValue(job("failed", reported));
    const { result, onReady, start } = setup();
    await start(pdf());

    await advance(30_000);

    expect(poll).toHaveBeenCalledTimes(1);
    expect(onReady).not.toHaveBeenCalled();
    expect(result.current.uploads).toMatchObject([{ status: "failed", message: shown }]);
  });

  it("finishes an already processed upload without polling", async () => {
    upload.mockResolvedValue({ job_id: "", status: "completed", document_id: "d9" });
    const { result, onReady, start } = setup();

    await start(pdf());
    await advance(30_000);

    expect(onReady).toHaveBeenCalledTimes(1);
    expect(onReady).toHaveBeenCalledWith("d9", "a.pdf");
    expect(poll).not.toHaveBeenCalled();
    expect(result.current.uploads).toEqual([]);
  });

  it("rejects non-PDF and oversized files without uploading", async () => {
    const big = pdf("big.pdf");
    Object.defineProperty(big, "size", { value: 25 * 1024 * 1024 + 1 });
    const { result, start } = setup();

    await start(new File(["x"], "notes.txt"), big);

    expect(upload).not.toHaveBeenCalled();
    expect(result.current.uploads).toMatchObject([
      { fileName: "notes.txt", status: "failed", message: "Only PDF files are supported" },
      { fileName: "big.pdf", status: "failed", message: "File too large. Maximum size is 25 MB" },
    ]);
  });

  it("accepts a file of exactly 25 MB with an upper-case extension", async () => {
    const limit = pdf("LIMIT.PDF");
    Object.defineProperty(limit, "size", { value: 25 * 1024 * 1024 });
    const { start } = setup();

    await start(limit);

    expect(upload).toHaveBeenCalledWith(limit);
  });

  it("tells a file that waits from one being sent and one the server has queued", async () => {
    let accept!: () => void;
    upload
      .mockReturnValueOnce(
        new Promise((resolve) => {
          accept = () => resolve({ ...accepted("d1"), message: "Document accepted for processing" });
        }),
      )
      .mockReturnValue(new Promise(() => {}));
    poll.mockResolvedValue(job("processing", "Queued for processing"));
    const { result } = setup();
    const shown = () => result.current.uploads.map((t) => [t.fileName, t.status, t.message]);

    act(() => void result.current.uploadFiles([pdf("1.pdf"), pdf("2.pdf")]));
    expect(shown()).toEqual([
      ["1.pdf", "uploading", undefined],
      ["2.pdf", "waiting", undefined],
    ]);

    await act(async () => accept());
    expect(shown()).toEqual([
      ["1.pdf", "pending", undefined],
      ["2.pdf", "uploading", undefined],
    ]);

    await advance(1500);
    expect(shown()[0]).toEqual(["1.pdf", "processing", undefined]);
  });

  it("sends a file at once when nothing is ahead of it", async () => {
    upload.mockRejectedValueOnce(new ApiError("Down", 503)).mockReturnValue(new Promise(() => {}));
    const { result, start } = setup();
    await start(new File(["x"], "notes.txt"), pdf("1.pdf"));

    act(() => void result.current.uploadFiles([pdf("2.pdf")]));

    expect(result.current.uploads[0]).toMatchObject({ fileName: "2.pdf", status: "uploading" });
  });

  it("uploads several files and reports each one", async () => {
    upload
      .mockRejectedValueOnce(new ApiError("Rate limit exceeded", 429))
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce(accepted("d3"))
      .mockResolvedValueOnce(accepted("d4"));
    poll.mockImplementation(async (jobId) => job(jobId === "job-d3" ? "completed" : "processing"));
    const { result, onReady, start } = setup();

    await start(pdf("1.pdf"), pdf("2.pdf"), pdf("3.pdf"), pdf("4.pdf"));
    expect(result.current.uploads).toMatchObject([
      { fileName: "1.pdf", status: "failed", message: "Rate limit exceeded" },
      { fileName: "2.pdf", status: "failed", message: "Could not reach the server. Please try again." },
      { fileName: "3.pdf", status: "pending" },
      { fileName: "4.pdf", status: "pending" },
    ]);
    const before = result.current.uploads.map((t) => t.id);
    expect(new Set(before).size).toBe(4);

    await advance(1500);

    expect(onReady.mock.calls).toEqual([["d3", "3.pdf"]]);
    expect(result.current.uploads.map((t) => [t.id, t.status])).toEqual([
      [before[0], "failed"],
      [before[1], "failed"],
      [before[3], "processing"],
    ]);
  });

  it.each([
    ["nothing", null],
    ["text", "<html>"],
    ["no status", {}],
  ])("fails an upload answered with %s and goes on to the next", async (_name, reply) => {
    upload.mockResolvedValueOnce(reply as never).mockResolvedValueOnce(accepted("d2"));
    const { result, start } = setup();

    await start(pdf("1.pdf"), pdf("2.pdf"));

    expect(upload).toHaveBeenCalledTimes(2);
    expect(result.current.uploads).toMatchObject([
      { fileName: "1.pdf", status: "failed", message: "Upload failed. Please try again." },
      { fileName: "2.pdf", status: "pending" },
    ]);
  });

  it("keeps the queue going if onReady throws", async () => {
    upload
      .mockResolvedValueOnce({ job_id: "", status: "completed", document_id: "d1" })
      .mockResolvedValueOnce(accepted("d2"));
    const { onReady, start } = setup();
    onReady.mockImplementationOnce(() => {
      throw new Error("boom");
    });

    await start(pdf("1.pdf"), pdf("2.pdf"));

    expect(upload).toHaveBeenCalledTimes(2);
  });

  it("uploads one file at a time, including files added meanwhile", async () => {
    let finish!: () => void;
    upload.mockImplementationOnce(
      () => new Promise((resolve) => (finish = () => resolve(accepted()))),
    );
    const { result } = setup();

    let all!: Promise<unknown>;
    await act(async () => {
      all = Promise.all([
        result.current.uploadFiles([pdf("1.pdf"), pdf("2.pdf")]),
        result.current.uploadFiles([pdf("3.pdf")]),
      ]);
    });
    expect(upload).toHaveBeenCalledTimes(1);
    expect(result.current.uploads).toHaveLength(3);

    await act(async () => {
      finish();
      await all;
    });
    expect(upload.mock.calls.map(([file]) => file.name)).toEqual(["1.pdf", "2.pdf", "3.pdf"]);
  });

  it("stops polling after unmount", async () => {
    const { start, unmount } = setup();
    await start(pdf());
    await advance(1500);

    unmount();
    await advance(30_000);

    expect(poll).toHaveBeenCalledTimes(1);
  });

  it("ignores a poll answered after unmount", async () => {
    let answer!: (value: UploadJob) => void;
    poll.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    const { onReady, start, unmount } = setup();
    await start(pdf());
    await advance(1500);

    unmount();
    await act(async () => answer(job("completed")));

    expect(onReady).not.toHaveBeenCalled();
  });

  it("ignores a poll answered after dismissal", async () => {
    let answer!: (value: UploadJob) => void;
    poll.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    const { result, onReady, start } = setup();
    await start(pdf());
    await advance(1500);

    act(() => result.current.dismiss(result.current.uploads[0].id));
    await act(async () => answer(job("completed")));
    await advance(30_000);

    expect(result.current.uploads).toEqual([]);
    expect(onReady).not.toHaveBeenCalled();
    expect(poll).toHaveBeenCalledTimes(1);
  });

  it("polls under StrictMode", async () => {
    poll.mockResolvedValue(job("completed"));
    const { onReady, start } = setup({
      wrapper: ({ children }) => createElement(StrictMode, null, children),
    });
    await start(pdf());

    await advance(1500);

    expect(onReady).toHaveBeenCalledTimes(1);
  });
});
