import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useDocuments } from "../../app/hooks/useDocuments";
import { ApiError, listDocuments, type DocumentMeta } from "../../app/lib/api";

vi.mock("../../app/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../app/lib/api")>()),
  listDocuments: vi.fn(),
}));

const list = vi.mocked(listDocuments);

const doc = (id: string): DocumentMeta => ({ document_id: id, file_name: `${id}.pdf`, uploaded_at: "" });
const page = (ids: string[], total = ids.length) => ({ documents: ids.map(doc), total });
const ids = (docs: DocumentMeta[]) => docs.map((d) => d.document_id);

function deferred() {
  let resolve!: (value: ReturnType<typeof page>) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<ReturnType<typeof page>>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function renderLoaded() {
  const hook = renderHook(() => useDocuments());
  await act(async () => {});
  return hook;
}

describe("useDocuments", () => {
  beforeEach(() => {
    list.mockReset();
  });

  it("loads the library on mount", async () => {
    list.mockReturnValueOnce(Promise.resolve(page(["a"], 3)));
    const hook = renderHook(() => useDocuments());
    expect(hook.result.current.status).toBe("loading");

    await act(async () => {});

    expect(hook.result.current.status).toBe("ready");
    expect(ids(hook.result.current.documents)).toEqual(["a"]);
    expect(hook.result.current.total).toBe(3);
  });

  it("reports an error instead of an empty library", async () => {
    list.mockRejectedValue(new TypeError("Failed to fetch"));
    const { result } = await renderLoaded();

    expect(result.current.status).toBe("error");
  });

  it.each([
    ["a network failure", new TypeError("Failed to fetch"), true],
    ["a 500", new ApiError("Broken", 500), true],
    ["a 503", new ApiError("Down", 503), true],
    ["a 429", new ApiError("Too many requests", 429), false],
    ["a 401", new ApiError("Invalid API key", 401), false],
  ])("is offline or not after %s", async (_, error, offline) => {
    list.mockResolvedValueOnce(page(["a"])).mockRejectedValueOnce(error);
    const { result } = await renderLoaded();
    expect(result.current.offline).toBe(false);

    await act(async () => void (await result.current.refresh()));

    expect(result.current.status).toBe("error");
    expect(result.current.offline).toBe(offline);
  });

  it("is no longer offline once the server answers, even with a 429", async () => {
    list.mockRejectedValueOnce(new TypeError("Failed to fetch")).mockRejectedValueOnce(new ApiError("Busy", 429));
    const { result } = await renderLoaded();
    expect(result.current.offline).toBe(true);

    await act(async () => void (await result.current.refresh()));

    expect(result.current.offline).toBe(false);
  });

  it.each(["refresh", "loadMore"] as const)("is no longer offline after a successful %s", async (request) => {
    list
      .mockResolvedValueOnce(page(["b"], 2))
      .mockRejectedValueOnce(new ApiError("Down", 503))
      .mockResolvedValueOnce(page(["a"], 2));
    const { result } = await renderLoaded();
    await act(async () => void (await result.current.refresh()));
    expect(result.current.offline).toBe(true);

    await act(async () => void (await result.current[request]()));

    expect(result.current.offline).toBe(false);
  });

  it("keeps shown documents when a refresh fails", async () => {
    list.mockResolvedValueOnce(page(["a", "b"])).mockRejectedValueOnce(new Error("503"));
    const { result } = await renderLoaded();

    let resolved: DocumentMeta[] = [];
    await act(async () => {
      resolved = await result.current.refresh();
    });

    expect(result.current.status).toBe("error");
    expect(ids(result.current.documents)).toEqual(["a", "b"]);
    expect(ids(resolved)).toEqual(["a", "b"]);
  });

  it("appends the next page without duplicates", async () => {
    list.mockResolvedValueOnce(page(["c", "b"], 3)).mockResolvedValueOnce(page(["b", "a"], 3));
    const { result } = await renderLoaded();

    await act(() => result.current.loadMore());

    expect(list).toHaveBeenLastCalledWith(2);
    expect(ids(result.current.documents)).toEqual(["c", "b", "a"]);
  });

  it("does not load more when everything is loaded", async () => {
    list.mockResolvedValue(page(["a"]));
    const { result } = await renderLoaded();

    await act(() => result.current.loadMore());

    expect(list).toHaveBeenCalledTimes(1);
  });

  it("runs one loadMore at a time", async () => {
    const next = deferred();
    list.mockResolvedValueOnce(page(["b"], 2)).mockReturnValueOnce(next.promise);
    const { result } = await renderLoaded();

    await act(async () => {
      const first = result.current.loadMore();
      await result.current.loadMore();
      next.resolve(page(["a"], 2));
      await first;
    });

    expect(list).toHaveBeenCalledTimes(2);
  });

  it("rejects a failed loadMore, keeps the list and allows another try", async () => {
    list
      .mockResolvedValueOnce(page(["b"], 2))
      .mockRejectedValueOnce(new Error("503"))
      .mockResolvedValueOnce(page(["a"], 2));
    const { result } = await renderLoaded();

    await act(async () => {
      await expect(result.current.loadMore()).rejects.toThrow("503");
    });
    expect(result.current.status).toBe("ready");
    expect(ids(result.current.documents)).toEqual(["b"]);

    await act(() => result.current.loadMore());
    expect(ids(result.current.documents)).toEqual(["b", "a"]);
  });

  it("refreshes the first page when the next one adds nothing", async () => {
    list
      .mockResolvedValueOnce(page(["b", "a"], 3))
      // "c" was uploaded after page one loaded, so the offset now yields "a" again.
      .mockResolvedValueOnce(page(["a"], 4))
      .mockResolvedValueOnce(page(["d", "c", "b"], 4));
    const { result } = await renderLoaded();

    await act(() => result.current.loadMore());

    expect(list).toHaveBeenCalledTimes(3);
    expect(list).toHaveBeenLastCalledWith();
    expect(ids(result.current.documents)).toEqual(["d", "c", "b", "a"]);
  });

  it("tries the refresh only once if that adds nothing either", async () => {
    list.mockResolvedValueOnce(page(["a"], 2)).mockResolvedValue(page(["a"], 2));
    const { result } = await renderLoaded();

    await act(() => result.current.loadMore());

    expect(list).toHaveBeenCalledTimes(3);
    expect(ids(result.current.documents)).toEqual(["a"]);
  });

  it("keeps the total of a refresh applied while loading more", async () => {
    const next = deferred();
    list
      .mockResolvedValueOnce(page(["b"], 2))
      .mockReturnValueOnce(next.promise)
      .mockResolvedValueOnce(page(["c", "b"], 3));
    const { result } = await renderLoaded();

    await act(async () => {
      const more = result.current.loadMore();
      await result.current.refresh();
      next.resolve(page(["a"], 2));
      await more;
    });

    expect(result.current.total).toBe(3);
    expect(ids(result.current.documents)).toEqual(["c", "b", "a"]);
  });

  it("applies an older success after a newer refresh failed", async () => {
    const older = deferred();
    list
      .mockResolvedValueOnce(page(["a"]))
      .mockReturnValueOnce(older.promise)
      .mockRejectedValueOnce(new Error("503"));
    const { result } = await renderLoaded();

    let resolved: DocumentMeta[] = [];
    await act(async () => {
      const first = result.current.refresh();
      await result.current.refresh();
      older.resolve(page(["b", "a"]));
      resolved = await first;
    });

    expect(result.current.status).toBe("ready");
    expect(ids(result.current.documents)).toEqual(["b", "a"]);
    expect(ids(resolved)).toEqual(["b", "a"]);
  });

  it("keeps later pages when refreshing the first", async () => {
    list
      .mockResolvedValueOnce(page(["c", "b"], 3))
      .mockResolvedValueOnce(page(["a"], 3))
      .mockResolvedValueOnce(page(["d", "c"], 4));
    const { result } = await renderLoaded();
    await act(() => result.current.loadMore());

    await act(async () => {
      await result.current.refresh();
    });

    expect(ids(result.current.documents)).toEqual(["d", "c", "b", "a"]);
    expect(result.current.total).toBe(4);
  });

  it.each(["success", "failure"])("ignores an older refresh ending in %s after a newer one", async (outcome) => {
    const older = deferred();
    list
      .mockResolvedValueOnce(page(["a"]))
      .mockReturnValueOnce(older.promise)
      .mockResolvedValueOnce(page(["c", "b", "a"]));
    const { result } = await renderLoaded();

    let resolved: DocumentMeta[] = [];
    await act(async () => {
      const first = result.current.refresh();
      await result.current.refresh();
      if (outcome === "success") older.resolve(page(["b", "a"]));
      else older.reject(new Error("late"));
      resolved = await first;
    });

    expect(result.current.status).toBe("ready");
    expect(result.current.total).toBe(3);
    expect(ids(result.current.documents)).toEqual(["c", "b", "a"]);
    expect(ids(resolved)).toEqual(["c", "b", "a"]);
  });
});
