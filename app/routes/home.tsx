import { useEffect, useRef, useState } from "react";
import type { Route } from "./+types/home";
import {
  listDocuments,
  listSessions,
  getSessionMessages,
  askQuestion,
  uploadDocument,
  getUploadStatus,
  type DocumentMeta,
  type SessionSummary,
  type ChatTurn,
  type UploadStatus,
} from "../lib/api";
import { hasApiKey } from "../lib/config";

export function meta({}: Route.MetaArgs) {
  return [
    { title: "DocuQuery Chat" },
    { name: "description", content: "Chat with your documents" },
  ];
}

type Message = ChatTurn & {
  id: string;
  source_file?: string;
  error?: boolean;
};

type UploadTask = {
  jobId: string;
  fileName: string;
  status: UploadStatus;
  message?: string;
};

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

function formatDate(value?: string | null): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function DocIcon({ className = "size-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className={className} aria-hidden>
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8l-6-6Z" />
      <path d="M14 2v6h6M8 13h8M8 17h8" strokeLinecap="round" />
    </svg>
  );
}

function ChatIcon({ className = "size-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className={className} aria-hidden>
      <path
        d="M21 11.5a8.38 8.38 0 0 1-8.5 8.5 8.5 8.5 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 8.5-8.5 8.38 8.38 0 0 1 8.5 8.5Z"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function PlusIcon({ className = "size-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className={className} aria-hidden>
      <path d="M12 5v14M5 12h14" strokeLinecap="round" />
    </svg>
  );
}

function StatusDot({ status }: { status: "ready" | UploadStatus }) {
  const styles: Record<string, string> = {
    ready: "bg-green-500",
    completed: "bg-green-500",
    pending: "bg-amber-400",
    processing: "bg-blue-500",
    failed: "bg-red-500",
  };
  const animate = status === "processing";
  return (
    <span className={`relative flex size-2 ${animate ? "animate-pulse" : ""}`}>
      <span className={`inline-flex size-2 rounded-full ${styles[status] ?? "bg-gray-400"}`} />
    </span>
  );
}

export default function Home() {
  const [documents, setDocuments] = useState<DocumentMeta[]>([]);
  const [documentId, setDocumentId] = useState("");
  const [uploads, setUploads] = useState<UploadTask[]>([]);
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [sessionId, setSessionId] = useState("");
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [documentsLoading, setDocumentsLoading] = useState(true);
  const [connected, setConnected] = useState<null | boolean>(null);
  const [apiKeyMissing, setApiKeyMissing] = useState(false);
  const [toast, setToast] = useState<{ type: "error" | "success"; text: string } | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const pollTimersRef = useRef<Map<string, number>>(new Map());
  const toastTimerRef = useRef<number | null>(null);

  const selectedDoc = documents.find((d) => d.document_id === documentId);

  useEffect(() => {
    const storedDocId = load(STORAGE_KEYS.documentId);
    const storedSessionId = load(STORAGE_KEYS.sessionId);
    setDocumentId(storedDocId);
    setSessionId(storedSessionId);

    if (hasApiKey()) {
      void loadDocuments().then((docs) => {
        if (storedDocId && docs.some((d) => d.document_id === storedDocId)) {
          void loadSessions(storedDocId);
        }
      });
    } else {
      setApiKeyMissing(true);
    }
  }, []);

  useEffect(() => {
    save(STORAGE_KEYS.documentId, documentId);
  }, [documentId]);

  useEffect(() => {
    save(STORAGE_KEYS.sessionId, sessionId);
  }, [sessionId]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, loading]);

  useEffect(() => {
    return () => {
      pollTimersRef.current.forEach((timer) => window.clearTimeout(timer));
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  function showToast(text: string, type: "error" | "success" = "error") {
    setToast({ type, text });
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 4000);
  }

  async function loadDocuments(): Promise<DocumentMeta[]> {
    setDocumentsLoading(true);
    try {
      const docs = await listDocuments();
      setDocuments(docs);
      setConnected(true);
      if (!docs.some((d) => d.document_id === documentId)) {
        setDocumentId("");
      }
      return docs;
    } catch (e) {
      setConnected(false);
      showToast(e instanceof Error ? e.message : "Failed to load documents");
      return [];
    } finally {
      setDocumentsLoading(false);
    }
  }

  async function loadSessions(docId: string) {
    try {
      const list = await listSessions(docId);
      setSessions(list);
    } catch {
      setSessions([]);
    }
  }

  function selectDocument(doc: DocumentMeta) {
    setDocumentId(doc.document_id);
    setSessionId("");
    setMessages([]);
    setDrawerOpen(false);
    void loadSessions(doc.document_id);
  }

  function newChat() {
    setSessionId("");
    setMessages([]);
  }

  async function openSession(session: SessionSummary) {
    if (!documentId) return;
    try {
      const turns = await getSessionMessages(documentId, session.session_id);
      setSessionId(session.session_id);
      setDrawerOpen(false);
      setMessages(
        turns.map((t, i) => ({
          ...t,
          id: `${session.session_id}-${i}`,
        })),
      );
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Failed to load session");
    }
  }

  function startPolling(jobId: string, fileName: string) {
    const tick = async () => {
      let status: UploadStatus | null = null;
      let message = "";
      try {
        const job = await getUploadStatus(jobId);
        status = job.status;
        message = job.message ?? "";
      } catch {
        status = "failed";
        message = "Could not check upload status";
      }

      setUploads((prev) =>
        prev.map((t) => (t.jobId === jobId ? { ...t, status: status ?? t.status, message } : t)),
      );

      if (status === "completed" || status === "failed") {
        pollTimersRef.current.delete(jobId);
        if (status === "completed") {
          const docs = await loadDocuments();
          const match = docs.find((d) => d.file_name === fileName);
          if (match) {
            setDocumentId(match.document_id);
            await loadSessions(match.document_id);
          }
          setTimeout(() => {
            setUploads((prev) => prev.filter((t) => t.jobId !== jobId));
          }, 1500);
        }
        return;
      }

      const timer = window.setTimeout(tick, 1500);
      pollTimersRef.current.set(jobId, timer);
    };
    void tick();
  }

  async function handleUpload(file: File | undefined) {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith(".pdf")) {
      showToast("Only PDF files are supported");
      return;
    }
    if (file.size > 25 * 1024 * 1024) {
      showToast("File too large. Maximum size is 25 MB");
      return;
    }

    const taskId = crypto.randomUUID();
    setUploads((prev) => [{ jobId: taskId, fileName: file.name, status: "pending", message: "Uploading…" }, ...prev]);

    try {
      const res = await uploadDocument(file);
      if (res.status === "completed") {
        setUploads((prev) => prev.filter((t) => t.jobId !== taskId));
        const docs = await loadDocuments();
        const match = docs.find((d) => d.file_name === file.name);
        if (match) {
          setDocumentId(match.document_id);
          await loadSessions(match.document_id);
        }
        showToast("Document already processed", "success");
        return;
      }
      setUploads((prev) =>
        prev.map((t) => (t.jobId === taskId ? { ...t, jobId: res.job_id, status: res.status, message: res.message } : t)),
      );
      startPolling(res.job_id, file.name);
    } catch (e) {
      setUploads((prev) =>
        prev.map((t) =>
          t.jobId === taskId ? { ...t, status: "failed", message: e instanceof Error ? e.message : "Upload failed" } : t,
        ),
      );
    }
  }

  async function sendMessage() {
    const message = input.trim();
    if (!message || loading) return;

    if (!documentId) {
      showToast("Select a document before asking a question");
      return;
    }

    const userMsg: Message = { id: crypto.randomUUID(), role: "user", content: message };
    setMessages((m) => [...m, userMsg]);
    setInput("");
    setLoading(true);

    try {
      const data = await askQuestion(message, documentId, sessionId || undefined);
      if (data.session_id) setSessionId(data.session_id);
      const assistantMsg: Message = {
        id: crypto.randomUUID(),
        role: "assistant",
        content: data.answer,
        source_file: data.source_file,
      };
      setMessages((m) => [...m, assistantMsg]);
      if (documentId) await loadSessions(documentId);
    } catch (e) {
      const errMsg: Message = {
        id: crypto.randomUUID(),
        role: "assistant",
        content: e instanceof Error ? e.message : "Something went wrong",
        error: true,
      };
      setMessages((m) => [...m, errMsg]);
    } finally {
      setLoading(false);
    }
  }

  const showUploadEmpty = !documentsLoading && documents.length === 0 && uploads.length === 0;

  return (
    <main className="h-dvh flex flex-col bg-gray-50 dark:bg-gray-950 text-gray-900 dark:text-gray-100">
      <header className="flex items-center gap-3 px-4 h-14 shrink-0 border-b border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900">
        <button
          onClick={() => setDrawerOpen((open) => !open)}
          aria-label="Toggle documents and sessions"
          className="md:hidden inline-flex size-9 -ml-1.5 items-center justify-center rounded-lg text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="size-5" aria-hidden>
            <path d="M4 6h16M4 12h16M4 18h16" strokeLinecap="round" />
          </svg>
        </button>
        <div className="flex items-center gap-2.5">
          <div className="size-8 rounded-lg bg-gradient-to-br from-blue-500 to-indigo-600 flex items-center justify-center text-white shadow-sm">
            <DocIcon className="size-4.5" />
          </div>
          <div className="leading-tight">
            <div className="font-semibold">DocuQuery</div>
            <div className="text-[11px] text-gray-500 dark:text-gray-400">Chat with your documents</div>
          </div>
        </div>
        <div className="ml-auto flex items-center gap-3">
          {connected !== null && (
            <span
              className={`hidden sm:inline-flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-full ${
                connected
                  ? "bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-400"
                  : "bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-400"
              }`}
            >
              <StatusDot status={connected ? "ready" : "failed"} />
              {connected ? "Connected" : "Offline"}
            </span>
          )}
          <button
            onClick={newChat}
            className="inline-flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded-lg border border-gray-300 dark:border-gray-700 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors"
          >
            <PlusIcon className="size-3.5" />
            New chat
          </button>
        </div>
      </header>

      {apiKeyMissing && (
        <div className="px-4 py-2.5 text-sm bg-amber-50 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300 border-b border-amber-200 dark:border-amber-800/50">
          <span className="font-medium">API key not configured.</span> Set <code className="font-mono text-xs">VITE_API_KEY</code>{" "}
          in <code className="font-mono text-xs">docuquery-web/.env</code> to connect to your document service.
        </div>
      )}

      {toast && (
        <div
          className={`px-4 py-2 text-sm border-b ${
            toast.type === "error"
              ? "bg-red-50 text-red-700 dark:bg-red-900/30 dark:text-red-300 border-red-200 dark:border-red-800/50"
              : "bg-green-50 text-green-700 dark:bg-green-900/30 dark:text-green-300 border-green-200 dark:border-green-800/50"
          }`}
        >
          {toast.text}
        </div>
      )}

      <div className="flex flex-1 min-h-0">
        {drawerOpen && (
          <div
            className="fixed inset-0 z-30 bg-black/50 backdrop-blur-sm md:hidden"
            onClick={() => setDrawerOpen(false)}
            aria-hidden
          />
        )}
        <aside
          className={`fixed inset-y-0 left-0 z-40 w-[300px] max-w-[85vw] flex flex-col border-r border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 shadow-xl md:shadow-none transition-transform duration-200 ease-out md:static md:shrink-0 md:translate-x-0 ${
            drawerOpen ? "translate-x-0" : "-translate-x-full"
          }`}
        >
          <div className="md:hidden shrink-0 flex items-center justify-between px-4 h-14 border-b border-gray-200 dark:border-gray-800">
            <span className="text-sm font-medium text-gray-700 dark:text-gray-200">Documents &amp; sessions</span>
            <button
              onClick={() => setDrawerOpen(false)}
              aria-label="Close"
              className="inline-flex size-8 items-center justify-center rounded-lg text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors"
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="size-5" aria-hidden>
                <path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" />
              </svg>
            </button>
          </div>
          <section className="flex flex-col max-h-[45%] min-h-0">
            <div className="px-4 pt-4 pb-2 flex items-center justify-between shrink-0">
              <h2 className="text-[11px] font-semibold uppercase tracking-wider text-gray-400 dark:text-gray-500">
                Documents
              </h2>
              <button
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/50 px-2 py-1 rounded-md transition-colors"
              >
                <PlusIcon className="size-3.5" />
                Upload
              </button>
            </div>
            <div className="px-2 pt-1 pb-2 space-y-1 overflow-y-auto min-h-0">
              {documentsLoading ? (
                <div className="flex items-center justify-center py-8" role="status">
                  <svg
                    aria-hidden="true"
                    className="size-8 text-gray-200 dark:text-gray-700 animate-spin fill-blue-600"
                    viewBox="0 0 100 101"
                    fill="none"
                    xmlns="http://www.w3.org/2000/svg"
                  >
                    <path
                      d="M100 50.5908C100 78.2051 77.6142 100.591 50 100.591C22.3858 100.591 0 78.2051 0 50.5908C0 22.9766 22.3858 0.59082 50 0.59082C77.6142 0.59082 100 22.9766 100 50.5908ZM9.08144 50.5908C9.08144 73.1895 27.4013 91.5094 50 91.5094C72.5987 91.5094 90.9186 73.1895 90.9186 50.5908C90.9186 27.9921 72.5987 9.67226 50 9.67226C27.4013 9.67226 9.08144 27.9921 9.08144 50.5908Z"
                      fill="currentColor"
                    />
                    <path
                      d="M93.9676 39.0409C96.393 38.4038 97.8624 35.9116 97.0079 33.5539C95.2932 28.8227 92.871 24.3692 89.8167 20.348C85.8452 15.1192 80.8826 10.7238 75.2124 7.41289C69.5422 4.10194 63.2754 1.94025 56.7698 1.05124C51.7666 0.367541 46.6976 0.446843 41.7345 1.27873C39.2613 1.69328 37.813 4.19778 38.4501 6.62326C39.0873 9.04874 41.5694 10.4717 44.0505 10.1071C47.8511 9.54855 51.7191 9.52689 55.5402 10.0491C60.8642 10.7766 65.9928 12.5457 70.6331 15.2552C75.2735 17.9648 79.3347 21.5619 82.5849 25.841C84.9175 28.9121 86.7997 32.2913 88.1811 35.8758C89.083 38.2158 91.5421 39.6781 93.9676 39.0409Z"
                      fill="currentFill"
                    />
                  </svg>
                  <span className="sr-only">Loading…</span>
                </div>
              ) : showUploadEmpty ? (
                <button
                  onClick={() => fileInputRef.current?.click()}
                  className="w-full flex flex-col items-center gap-2 rounded-xl border-2 border-dashed border-gray-300 dark:border-gray-700 px-4 py-6 text-gray-400 dark:text-gray-500 hover:border-blue-400 hover:text-blue-500 dark:hover:border-blue-500 transition-colors"
                >
                  <DocIcon className="size-6" />
                  <span className="text-xs font-medium">Upload a PDF</span>
                  <span className="text-[11px]">Your documents appear here</span>
                </button>
              ) : (
                <>
                  {uploads.map((task) => (
                    <div
                      key={task.jobId}
                      className="flex items-start gap-2.5 px-2.5 py-2 rounded-lg bg-gray-50 dark:bg-gray-800/60"
                    >
                      <DocIcon className="size-4 mt-0.5 text-gray-400" />
                      <div className="min-w-0 flex-1">
                        <p className="text-sm truncate">{task.fileName}</p>
                        <div className="flex items-center gap-1.5 mt-1">
                          <StatusDot status={task.status} />
                          <span className="text-[11px] text-gray-500 dark:text-gray-400">
                            {task.status === "pending" && "Queued…"}
                            {task.status === "processing" && "Processing…"}
                            {task.status === "completed" && "Ready"}
                            {task.status === "failed" && (task.message || "Failed")}
                          </span>
                        </div>
                        {(task.status === "pending" || task.status === "processing") && (
                          <div className="mt-1.5 h-1 rounded-full bg-gray-200 dark:bg-gray-700 overflow-hidden">
                            <div className="h-full w-1/3 rounded-full bg-blue-500 animate-[indeterminate_1.2s_ease-in-out_infinite]" />
                          </div>
                        )}
                      </div>
                    </div>
                  ))}

                  {documents.map((doc) => {
                    const active = doc.document_id === documentId;
                    return (
                      <button
                        key={doc.document_id}
                        onClick={() => selectDocument(doc)}
                        className={`w-full flex items-start gap-2.5 px-2.5 py-2 rounded-lg text-left transition-colors ${
                          active
                            ? "bg-blue-50 dark:bg-blue-950/50 ring-1 ring-inset ring-blue-200 dark:ring-blue-900"
                            : "hover:bg-gray-100 dark:hover:bg-gray-800/60"
                        }`}
                      >
                        <DocIcon className={`size-4 mt-0.5 ${active ? "text-blue-600 dark:text-blue-400" : "text-gray-400"}`} />
                        <span className="min-w-0 flex-1">
                          <span className={`block text-sm truncate ${active ? "text-blue-900 dark:text-blue-200" : ""}`}>
                            {doc.file_name}
                          </span>
                          <span className="block text-[11px] text-gray-500 dark:text-gray-400 mt-0.5">
                            {doc.page_count ? `${doc.page_count} pages` : ""}
                            {doc.page_count && doc.chunk_count ? " · " : ""}
                            {doc.chunk_count ? `${doc.chunk_count} chunks` : ""}
                            {formatDate(doc.uploaded_at) ? ` · ${formatDate(doc.uploaded_at)}` : ""}
                          </span>
                        </span>
                        <span className="mt-0.5">
                          <StatusDot status="ready" />
                        </span>
                      </button>
                    );
                  })}
                </>
              )}
            </div>
          </section>

          <div className="h-px bg-gray-200 dark:bg-gray-800 shrink-0" />

          <section className="flex-1 flex flex-col min-h-0">
            <div className="px-4 pt-4 pb-2 flex items-center justify-between shrink-0">
              <h2 className="text-[11px] font-semibold uppercase tracking-wider text-gray-400 dark:text-gray-500">
                Sessions
              </h2>
              <button
                onClick={newChat}
                className="text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/50 px-2 py-1 rounded-md transition-colors"
              >
                New chat
              </button>
            </div>
            <div className="px-2 pt-1 pb-4 space-y-1 overflow-y-auto min-h-0">
              {!documentId ? (
                <p className="px-2.5 py-2 text-xs text-gray-400 dark:text-gray-600">
                  Select a document to see its sessions
                </p>
              ) : sessions.length === 0 ? (
                <p className="px-2.5 py-2 text-xs text-gray-400 dark:text-gray-600">
                  No sessions yet ask a question to start one
                </p>
              ) : (
                sessions.map((session) => {
                  const active = session.session_id === sessionId;
                  return (
                    <button
                      key={session.session_id}
                      onClick={() => void openSession(session)}
                      className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-left transition-colors ${
                        active
                          ? "bg-blue-50 dark:bg-blue-950/50 ring-1 ring-inset ring-blue-200 dark:ring-blue-900"
                          : "hover:bg-gray-100 dark:hover:bg-gray-800/60"
                      }`}
                    >
                      <ChatIcon className={`size-4 shrink-0 ${active ? "text-blue-600 dark:text-blue-400" : "text-gray-400"}`} />
                      <span className="min-w-0 flex-1">
                        <span className={`block text-sm truncate ${active ? "text-blue-900 dark:text-blue-200" : ""}`}>
                          {session.title || "Untitled session"}
                        </span>
                        <span className="block text-[11px] text-gray-500 dark:text-gray-400 mt-0.5">
                          {session.message_count} message{session.message_count === 1 ? "" : "s"}
                          {session.updated_at ? ` · ${formatDate(session.updated_at)}` : ""}
                        </span>
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </section>
        </aside>

        <section className="flex-1 flex flex-col min-h-0">
          <div className="px-4 py-3 border-b border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 shrink-0 sm:px-6">
            <div className="flex items-center gap-3">
              <div className="min-w-0">
                <h1 className="font-medium text-sm truncate">
                  {selectedDoc ? selectedDoc.file_name : "No document selected"}
                </h1>
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                  {selectedDoc
                    ? `${selectedDoc.page_count ?? "?"} pages · ${selectedDoc.chunk_count ?? "?"} chunks${
                        sessionId ? " · ongoing session" : ""
                      }`
                    : "Choose a document from the list to start asking questions"}
                </p>
              </div>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto px-4 py-4 sm:px-6 sm:py-6">
            <div className="max-w-3xl mx-auto flex flex-col gap-4">
              {messages.length === 0 && (
                <div className="text-center text-gray-400 dark:text-gray-600 mt-24">
                  <div className="mx-auto w-14 h-14 rounded-2xl bg-blue-50 dark:bg-blue-950/50 flex items-center justify-center mb-4">
                    <ChatIcon className="size-7 text-blue-500 dark:text-blue-400" />
                  </div>
                  <p className="text-lg font-medium text-gray-600 dark:text-gray-300">
                    {selectedDoc ? `Ask about ${selectedDoc.file_name}` : "Ask a question about your documents"}
                  </p>
                  <p className="text-sm mt-1.5">
                    {selectedDoc
                      ? "Type a question below answers are grounded in the document's content."
                      : "Upload a PDF and select it to begin a conversation."}
                  </p>
                </div>
              )}

              {messages.map((msg) => (
                <div key={msg.id} className={`flex ${msg.role === "user" ? "justify-end" : "justify-start"}`}>
                  <div
                    className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed whitespace-pre-wrap ${
                      msg.role === "user"
                        ? "bg-blue-600 text-white rounded-br-sm"
                        : msg.error
                          ? "bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300 rounded-bl-sm"
                          : "bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 text-gray-900 dark:text-gray-100 rounded-bl-sm shadow-sm"
                    }`}
                  >
                    <div>{msg.content}</div>
                    {msg.source_file && (
                      <div className="mt-2 text-[11px] opacity-70 flex items-center gap-1.5">
                        <DocIcon className="size-3" />
                        <span>Source: {msg.source_file}</span>
                      </div>
                    )}
                  </div>
                </div>
              ))}

              {loading && (
                <div className="flex justify-start">
                  <div className="rounded-2xl rounded-bl-sm bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 px-4 py-3 shadow-sm">
                    <div className="flex items-center gap-2">
                      <div className="flex gap-1.5">
                        {[0, 1, 2].map((i) => (
                          <span
                            key={i}
                            className="size-2 rounded-full bg-blue-400 animate-bounce"
                            style={{ animationDelay: `${i * 0.15}s` }}
                          />
                        ))}
                      </div>
                      <span className="text-xs text-gray-500 dark:text-gray-400">Thinking…</span>
                    </div>
                  </div>
                </div>
              )}
              <div ref={messagesEndRef} />
            </div>
          </div>

          <footer className="px-4 py-3 border-t border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 shrink-0 sm:px-6 sm:py-4">
            <form
              className="max-w-3xl mx-auto flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void sendMessage();
              }}
            >
              <input
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder={selectedDoc ? "Type your question…" : "Select a document to start"}
                className="flex-1 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 px-4 py-2.5 text-sm text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-50"
                disabled={loading || !selectedDoc}
              />
              <button
                type="submit"
                disabled={loading || !input.trim() || !selectedDoc}
                className="px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              >
                Send
              </button>
            </form>
          </footer>
        </section>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept=".pdf,application/pdf"
        className="hidden"
        onChange={(e) => {
          void handleUpload(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
    </main>
  );
}
