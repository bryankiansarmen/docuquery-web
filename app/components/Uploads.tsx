import { useEffect, useRef, useState } from "react";
import type { UploadTask } from "../hooks/useUploads";
import { TOAST_MS } from "../hooks/useToast";
import type { UploadStatus } from "../lib/api";
import { CloseIcon, DocIcon } from "./icons";
import { StatusDot } from "./StatusDot";
import { Banner } from "./Toast";

const STATUS_LABELS: Record<UploadStatus, string> = {
  pending: "Queued",
  processing: "Processing",
  completed: "Ready",
  failed: "Failed",
};

export function UploadRow({ task, onDismiss }: { task: UploadTask; onDismiss: () => void }) {
  const inProgress = task.status === "pending" || task.status === "processing";
  return (
    <li className="flex items-start gap-2.5 px-2.5 py-2 rounded-lg bg-gray-50 dark:bg-gray-800/60">
      <DocIcon className="size-4 shrink-0 mt-0.5 text-gray-400" />
      <div className="min-w-0 flex-1">
        <p className="text-sm truncate" title={task.fileName}>
          {task.fileName}
        </p>
        <div className="flex items-start gap-1.5 mt-1 text-[11px] text-gray-500 dark:text-gray-400">
          <span className="h-[1lh] flex items-center">
            <StatusDot status={task.status} />
          </span>
          <p className="min-w-0 wrap-anywhere">
            <span>
              {STATUS_LABELS[task.status]}
              {inProgress && "…"}
            </span>
            {task.message && (
              <>
                {" · "}
                <span>{task.message}</span>
              </>
            )}
          </p>
        </div>
        {inProgress && (
          <div className="mt-1.5 h-1 rounded-full bg-gray-200 dark:bg-gray-700 overflow-hidden">
            <div className="h-full w-1/3 rounded-full bg-blue-500 animate-[indeterminate_1.2s_ease-in-out_infinite]" />
          </div>
        )}
      </div>
      {task.status === "failed" && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label={`Dismiss ${task.fileName}`}
          className="inline-flex size-7 -mr-1 -mt-1 shrink-0 items-center justify-center rounded-md text-gray-500 dark:text-gray-400 hover:bg-gray-200 dark:hover:bg-gray-700 transition-colors"
        >
          <CloseIcon className="size-4" />
        </button>
      )}
    </li>
  );
}

const MAX_NAMES = 3;

function describeFailures(failed: UploadTask[]): string {
  if (failed.length === 1) return `${failed[0].fileName} failed. ${failed[0].message ?? ""}`;
  const names = failed.slice(0, MAX_NAMES).map((task) => task.fileName);
  const others = failed.length - names.length;
  return `${failed.length} uploads failed: ${names.join(", ")}${others > 0 ? ` and ${others} more` : ""}`;
}

/** The uploads that failed lately, newest first. Each failure keeps the earlier ones on screen for longer. */
function useRecentFailures(uploads: UploadTask[]): UploadTask[] {
  const [recentIds, setRecentIds] = useState<string[]>([]);
  const seenRef = useRef(new Set<string>());
  const timerRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    const added = uploads.filter((t) => t.status === "failed" && !seenRef.current.has(t.id)).map((t) => t.id);
    if (added.length === 0) return;
    added.forEach((id) => seenRef.current.add(id));
    setRecentIds((prev) => [...added, ...prev]);
    window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setRecentIds([]), TOAST_MS);
  }, [uploads]);

  useEffect(() => () => window.clearTimeout(timerRef.current), []);

  return recentIds.flatMap((id) => uploads.find((task) => task.id === id) ?? []);
}

const MAX_LOG_ENTRIES = 20;

/** What to tell screen readers about uploads that go on or finish. Failures have their own alert. */
function useProgressLog(uploads: UploadTask[]) {
  const [entries, setEntries] = useState<{ id: number; text: string }[]>([]);
  const previousRef = useRef<UploadTask[]>([]);
  const lastIdRef = useRef(0);

  useEffect(() => {
    const previous = previousRef.current;
    previousRef.current = uploads;
    // A processed upload leaves the list, and so does a failed one that was dismissed.
    const finished = previous
      .filter((task) => task.status !== "failed" && !uploads.some((u) => u.id === task.id))
      .map((task) => `${task.fileName} is ready`);
    const changed = uploads
      .filter((task) => task.status !== "failed" && previous.find((p) => p.id === task.id)?.status !== task.status)
      .map((task) => `${task.fileName}: ${STATUS_LABELS[task.status]}${task.message ? `. ${task.message}` : ""}`);
    const news = [...finished, ...changed].map((text) => ({ id: ++lastIdRef.current, text }));
    if (news.length > 0) setEntries((prev) => [...prev, ...news].slice(-MAX_LOG_ENTRIES));
  }, [uploads]);

  return entries;
}

/** News about uploads. Belongs outside the drawer, which is hidden and silent while closed. */
export function UploadNews({ uploads }: { uploads: UploadTask[] }) {
  const failures = useRecentFailures(uploads);
  const entries = useProgressLog(uploads);
  return (
    <>
      {failures.length > 0 && <Banner type="error">{describeFailures(failures)}</Banner>}
      {/* Entries are added and not replaced, so that none is lost before it is read. */}
      <div role="log" aria-label="Upload progress" className="sr-only">
        {entries.map(({ id, text }) => (
          <p key={id}>{text}</p>
        ))}
      </div>
    </>
  );
}
