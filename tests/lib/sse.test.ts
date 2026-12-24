import { describe, expect, it, vi } from "vitest";
import { ApiError, streamAnswer } from "~/lib/api";
import { readSse } from "~/lib/sse";

const encoder = new TextEncoder();

/** A stream of the given chunks; it stays open unless `close` is true. */
function streamOf(chunks: (string | Uint8Array)[], { close = true, onCancel = () => {} } = {}) {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(typeof chunk === "string" ? encoder.encode(chunk) : chunk);
      }
      if (close) controller.close();
    },
    cancel: onCancel,
  });
}

async function collect(stream: ReadableStream<Uint8Array>) {
  const events = [];
  for await (const event of readSse(stream)) events.push(event);
  return events;
}

describe("readSse", () => {
  it("parses events split across network chunks", async () => {
    const bytes = encoder.encode(
      'event: delta\r\ndata: {"text":"é"}\r\n\r\n: ping\n\nevent: done\ndata: {}\n\n',
    );

    const events = await collect(streamOf([...bytes].map((byte) => Uint8Array.of(byte))));

    expect(events).toEqual([
      { event: "delta", data: '{"text":"é"}' },
      { event: "done", data: "{}" },
    ]);
  });

  it("joins several data lines with a newline", async () => {
    await expect(collect(streamOf(["data: one\ndata:two\n\n"]))).resolves.toEqual([
      { event: "message", data: "one\ntwo" },
    ]);
  });

  it("discards a final event that has no trailing blank line", async () => {
    await expect(collect(streamOf(["data: a\n\nevent: done\ndata: {}\n"]))).resolves.toEqual([
      { event: "message", data: "a" },
    ]);
  });

  it("cancels the stream when the consumer stops early", async () => {
    const onCancel = vi.fn();
    const stream = streamOf(["data: a\n\ndata: b\n\n"], { close: false, onCancel });

    for await (const _ of readSse(stream)) break;

    expect(onCancel).toHaveBeenCalled();
  });
});

const delta = 'event: delta\ndata: {"text":"Hel"}\n\n';

function stubStream(stream: ReadableStream<Uint8Array>) {
  const fetchMock = vi
    .fn()
    .mockResolvedValue(new Response(stream, { headers: { "content-type": "text/event-stream" } }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function ask({ signal = new AbortController().signal, onDelta = (_: string) => {} } = {}) {
  return streamAnswer({ message: "q", documentId: "d", sessionId: "s", signal, onDelta });
}

describe("streamAnswer", () => {
  it("reports deltas and resolves on done without waiting for the stream to close", async () => {
    const result = { answer: "Hel", session_id: "s", sources: [{ page: 2, excerpt: "x" }] };
    const onCancel = vi.fn();
    const fetchMock = stubStream(
      streamOf([delta, `event: done\ndata: ${JSON.stringify(result)}\n\n`], { close: false, onCancel }),
    );
    const onDelta = vi.fn();
    const { signal } = new AbortController();

    await expect(ask({ signal, onDelta })).resolves.toEqual(result);

    expect(onDelta.mock.calls).toEqual([["Hel"]]);
    expect(onCancel).toHaveBeenCalled();
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/ask/stream");
    expect(init.method).toBe("POST");
    expect(init.signal).toBe(signal);
    expect(JSON.parse(init.body)).toEqual({ message: "q", document_id: "d", session_id: "s" });
  });

  it("rejects when the stream ends without done", async () => {
    stubStream(streamOf([delta]));
    const onDelta = vi.fn();

    const request = ask({ onDelta });

    await expect(request).rejects.toBeInstanceOf(ApiError);
    await expect(request).rejects.toMatchObject({ message: "The answer was interrupted." });
    expect(onDelta).toHaveBeenCalledWith("Hel");
  });

  it("rejects as interrupted when the connection breaks", async () => {
    stubStream(
      new ReadableStream({
        start(controller) {
          controller.error(new TypeError("network error"));
        },
      }),
    );

    const request = ask();

    await expect(request).rejects.toBeInstanceOf(ApiError);
    await expect(request).rejects.toMatchObject({ message: "The answer was interrupted." });
  });

  it.each(["event: delta\ndata: {oops\n\n", "event: delta\ndata: {}\n\n", "event: done\ndata: null\n\n", "event: error\ndata: {}\n\n"])(
    "rejects a malformed payload: %j",
    async (chunk) => {
      stubStream(streamOf([chunk]));

      await expect(ask()).rejects.toMatchObject({ message: "The answer was interrupted." });
    },
  );

  it("rejects with the server's detail on an error event", async () => {
    stubStream(streamOf(['event: error\ndata: {"detail":"Search is down"}\n\n']));

    const request = ask();

    await expect(request).rejects.toBeInstanceOf(ApiError);
    await expect(request).rejects.toMatchObject({ status: 502, message: "Search is down" });
  });

  it("rejects with the server's detail on a non-2xx reply", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response('{"detail":"Document not found"}', { status: 400 })),
    );

    await expect(ask()).rejects.toMatchObject({ status: 400, message: "Document not found" });
  });

  it("rejects with AbortError when stopped mid-stream, and reports no further deltas", async () => {
    stubStream(streamOf([delta + delta], { close: false }));
    const controller = new AbortController();
    const onDelta = vi.fn(() => controller.abort());

    await expect(ask({ signal: controller.signal, onDelta })).rejects.toMatchObject({ name: "AbortError" });

    expect(onDelta).toHaveBeenCalledTimes(1);
  });

  it("rethrows an error of the onDelta callback as itself", async () => {
    stubStream(streamOf([delta], { close: false }));
    const bug = new Error("bug in the page");
    const onDelta = () => {
      throw bug;
    };

    await expect(ask({ onDelta })).rejects.toBe(bug);
  });

  it("rejects with AbortError when the aborted read fails", async () => {
    const controller = new AbortController();
    stubStream(
      new ReadableStream({
        pull(stream) {
          controller.abort();
          stream.error(controller.signal.reason);
        },
      }),
    );

    await expect(ask({ signal: controller.signal })).rejects.toMatchObject({ name: "AbortError" });
  });
});
