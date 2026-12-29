import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { listDocuments, streamAnswer, uploadDocument } from "../../app/lib/api";

const WAKE_URL = "https://api.test/health";
const asleep = () => Response.json({ detail: "The server is waking up", wake_url: WAKE_URL }, { status: 503 });
const library = () => Response.json({ documents: [], total: 0 });

/** The proxy gives `replies` in turn, and then the last one again. The API itself answers with `wake`. */
function stubFetch(replies: (() => Response)[], wake: () => Promise<Response> = async () => new Response()) {
  let count = 0;
  const fetchMock = vi.fn((url: string, _init?: RequestInit) =>
    url === WAKE_URL ? wake() : Promise.resolve(replies[Math.min(count++, replies.length - 1)]()),
  );
  vi.stubGlobal("fetch", fetchMock);
  const calls = (match: (url: string) => boolean) => fetchMock.mock.calls.filter(([url]) => match(url));
  return { wakes: () => calls((url) => url === WAKE_URL), requests: () => calls((url) => url !== WAKE_URL) };
}

describe("a sleeping API", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("is woken by the browser itself, and then asked again", async () => {
    let answer!: (response: Response) => void;
    const { wakes, requests } = stubFetch([asleep, library], () => new Promise((resolve) => (answer = resolve)));

    const result = listDocuments();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(wakes()).toHaveLength(1);
    expect(wakes()[0][1]).toMatchObject({ mode: "no-cors", cache: "no-store" });
    expect(requests()).toHaveLength(1);

    answer(new Response());
    await expect(result).resolves.toEqual({ documents: [], total: 0 });
    expect(requests()).toHaveLength(2);
  });

  it("is woken once for requests made together", async () => {
    const { wakes } = stubFetch([asleep, asleep, library]);

    const results = Promise.all([listDocuments(), listDocuments()]);
    await vi.advanceTimersByTimeAsync(5_000);

    await results;
    expect(wakes()).toHaveLength(1);
  });

  it("is not asked again at once when waking it fails", async () => {
    const { requests } = stubFetch([asleep, library], () => Promise.reject(new TypeError("Failed to fetch")));

    const result = listDocuments();
    await vi.advanceTimersByTimeAsync(4_900);
    expect(requests()).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(100);
    await expect(result).resolves.toBeDefined();
  });

  it("is given up on after two minutes", async () => {
    const { requests } = stubFetch([asleep]);

    const result = expect(listDocuments()).rejects.toMatchObject({ status: 503, message: "The server is waking up" });
    await vi.advanceTimersByTimeAsync(130_000);
    await result;

    const { length } = requests();
    expect(length).toBeGreaterThan(2);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(requests()).toHaveLength(length);
  });

  it("gets the whole upload again", async () => {
    const { requests } = stubFetch([asleep, () => Response.json({ job_id: "j", status: "pending" })]);

    const result = uploadDocument(new File(["x"], "a.pdf"));
    await vi.advanceTimersByTimeAsync(5_000);

    await expect(result).resolves.toMatchObject({ job_id: "j" });
    expect((requests()[1][1]!.body as FormData).get("file")).toMatchObject({ name: "a.pdf" });
  });

  it("does not keep a stopped question waiting", async () => {
    const { requests } = stubFetch([asleep], () => new Promise(() => {}));
    const controller = new AbortController();

    const result = expect(
      streamAnswer({ message: "Why?", documentId: "d", signal: controller.signal, onDelta: () => {} }),
    ).rejects.toMatchObject({ name: "AbortError" });
    await vi.advanceTimersByTimeAsync(1_000);
    controller.abort();
    await result;

    expect(requests()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(100_000); // the wake-up is shared: let it end
  });

  it("is not what an ordinary 503 or 429 means", async () => {
    for (const status of [503, 429]) {
      const { wakes, requests } = stubFetch([() => Response.json({ detail: "No" }, { status })]);
      await expect(listDocuments()).rejects.toMatchObject({ status });
      expect(wakes()).toHaveLength(0);
      expect(requests()).toHaveLength(1);
    }
  });
});
