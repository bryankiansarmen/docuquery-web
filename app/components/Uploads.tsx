import { useCallback, useEffect, useRef, useState } from "react";
import type { UploadState, UploadTask } from "../hooks/useUploads";
import { TOAST_MS } from "../hooks/useToast";
import { CloseIcon, DocIcon } from "./icons";
import { StatusDot } from "./StatusDot";
import { Banner } from "./Toast";

const STATUS_LABELS: Record<UploadState, string> = {
  waiting: "Waiting",
  uploading: "Uploading",
  pending: "Queued",
  processing: "Processing",
  completed: "Ready",
  failed: "Failed",
};

export function UploadRow({ task, onDismiss }: { task: UploadTask; onDismiss: () => void }) {
  const isWorking = task.status === "uploading" || task.status === "processing";
  const inProgress = isWorking || task.status === "pending";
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
          {/* The key makes it a new element: a page translator may have replaced the text in the old one. */}
          <p key={`${task.status} ${task.message}`} className="min-w-0 wrap-anywhere">
            <span>
              {STATUS_LABELS[task.status]}
              {isWorking && "…"}
            </span>
            {task.message && (
              <>
                {" · "}
                <span>{task.message}</span>
              </>
            )}
          </p>
        </div>
        {/* Without its movement the bar would look like a share of the work done. */}
        {inProgress && (
          <div className="mt-1.5 h-1 rounded-full bg-gray-200 dark:bg-gray-700 overflow-hidden motion-reduce:hidden">
            <div className="h-full w-1/3 rounded-full bg-blue-500 animate-[indeterminate_1.2s_ease-in-out_infinite]" />
          </div>
        )}
      </div>
      {task.status === "failed" && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label={`Dismiss ${task.fileName}`}
          className="inline-flex size-7 -mr-1 -mt-1 max-md:size-10 max-md:-mr-2 max-md:-mt-2 shrink-0 items-center justify-center rounded-md text-gray-500 dark:text-gray-400 hover:bg-gray-200 dark:hover:bg-gray-700 transition-colors"
        >
          <CloseIcon className="size-4" />
        </button>
      )}
    </li>
  );
}

const MAX_NAMES = 3;

const describeFailure = ({ fileName, message = "" }: UploadTask) => `${fileName} failed. ${message}`;

function describeFailures(failed: UploadTask[]): string {
  if (failed.length === 1) return describeFailure(failed[0]);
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

type LogEntry = { id: number; text: string };

/** Entries are added and not replaced or rewritten, so that each is read, and only once. */
function useLog() {
  const [entries, setEntries] = useState<LogEntry[]>([]);
  const lastIdRef = useRef(0);

  const add = useCallback((texts: string[]) => {
    if (texts.length === 0) return;
    const added = texts.map((text) => ({ id: ++lastIdRef.current, text }));
    // Drop old entries only, never one that has just been added.
    setEntries((prev) => [...prev, ...added].slice(-Math.max(MAX_LOG_ENTRIES, added.length)));
  }, []);

  return [entries, add] as const;
}

function Log({ label, entries, assertive }: { label: string; entries: LogEntry[]; assertive?: boolean }) {
  return (
    <div role="log" aria-label={label} aria-live={assertive ? "assertive" : "polite"} className="sr-only">
      {entries.map(({ id, text }) => (
        <p key={id}>{text}</p>
      ))}
    </div>
  );
}

/** News about uploads. Belongs outside the drawer, which is hidden and silent while closed. */
export function UploadNews({ uploads }: { uploads: UploadTask[] }) {
  const recentFailures = useRecentFailures(uploads);
  const [failures, addFailures] = useLog();
  const [progress, addProgress] = useLog();
  const previousRef = useRef<UploadTask[]>([]);
  // A file that the server is too busy for goes back to waiting, again and again.
  const announcedRef = useRef(new Set<string>());

  useEffect(() => {
    const previous = previousRef.current;
    previousRef.current = uploads;
    const changed = uploads.filter((task) => !announcedRef.current.has(`${task.id} ${task.status}`));
    changed.forEach((task) => announcedRef.current.add(`${task.id} ${task.status}`));
    // A processed upload leaves the list, and so does a failed one that was dismissed.
    const finished = previous.filter((task) => task.status !== "failed" && !uploads.some((u) => u.id === task.id));
    addFailures(changed.filter((task) => task.status === "failed").map(describeFailure));
    addProgress([
      ...finished.map((task) => `${task.fileName} is ready`),
      ...changed
        .filter((task) => task.status !== "failed")
        .map((task) => `${task.fileName}: ${STATUS_LABELS[task.status]}`),
    ]);
  }, [uploads, addFailures, addProgress]);

  return (
    <>
      {/* Not announced: its text changes with every failure and every row that is dismissed. */}
      {recentFailures.length > 0 && <Banner type="error">{describeFailures(recentFailures)}</Banner>}
      <Log label="Upload failures" entries={failures} assertive />
      <Log label="Upload progress" entries={progress} />
    </>
  );
}
