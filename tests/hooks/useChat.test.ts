import { act, renderHook } from "@testing-library/react";
import { StrictMode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useChat } from "../../app/hooks/useChat";
import {
  ApiError,
  getSessionMessages,
  listSessions,
  streamAnswer,
  type AskResponse,
  type ChatTurn,
  type SessionSummary,
} from "../../app/lib/api";

vi.mock("../../app/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../app/lib/api")>()),
  listSessions: vi.fn(),
  getSessionMessages: vi.fn(),
  streamAnswer: vi.fn(),
}));

const DOCUMENT_KEY = "docuquery.documentId";
const SESSION_KEY = "docuquery.sessionId";
const UNREACHABLE = "Could not reach the server. Please try again.";

const summary = (id: string): SessionSummary => ({ session_id: id, title: id, message_count: 2 });
const turns = (name: string): ChatTurn[] => [
  { role: "user", content: `${name} question` },
  { role: "assistant", content: `${name} answer`, sources: [{ page: 1, excerpt: name }] },
];

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

type Request = Parameters<typeof streamAnswer>[0];
let answers: (Request & ReturnType<typeof deferred<AskResponse>>)[];

function save(documentId: string, sessionId = "") {
  localStorage.setItem(DOCUMENT_KEY, documentId);
  if (sessionId) localStorage.setItem(SESSION_KEY, sessionId);
}
const saved = () => [localStorage.getItem(DOCUMENT_KEY), localStorage.getItem(SESSION_KEY)];

async function renderChat({ strict = false } = {}) {
  const onError = vi.fn();
  const hook = renderHook(() => useChat({ onError }), { wrapper: strict ? StrictMode : undefined });
  await act(async () => {});
  return { ...hook, onError };
}

async function renderOnDocument(id = "d1") {
  save(id);
  return renderChat();
}

describe("useChat", () => {
  beforeEach(() => {
    answers = [];
    vi.mocked(listSessions).mockReset().mockResolvedValue([]);
    vi.mocked(getSessionMessages).mockReset().mockImplementation(async (_, id) => turns(id));
    vi.mocked(streamAnswer)
      .mockReset()
      .mockImplementation((request) => {
        const answer = deferred<AskResponse>();
        request.signal.addEventListener("abort", () => answer.reject(request.signal.reason));
        answers.push({ ...request, ...answer });
        return answer.promise;
      });
  });

  describe("answers", () => {
    it("appends deltas and finishes with sources", async () => {
      const { result } = await renderOnDocument();

      act(() => result.current.send("  Hi?  "));
      expect(result.current.status).toBe("waiting");
      expect(result.current.messages).toMatchObject([{ role: "user", content: "Hi?" }]);
      expect(answers[0]).toMatchObject({ message: "Hi?", documentId: "d1", sessionId: undefined });

      act(() => answers[0].onDelta("Hel"));
      expect(result.current.status).toBe("streaming");
      act(() => answers[0].onDelta("lo"));
      expect(result.current.messages[1]).toMatchObject({ role: "assistant", content: "Hello" });
      const streamedId = result.current.messages[1].id;

      vi.mocked(listSessions).mockResolvedValue([summary("s1")]);
      const sources = [{ page: 2, excerpt: "x" }];
      await act(async () => answers[0].resolve({ answer: "Hello!", session_id: "s1", sources }));

      expect(result.current.status).toBe("idle");
      expect(result.current.messages[1]).toEqual({ id: streamedId, role: "assistant", content: "Hello!", sources });
      expect(result.current.sessionId).toBe("s1");
      expect(result.current.sessions).toEqual([summary("s1")]);
      expect(saved()).toEqual(["d1", "s1"]);
    });

    it("continues the session it is in", async () => {
      const { result } = await renderOnDocument();
      act(() => result.current.send("one"));
      await act(async () => answers[0].resolve({ answer: "1", session_id: "s1" }));

      act(() => result.current.send("two"));

      expect(answers[1].sessionId).toBe("s1");
      expect(new Set(result.current.messages.map((m) => m.id)).size).toBe(3);
    });

    it("does not wait for the session list after an answer", async () => {
      const { result, onError } = await renderOnDocument();
      const list = deferred<SessionSummary[]>();
      vi.mocked(listSessions).mockReturnValue(list.promise);
      act(() => result.current.send("one"));
      await act(async () => answers[0].resolve({ answer: "1", session_id: "s1" }));
      expect(result.current.status).toBe("idle");

      await act(async () => list.reject(new ApiError("Storage is down", 503)));

      expect(result.current.messages[1].state).toBeUndefined();
      expect(onError).toHaveBeenCalledWith("Storage is down");
    });

    it("ignores blank text, a missing document and a second question", async () => {
      const { result } = await renderChat();
      act(() => result.current.send("no document"));
      await act(async () => result.current.selectDocument("d1"));
      act(() => result.current.send("   "));
      expect(streamAnswer).not.toHaveBeenCalled();

      act(() => {
        result.current.send("one");
        result.current.send("two");
      });

      expect(answers.map((a) => a.message)).toEqual(["one"]);
      expect(result.current.messages).toHaveLength(1);
    });

    it("keeps partial text when stopped", async () => {
      const { result } = await renderOnDocument();
      act(() => result.current.send("q"));
      act(() => answers[0].onDelta("Hel"));

      await act(async () => result.current.stop());

      expect(answers[0].signal.aborted).toBe(true);
      expect(result.current.messages[1]).toMatchObject({ content: "Hel", state: "stopped" });
      expect(result.current.messages[1].error).toBeUndefined();
      expect(result.current.status).toBe("idle");

      act(() => answers[0].onDelta("lo"));
      act(() => result.current.stop());
      expect(result.current.messages[1].content).toBe("Hel");
      expect(result.current.messages).toHaveLength(2);
    });

    it("leaves an empty stopped answer when stopped before any text", async () => {
      const { result } = await renderOnDocument();
      act(() => result.current.send("q"));

      await act(async () => result.current.stop());

      expect(result.current.messages[1]).toMatchObject({ role: "assistant", content: "", state: "stopped" });
      expect(saved()).toEqual(["d1", null]);
    });

    it.each([
      [new ApiError("The answer was interrupted.", 502), "The answer was interrupted."],
      [new TypeError("Failed to fetch"), UNREACHABLE],
    ])("keeps partial text when the answer fails with %s", async (error, shown) => {
      const { result, onError } = await renderOnDocument();
      act(() => result.current.send("q"));
      act(() => answers[0].onDelta("Hel"));

      await act(async () => answers[0].reject(error));

      expect(result.current.messages[1]).toMatchObject({ content: "Hel", state: "failed", error: shown });
      expect(result.current).toMatchObject({ status: "idle", sessionId: "" });
      expect(onError).not.toHaveBeenCalled();
    });

    it("retry resends without duplicating the question", async () => {
      const { result } = await renderOnDocument();
      act(() => result.current.send("q"));
      await act(async () => answers[0].reject(new ApiError("Busy", 429)));

      act(() => result.current.retry());
      expect(result.current.messages).toMatchObject([{ role: "user", content: "q" }]);
      expect(result.current.status).toBe("waiting");
      await act(async () => answers[1].resolve({ answer: "a", session_id: "s1" }));

      expect(answers[1].message).toBe("q");
      expect(result.current.messages.map((m) => m.content)).toEqual(["q", "a"]);
      expect(result.current.messages[1].state).toBeUndefined();
    });

    it("does not retry a finished or running answer", async () => {
      const { result } = await renderOnDocument();
      act(() => result.current.retry());
      act(() => result.current.send("q"));
      act(() => result.current.retry());
      await act(async () => answers[0].resolve({ answer: "a", session_id: "s1" }));
      act(() => result.current.retry());

      expect(streamAnswer).toHaveBeenCalledTimes(1);
      expect(result.current.messages).toHaveLength(2);
    });
  });

  describe("moving on during an answer", () => {
    type Chat = ReturnType<typeof useChat>;

    it.each<[string, (chat: Chat) => void, string[]]>([
      ["switches document", (chat) => chat.selectDocument("d2"), []],
      ["starts a new chat", (chat) => chat.newChat(), []],
      ["opens another session", (chat) => chat.openSession("s2"), ["s2 question", "s2 answer"]],
    ])("drops an answer when the user %s", async (_, move, shown) => {
      const { result } = await renderOnDocument();
      // A request that ignores the abort, so only the hook can drop its answer.
      const answer = deferred<AskResponse>();
      vi.mocked(streamAnswer).mockReturnValue(answer.promise);
      act(() => result.current.send("q"));
      const { signal, onDelta } = vi.mocked(streamAnswer).mock.calls[0][0];

      await act(async () => move(result.current));
      const { sessionId } = result.current;
      act(() => onDelta("late"));
      await act(async () => answer.resolve({ answer: "late", session_id: "late" }));

      expect(signal.aborted).toBe(true);
      expect(result.current.messages.map((m) => m.content)).toEqual(shown);
      expect(result.current).toMatchObject({ status: "idle", sessionId });
    });

    it("does not mix a dropped answer into the next one", async () => {
      const { result } = await renderOnDocument();
      act(() => result.current.send("old"));
      act(() => result.current.newChat());
      act(() => result.current.send("new"));

      act(() => answers[0].onDelta("late"));
      await act(async () => {});

      expect(result.current.messages.map((m) => m.content)).toEqual(["new"]);
      expect(result.current.status).toBe("waiting");
    });

    it("aborts on unmount", async () => {
      const { result, unmount } = await renderOnDocument();
      act(() => result.current.send("q"));

      unmount();

      expect(answers[0].signal.aborted).toBe(true);
    });

    it("keeps answering when the open document or session is selected again", async () => {
      save("d1", "s1");
      const { result } = await renderChat();
      act(() => result.current.send("q"));

      act(() => {
        result.current.selectDocument("d1");
        result.current.openSession("s1");
      });

      expect(answers[0].signal.aborted).toBe(false);
      expect(result.current.messages).toHaveLength(3);
    });
  });

  describe("documents and sessions", () => {
    it("changing document clears session and messages", async () => {
      save("d1", "s1");
      vi.mocked(listSessions).mockResolvedValueOnce([summary("s1")]).mockResolvedValueOnce([summary("s9")]);
      const { result } = await renderChat();

      act(() => result.current.selectDocument("d2"));
      expect(result.current).toMatchObject({ documentId: "d2", sessionId: "", messages: [], sessions: [] });
      await act(async () => {});

      expect(result.current.sessions).toEqual([summary("s9")]);
      expect(saved()).toEqual(["d2", null]);
    });

    it("selecting no document clears everything", async () => {
      save("d1", "s1");
      const { result } = await renderChat();
      vi.mocked(listSessions).mockClear();

      await act(async () => result.current.selectDocument(""));

      expect(result.current).toMatchObject({ documentId: "", sessionId: "", messages: [], sessions: [], status: "idle" });
      expect(saved()).toEqual([null, null]);
      expect(listSessions).not.toHaveBeenCalled();
    });

    it("ignores a slow session that was superseded", async () => {
      const { result } = await renderOnDocument();
      const slow = deferred<ChatTurn[]>();
      vi.mocked(getSessionMessages).mockReturnValueOnce(slow.promise);

      act(() => result.current.openSession("s1"));
      expect(result.current.status).toBe("loading");
      await act(async () => result.current.openSession("s2"));
      await act(async () => slow.resolve(turns("s1")));

      expect(result.current.sessionId).toBe("s2");
      expect(result.current.messages).toMatchObject(turns("s2"));
    });

    it("ignores a slow session list of another document", async () => {
      const slow = deferred<SessionSummary[]>();
      vi.mocked(listSessions).mockReturnValueOnce(slow.promise).mockResolvedValueOnce([summary("s2")]);
      const { result, onError } = await renderOnDocument();

      await act(async () => result.current.selectDocument("d2"));
      await act(async () => slow.resolve([summary("s1")]));

      expect(result.current.sessions).toEqual([summary("s2")]);
      expect(onError).not.toHaveBeenCalled();
    });

    it("keeps the newest of two session lists", async () => {
      const slow = deferred<SessionSummary[]>();
      vi.mocked(listSessions).mockReturnValueOnce(slow.promise).mockResolvedValueOnce([summary("new")]);
      const { result } = await renderOnDocument();
      act(() => result.current.send("q"));
      await act(async () => answers[0].resolve({ answer: "a", session_id: "new" }));

      await act(async () => slow.resolve([]));

      expect(result.current.sessions).toEqual([summary("new")]);
    });

    it("reports a session that could not be loaded and lets the user try again", async () => {
      const { result, onError } = await renderOnDocument();
      vi.mocked(getSessionMessages).mockRejectedValueOnce(new ApiError("Storage is down", 503));
      await act(async () => result.current.openSession("s1"));
      expect(onError).toHaveBeenCalledWith("Storage is down");
      expect(result.current).toMatchObject({ messages: [], status: "idle" });

      await act(async () => result.current.openSession("s1"));

      expect(result.current.messages).toMatchObject(turns("s1"));
    });

    it("says when a session the user opened no longer exists, and drops it from the list", async () => {
      vi.mocked(listSessions).mockResolvedValueOnce([summary("s1"), summary("s2")]);
      const { result, onError } = await renderOnDocument();
      vi.mocked(getSessionMessages).mockResolvedValueOnce([]);
      vi.mocked(listSessions).mockResolvedValueOnce([summary("s2")]);

      await act(async () => result.current.openSession("s1"));

      expect(onError).toHaveBeenCalledWith("This conversation is no longer available.");
      expect(result.current).toMatchObject({ sessionId: "", messages: [], status: "idle" });
      expect(result.current.sessions).toEqual([summary("s2")]);
    });

    describe.each(["an opened session", "a restore"])("while %s is loading", (source) => {
      async function renderLoading() {
        const slow = deferred<ChatTurn[]>();
        vi.mocked(getSessionMessages).mockReturnValueOnce(slow.promise);
        if (source === "a restore") save("d1", "s1");
        else save("d1");
        const hook = await renderChat();
        if (source !== "a restore") act(() => hook.result.current.openSession("s1"));
        expect(hook.result.current).toMatchObject({ sessionId: "s1", status: "loading" });
        return { ...hook, slow };
      }

      it("does not send", async () => {
        const { result, slow } = await renderLoading();

        act(() => result.current.send("q"));
        await act(async () => slow.resolve(turns("s1")));

        expect(streamAnswer).not.toHaveBeenCalled();
        expect(result.current.messages).toMatchObject(turns("s1"));
      });

      it.each<[string, (chat: ReturnType<typeof useChat>) => void, string]>([
        ["newChat", (chat) => chat.newChat(), "d1"],
        ["selectDocument", (chat) => chat.selectDocument("d2"), "d2"],
      ])("ignores the late response after %s", async (_, move, documentId) => {
        const { result, slow } = await renderLoading();

        await act(async () => move(result.current));
        await act(async () => slow.resolve(turns("s1")));

        expect(result.current).toMatchObject({ documentId, sessionId: "", messages: [], status: "idle" });
        expect(saved()).toEqual([documentId, null]);
      });
    });
  });

  describe("restoring", () => {
    it.each([false, true])("restores the saved conversation on load (StrictMode: %s)", async (strict) => {
      save("d1", "s1");
      vi.mocked(listSessions).mockResolvedValue([summary("s1")]);

      const { result, onError } = await renderChat({ strict });

      expect(result.current).toMatchObject({ documentId: "d1", sessionId: "s1", status: "idle" });
      expect(result.current.messages).toMatchObject(turns("s1"));
      expect(result.current.sessions).toEqual([summary("s1")]);
      expect(getSessionMessages).toHaveBeenCalledWith("d1", "s1");
      expect(saved()).toEqual(["d1", "s1"]);
      expect(onError).not.toHaveBeenCalled();
    });

    it("can answer under StrictMode", async () => {
      save("d1");
      const { result } = await renderChat({ strict: true });
      act(() => result.current.send("q"));

      await act(async () => answers[0].resolve({ answer: "a", session_id: "s1" }));

      expect(result.current.messages.map((m) => m.content)).toEqual(["q", "a"]);
    });

    it("starts fresh when the saved session has no messages", async () => {
      save("d1", "s1");
      vi.mocked(getSessionMessages).mockResolvedValue([]);

      const { result, onError } = await renderChat();

      expect(result.current).toMatchObject({ documentId: "d1", sessionId: "", messages: [], status: "idle" });
      expect(saved()).toEqual(["d1", null]);
      expect(getSessionMessages).toHaveBeenCalledTimes(1);
      expect(onError).not.toHaveBeenCalled();
    });

    // The API answers 404 only for an unknown document. An unknown session just has no messages.
    describe.each([
      ["session list", () => vi.mocked(listSessions)],
      ["messages", () => vi.mocked(getSessionMessages)],
    ])("when the %s of the saved document answers 404", (_, call) => {
      const notFound = new ApiError("Document not found", 404);

      it.each([false, true])("forgets the document (StrictMode: %s)", async (strict) => {
        save("d1", "s1");
        call().mockRejectedValue(notFound);

        const { result, onError } = await renderChat({ strict });

        expect(result.current).toMatchObject({ documentId: "", sessionId: "", messages: [], status: "idle" });
        expect(saved()).toEqual([null, null]);
        expect(onError).not.toHaveBeenCalled();
      });

      it("keeps the document the user has opened meanwhile", async () => {
        save("d1", "s1");
        const slow = deferred<never>();
        call().mockReturnValueOnce(slow.promise);
        const { result, onError } = await renderChat();

        await act(async () => result.current.selectDocument("d2"));
        await act(async () => slow.reject(notFound));

        expect(result.current.documentId).toBe("d2");
        expect(saved()).toEqual(["d2", null]);
        expect(onError).not.toHaveBeenCalled();
      });
    });

    it("reports a failed session list on restore", async () => {
      vi.mocked(listSessions).mockRejectedValue(new ApiError("Session list failed", 503));

      const { onError } = await renderOnDocument();

      expect(onError.mock.calls).toEqual([["Session list failed"]]);
      expect(saved()).toEqual(["d1", null]);
    });

    it("still reports a 404 for the sessions of a document the user selects", async () => {
      const { result, onError } = await renderChat();
      vi.mocked(listSessions).mockRejectedValue(new ApiError("Document not found", 404));

      await act(async () => result.current.selectDocument("d1"));

      expect(onError).toHaveBeenCalledWith("Document not found");
    });

    it.each([
      [new ApiError("Storage is down", 503), "Storage is down"],
      [new TypeError("Failed to fetch"), UNREACHABLE],
    ])("keeps the saved ids but starts a new conversation after %s", async (error, shown) => {
      save("d1", "s1");
      vi.mocked(getSessionMessages).mockRejectedValue(error);

      const { result, onError } = await renderChat();
      expect(onError).toHaveBeenCalledWith(shown);
      expect(result.current).toMatchObject({ messages: [], status: "idle" });
      expect(saved()).toEqual(["d1", "s1"]);

      act(() => result.current.send("q"));
      expect(answers[0].sessionId).toBeUndefined();
      await act(async () => answers[0].resolve({ answer: "a", session_id: "s2" }));
      act(() => result.current.send("q2"));
      expect(answers[1].sessionId).toBe("s2");
    });

    it("works when storage throws", async () => {
      vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
        throw new Error("denied");
      });
      vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
        throw new Error("denied");
      });
      vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {
        throw new Error("denied");
      });
      const { result } = await renderChat();

      await act(async () => result.current.selectDocument("d1"));

      expect(result.current.documentId).toBe("d1");
    });
  });
});
