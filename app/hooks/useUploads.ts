import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, getUploadStatus, uploadDocument, type UploadJob, type UploadStatus } from "../lib/api";
import { FILE_TOO_LARGE, MAX_FILE_BYTES } from "../lib/uploadLimit";

/** Before the server has a file it is `waiting` its turn or `uploading`; after that the server says. */
export type UploadState = "waiting" | "uploading" | UploadStatus;

export type UploadTask = {
  id: string;
  fileName: string;
  status: UploadState;
  /** Why it failed. */
  message?: string;
};

const FAST_POLLS = 5;
const FAST_DELAY_MS = 1500;
const SLOW_DELAY_MS = 4000;
const MAX_POLL_FAILURES = 10;
// The API allows a number of uploads a minute, for each visitor and for all together.
const BUSY_DELAY_MS = 15_000;
const MAX_BUSY_RETRIES = 8;
const MAX_BUSY_SECONDS = (MAX_BUSY_RETRIES * BUSY_DELAY_MS) / 1000; // two minutes
const UPLOAD_FAILED = "Upload failed. Please try again.";

// crypto.randomUUID is unavailable over plain HTTP on a LAN address.
let lastId = 0;

function rejection(file: File): string | undefined {
  if (!file.name.toLowerCase().endsWith(".pdf")) return "Only PDF files are supported";
  if (file.size > MAX_FILE_BYTES) return FILE_TOO_LARGE;
}

function uploadError(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  // fetch rejects with a TypeError when the request never got an answer.
  if (error instanceof TypeError) return "Could not reach the server. Please try again.";
  return UPLOAD_FAILED;
}

function isTransient(error: unknown): boolean {
  return !(error instanceof ApiError) || error.status === 429 || error.status >= 500;
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Upload files one at a time and follow each job until it ends. `onReady` is
 * called once per processed document, and its task then leaves `uploads`.
 */
export function useUploads({ onReady }: { onReady: (documentId: string, fileName: string) => void }) {
  const [uploads, setUploads] = useState<UploadTask[]>([]);
  const onReadyRef = useRef(onReady);
  const queueRef = useRef<Promise<void>>(Promise.resolve());
  const unsentRef = useRef(0); // files being sent or waiting their turn
  const dismissedRef = useRef(new Set<string>());
  const mountedRef = useRef(true);
  const endWaitRef = useRef(() => {}); // ends the wait before a file is sent again

  useEffect(() => {
    onReadyRef.current = onReady;
  });

  useEffect(() => {
    // Set here too: StrictMode runs the cleanup once and then mounts again.
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      endWaitRef.current();
    };
  }, []);

  // Leaving the page would lose the files that the server does not have yet.
  const hasUnsent = uploads.some((t) => t.status === "waiting" || t.status === "uploading");
  useEffect(() => {
    if (!hasUnsent) return;
    const askFirst = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", askFirst);
    return () => window.removeEventListener("beforeunload", askFirst);
  }, [hasUnsent]);

  const uploadFiles = useCallback((files: File[]): Promise<void> => {
    const isWanted = (id: string) => mountedRef.current && !dismissedRef.current.has(id);

    const update = (id: string, changes: Partial<UploadTask>) =>
      setUploads((prev) => prev.map((t) => (t.id === id ? { ...t, ...changes } : t)));

    const fail = (id: string, message: string) => update(id, { status: "failed", message });

    const finish = (id: string, documentId: string, fileName: string) => {
      setUploads((prev) => prev.filter((t) => t.id !== id));
      onReadyRef.current(documentId, fileName);
    };

    async function follow(id: string, fileName: string, jobId: string, documentId: string) {
      let failures = 0;
      for (let polls = 0; ; polls++) {
        await wait(polls < FAST_POLLS ? FAST_DELAY_MS : SLOW_DELAY_MS);
        if (!isWanted(id)) return;

        let job: UploadJob;
        try {
          job = await getUploadStatus(jobId);
          if (!job?.status) throw new TypeError("Unreadable upload status");
        } catch (error) {
          if (!isWanted(id)) return;
          if (error instanceof ApiError && error.status === 404) {
            return fail(id, "This upload is no longer being tracked.");
          }
          if (!isTransient(error)) return fail(id, uploadError(error));
          if (++failures < MAX_POLL_FAILURES) continue;
          return fail(id, "Could not check progress. Refresh to see if the document is ready.");
        }
        if (!isWanted(id)) return;
        failures = 0;

        if (job.status === "completed") return finish(id, documentId, fileName);
        if (job.status === "failed") {
          return fail(id, job.message || "Processing failed. Please try uploading the document again.");
        }
        update(id, { status: job.status });
      }
    }

    /** Resolves early on unmount, so that the queue does not hang. */
    const waitWhileBusy = () =>
      new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, BUSY_DELAY_MS);
        endWaitRef.current = () => {
          clearTimeout(timer);
          resolve();
        };
      });

    async function send(id: string, file: File, retries = 0): Promise<void> {
      if (!isWanted(id)) return;
      update(id, { status: "uploading" });
      let response;
      try {
        response = await uploadDocument(file);
        // A 2xx reply that is not JSON arrives as null.
        if (!response?.status) throw new Error("Unreadable upload reply");
      } catch (error) {
        if (!isWanted(id)) return;
        // A daily limit does not pass while the page waits.
        const isBusy =
          error instanceof ApiError && error.status === 429 && (error.retryAfter ?? 0) <= MAX_BUSY_SECONDS;
        if (!isBusy || retries === MAX_BUSY_RETRIES) return fail(id, uploadError(error));
        update(id, { status: "waiting" });
        await waitWhileBusy();
        return send(id, file, retries + 1);
      }
      if (!isWanted(id)) return;
      if (response.status === "completed") return finish(id, response.document_id, file.name);
      update(id, { status: response.status });
      void follow(id, file.name, response.job_id, response.document_id);
    }

    const added = files.map((file) => {
      const problem = rejection(file);
      const task: UploadTask = {
        id: `upload-${++lastId}`,
        fileName: file.name,
        status: problem ? "failed" : unsentRef.current++ === 0 ? "uploading" : "waiting",
        message: problem,
      };
      return { file, task };
    });
    setUploads((prev) => [...added.map(({ task }) => task), ...prev]);

    for (const { file, task } of added) {
      if (task.status === "failed") continue;
      // The queue must never reject, or every later upload would be skipped.
      queueRef.current = queueRef.current
        .then(() => send(task.id, file))
        .catch(() => fail(task.id, UPLOAD_FAILED))
        .finally(() => {
          unsentRef.current--;
        });
    }
    return queueRef.current;
  }, []);

  /** Remove a task from the page. Nothing is deleted on the server. */
  const dismiss = useCallback((id: string) => {
    dismissedRef.current.add(id);
    setUploads((prev) => prev.filter((t) => t.id !== id));
  }, []);

  return { uploads, uploadFiles, dismiss };
}
