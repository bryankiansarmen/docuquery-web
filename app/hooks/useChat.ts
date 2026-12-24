import { useCallback, useEffect, useRef, useState } from "react";
import {
  ApiError,
  getSessionMessages,
  listSessions,
  streamAnswer,
  type SessionSummary,
  type Source,
} from "../lib/api";

export type Message = {
  id: string;
  role: "user" | "assistant";
  content: string;
  sources?: Source[];
  state?: "stopped" | "failed";
  error?: string;
};

export type ChatStatus = "idle" | "loading" | "waiting" | "streaming";

type ChatState = {
  documentId: string;
  sessionId: string;
  sessions: SessionSummary[];
  messages: Message[];
  status: ChatStatus;
};

const EMPTY: ChatState = { documentId: "", sessionId: "", sessions: [], messages: [], status: "idle" };

const STORAGE_KEYS = {
  documentId: "docuquery.documentId",
  sessionId: "docuquery.sessionId",
};

function load(key: string): string {
  try {
    return window.localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}

function save(key: string, value: string) {
  try {
    if (value) window.localStorage.setItem(key, value);
    else window.localStorage.removeItem(key);
  } catch {
    // ignore storage errors
  }
}

// crypto.randomUUID is unavailable over plain HTTP on a LAN address.
let lastId = 0;
const nextId = () => `message-${++lastId}`;

function describe(error: unknown): string {
  return error instanceof ApiError ? error.message : "Could not reach the server. Please try again.";
}

const isNotFound = (error: unknown) => error instanceof ApiError && error.status === 404;

function isRetryable(message?: Message): boolean {
  return message?.state === "failed" || message?.state === "stopped";
}

/**
 * The open document, its sessions and the conversation on screen. `onError`
 * reports a session or session list that could not be loaded; a failed answer
 * carries its own error.
 */
export function useChat({ onError }: { onError?: (message: string) => void } = {}) {
  const [state, setState] = useState(EMPTY);

  // Refs hold what async callbacks must read after the user has moved on.
  const stateRef = useRef(EMPTY);
  const onErrorRef = useRef(onError);
  const answerRef = useRef<AbortController | null>(null); // the running answer
  const viewRef = useRef(0); // changes whenever another conversation is shown
  const loadFailedRef = useRef(false); // the open session's messages are not shown
  const listStartedRef = useRef(0);
  const listAppliedRef = useRef(0); // the newest session list shown

  useEffect(() => {
    onErrorRef.current = onError;
  });

  // Ids are saved here and not in an effect, which would run before the restore and erase them.
  const update = useCallback((changes: Partial<ChatState>) => {
    stateRef.current = { ...stateRef.current, ...changes };
    setState(stateRef.current);
    if (changes.documentId !== undefined) save(STORAGE_KEYS.documentId, changes.documentId);
    if (changes.sessionId !== undefined) save(STORAGE_KEYS.sessionId, changes.sessionId);
  }, []);

  /** Abandon whatever is running for the conversation on screen. */
  const leave = useCallback(() => {
    viewRef.current++;
    loadFailedRef.current = false;
    const answer = answerRef.current;
    answerRef.current = null;
    answer?.abort();
  }, []);

  /** Ignore every session list requested so far. */
  const dropSessionLists = useCallback(() => {
    listAppliedRef.current = listStartedRef.current;
  }, []);

  /** Close a saved document that no longer exists, unless the user has opened another one. */
  const forget = useCallback(
    (documentId: string) => {
      if (stateRef.current.documentId !== documentId) return;
      leave();
      dropSessionLists();
      update(EMPTY);
    },
    [leave, dropSessionLists, update],
  );

  const loadSessions = useCallback(async ({ restoring = false } = {}) => {
    const request = ++listStartedRef.current;
    const { documentId } = stateRef.current;
    try {
      const sessions = await listSessions(documentId);
      if (request <= listAppliedRef.current) return;
      listAppliedRef.current = request;
      update({ sessions });
    } catch (error) {
      // The API answers 404 only for an unknown document.
      if (restoring && isNotFound(error)) return forget(documentId);
      if (request === listStartedRef.current && request > listAppliedRef.current) {
        onErrorRef.current?.(describe(error));
      }
    }
  }, [update, forget]);

  const loadConversation = useCallback(
    async (sessionId: string, { restoring = false, onGone }: { restoring?: boolean; onGone?: () => void } = {}) => {
      const { documentId } = stateRef.current;
      leave();
      const view = viewRef.current;
      update({ sessionId, messages: [], status: "loading" });
      try {
        const turns = await getSessionMessages(documentId, sessionId);
        if (view !== viewRef.current) return;
        if (turns.length > 0) {
          update({ messages: turns.map((turn) => ({ ...turn, id: nextId() })), status: "idle" });
          return;
        }
      } catch (error) {
        if (restoring && isNotFound(error)) return forget(documentId);
        if (view !== viewRef.current) return;
        if (!isNotFound(error)) {
          // Keep the id, so that opening the session again or a reload can recover.
          loadFailedRef.current = true;
          update({ status: "idle" });
          onErrorRef.current?.(describe(error));
          return;
        }
      }
      update({ sessionId: "", status: "idle" });
      onGone?.();
    },
    [leave, update, forget],
  );

  useEffect(() => {
    const documentId = load(STORAGE_KEYS.documentId);
    const sessionId = load(STORAGE_KEYS.sessionId);
    if (documentId) {
      update({ documentId });
      void loadSessions({ restoring: true });
      if (sessionId) void loadConversation(sessionId, { restoring: true });
    }
    return () => {
      leave();
      dropSessionLists();
    };
  }, [update, loadSessions, loadConversation, leave, dropSessionLists]);

  const selectDocument = useCallback(
    (id: string) => {
      if (id === stateRef.current.documentId) return;
      leave();
      dropSessionLists();
      update({ ...EMPTY, documentId: id });
      if (id) void loadSessions();
    },
    [leave, dropSessionLists, update, loadSessions],
  );

  const openSession = useCallback(
    (id: string) => {
      const { documentId, sessionId } = stateRef.current;
      if (!documentId || !id || (id === sessionId && !loadFailedRef.current)) return;
      void loadConversation(id, {
        onGone: () => {
          onErrorRef.current?.("This conversation is no longer available.");
          void loadSessions(); // the list still shows it
        },
      });
    },
    [loadConversation, loadSessions],
  );

  const newChat = useCallback(() => {
    leave();
    update({ sessionId: "", messages: [], status: "idle" });
  }, [leave, update]);

  /** Change the answer to the last question, adding it if there is none yet. */
  const updateAnswer = useCallback(
    (changes: Partial<Message>, status: ChatStatus) => {
      const { messages } = stateRef.current;
      const last = messages.at(-1);
      update({
        messages:
          last?.role === "assistant"
            ? [...messages.slice(0, -1), { ...last, ...changes }]
            : [...messages, { id: nextId(), role: "assistant", content: "", ...changes }],
        status,
      });
    },
    [update],
  );

  /** Answer the question that ends `messages`. */
  const ask = useCallback(
    async (messages: Message[]) => {
      const answer = new AbortController();
      const isWanted = () => answerRef.current === answer;
      answerRef.current = answer;
      update({ messages, status: "waiting" });

      let content = "";
      try {
        const { documentId, sessionId } = stateRef.current;
        const result = await streamAnswer({
          message: messages[messages.length - 1].content,
          documentId,
          sessionId: sessionId || undefined,
          signal: answer.signal,
          onDelta: (text) => {
            if (!isWanted()) return;
            content += text;
            updateAnswer({ content }, "streaming");
          },
        });
        if (!isWanted()) return;
        answerRef.current = null;
        updateAnswer({ content: result.answer, sources: result.sources }, "idle");
        if (result.session_id) update({ sessionId: result.session_id });
        void loadSessions();
      } catch (error) {
        if (!isWanted()) return;
        answerRef.current = null;
        updateAnswer({ state: "failed", error: describe(error) }, "idle");
      }
    },
    [update, updateAnswer, loadSessions],
  );

  const send = useCallback(
    (text: string) => {
      const content = text.trim();
      const { documentId, messages, status } = stateRef.current;
      if (!content || !documentId || status !== "idle") return;
      if (loadFailedRef.current) {
        // Do not add to a conversation the user cannot see.
        loadFailedRef.current = false;
        update({ sessionId: "" });
      }
      void ask([...messages, { id: nextId(), role: "user", content }]);
    },
    [update, ask],
  );

  const stop = useCallback(() => {
    const answer = answerRef.current;
    if (!answer) return;
    answerRef.current = null;
    answer.abort();
    updateAnswer({ state: "stopped" }, "idle");
  }, [updateAnswer]);

  const retry = useCallback(() => {
    const { messages } = stateRef.current;
    if (isRetryable(messages.at(-1))) void ask(messages.slice(0, -1));
  }, [ask]);

  return { ...state, selectDocument, openSession, newChat, send, stop, retry };
}
