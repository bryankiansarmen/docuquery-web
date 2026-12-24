import { useEffect, useRef, useState } from "react";
import type { LibraryStatus } from "../hooks/useDocuments";
import type { UploadTask } from "../hooks/useUploads";
import type { DocumentMeta } from "../lib/api";
import { formatDate } from "../lib/formatDate";
import { plural } from "../lib/plural";
import { DocIcon, PlusIcon, SpinnerIcon } from "./icons";
import { UploadRow } from "./Uploads";

/**
 * For a button that is busy while `action` runs, and may be gone afterwards.
 * If it had the focus then, `onButtonGone` must find a new place for it.
 */
function useBusyButton(action: () => Promise<unknown>, onButtonGone: () => void) {
  const [busy, setBusy] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const hadFocusRef = useRef(false);

  useEffect(() => {
    if (busy || !hadFocusRef.current) return;
    hadFocusRef.current = false;
    if (!buttonRef.current) onButtonGone();
  }, [busy]);

  async function run() {
    if (busy) return;
    setBusy(true);
    await action();
    hadFocusRef.current = document.activeElement === buttonRef.current;
    setBusy(false);
  }

  // Not really disabled, which would lose the focus. Fade its colours only: opacity would fade the focus ring.
  return { busy, buttonProps: { ref: buttonRef, type: "button" as const, "aria-disabled": busy, onClick: run } };
}

function DocumentRow({ doc, active, onSelect }: { doc: DocumentMeta; active: boolean; onSelect: () => void }) {
  const details = [doc.page_count ? plural(doc.page_count, "page") : "", formatDate(doc.uploaded_at)];
  return (
    <li>
      <button
        type="button"
        onClick={onSelect}
        title={doc.file_name}
        aria-current={active ? "true" : undefined}
        className={`w-full flex items-start gap-2.5 px-2.5 py-2 max-md:min-h-10 rounded-lg text-left transition-colors ${
          active
            ? "bg-blue-50 dark:bg-blue-950/50 ring-1 ring-inset ring-blue-200 dark:ring-blue-900"
            : "hover:bg-gray-100 dark:hover:bg-gray-800/60"
        }`}
      >
        <DocIcon
          className={`size-4 shrink-0 mt-0.5 ${active ? "text-blue-600 dark:text-blue-400" : "text-gray-400"}`}
        />
        <span className="min-w-0 flex-1">
          <span className={`block text-sm truncate ${active ? "text-blue-900 dark:text-blue-200" : ""}`}>
            {doc.file_name}
          </span>
          <span className="block text-[11px] text-gray-600 dark:text-gray-400 mt-0.5">
            {details.filter(Boolean).join(" · ")}
          </span>
        </span>
      </button>
    </li>
  );
}

type DocumentListProps = {
  documents: DocumentMeta[];
  /** How many documents the library holds, shown or not. */
  total: number;
  status: LibraryStatus;
  uploads: UploadTask[];
  activeId: string;
  onSelect: (id: string) => void;
  onFiles: (files: File[]) => void;
  /** Must report its own failure, and never reject. */
  onLoadMore: () => Promise<unknown>;
  /** Must never reject: `status` tells how it went. */
  onRetry: () => Promise<unknown>;
  onDismissUpload: (id: string) => void;
};

export function DocumentList({
  documents,
  total,
  status,
  uploads,
  activeId,
  onSelect,
  onFiles,
  onLoadMore,
  onRetry,
  onDismissUpload,
}: DocumentListProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const uploadRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const shownBeforeRef = useRef<DocumentMeta[]>([]); // when Load more was pressed

  const retry = useBusyButton(onRetry, () => {
    if (documents.length > 0) focusDocument(0);
    else uploadRef.current?.focus();
  });
  const more = useBusyButton(() => {
    shownBeforeRef.current = documents;
    return onLoadMore();
  }, focusFirstNew);

  const failed = status === "error" || retry.busy;
  const hasMore = documents.length < total || more.busy;
  const isEmpty = documents.length === 0;

  function focusDocument(index: number) {
    listRef.current?.children[index]?.querySelector("button")?.focus();
  }

  function focusFirstNew() {
    const before = shownBeforeRef.current;
    // Uploads that finished meanwhile are new as well, but at the top.
    const next = documents.findIndex((d) => d.document_id === before.at(-1)?.document_id) + 1;
    const isNew = (doc: DocumentMeta) => !before.some((d) => d.document_id === doc.document_id);
    focusDocument(next < documents.length ? next : Math.max(0, documents.findIndex(isNew)));
  }

  function chooseFiles() {
    // The large button goes away once there are uploads.
    uploadRef.current?.focus();
    inputRef.current?.click();
  }

  return (
    <section className="flex flex-col min-h-0">
      <div className="px-4 pt-4 pb-2 flex items-center justify-between shrink-0">
        <h2 className="text-[11px] font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">
          Documents
        </h2>
        <button
          ref={uploadRef}
          type="button"
          onClick={chooseFiles}
          className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/50 px-2 py-1 max-md:min-h-10 max-md:px-3 rounded-md transition-colors"
        >
          <PlusIcon className="size-3.5" />
          Upload
        </button>
        <input
          ref={inputRef}
          type="file"
          multiple
          accept=".pdf,application/pdf"
          className="hidden"
          onChange={(event) => {
            onFiles(Array.from(event.target.files ?? []));
            event.target.value = ""; // or choosing the same file again would do nothing
          }}
        />
      </div>

      <div
        className={
          !failed
            ? ""
            : isEmpty
              ? "flex flex-col items-center gap-2 px-4 py-6 text-center"
              : "mx-2 mb-1 flex items-center justify-between gap-2 rounded-lg bg-red-50 dark:bg-red-900/30 px-2.5 py-1.5"
        }
      >
        <p className={`text-xs ${isEmpty ? "" : "text-red-700 dark:text-red-300"}`}>
          {failed && (retry.busy ? "Loading your documents…" : "Couldn't load your documents")}
        </p>
        {failed && (
          <button
            {...retry.buttonProps}
            className="shrink-0 text-xs font-medium px-2.5 py-1 max-md:min-h-10 rounded-md border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors aria-disabled:text-gray-900/50 dark:aria-disabled:text-gray-100/50 aria-disabled:cursor-default"
          >
            {retry.busy ? "Loading…" : "Try again"}
          </button>
        )}
      </div>

      <div className="px-2 pt-1 pb-2 space-y-1 overflow-y-auto overscroll-contain min-h-0">
        {uploads.length > 0 && (
          <ul aria-label="Uploads" className="space-y-1">
            {uploads.map((task) => (
              <UploadRow
                key={task.id}
                task={task}
                onDismiss={() => {
                  onDismissUpload(task.id);
                  uploadRef.current?.focus();
                }}
              />
            ))}
          </ul>
        )}

        {status === "loading" && isEmpty && (
          <div className="flex flex-col items-center justify-center gap-2 py-8" role="status">
            <SpinnerIcon className="size-8" />
            {/* Without its movement the spinner says nothing. */}
            <span className="motion-safe:sr-only text-xs text-gray-500 dark:text-gray-400">Loading…</span>
          </div>
        )}

        {status === "ready" && isEmpty && uploads.length === 0 && (
          <button
            type="button"
            onClick={chooseFiles}
            className="w-full flex flex-col items-center gap-2 rounded-xl border-2 border-dashed border-gray-300 dark:border-gray-700 px-4 py-6 text-gray-500 dark:text-gray-400 hover:border-blue-400 hover:text-blue-600 dark:hover:border-blue-500 dark:hover:text-blue-400 transition-colors"
          >
            <DocIcon className="size-6" />
            <span className="text-xs font-medium">Upload a PDF</span>
            <span className="text-[11px]">Your documents appear here</span>
          </button>
        )}

        {!isEmpty && (
          <ul ref={listRef} aria-label="Documents" className="space-y-1">
            {documents.map((doc) => (
              <DocumentRow
                key={doc.document_id}
                doc={doc}
                active={doc.document_id === activeId}
                onSelect={() => onSelect(doc.document_id)}
              />
            ))}
          </ul>
        )}

        {hasMore && (
          <button
            {...more.buttonProps}
            className="w-full px-2.5 py-2 max-md:min-h-10 rounded-lg text-xs font-medium text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/50 transition-colors aria-disabled:text-blue-600/50 dark:aria-disabled:text-blue-400/50 aria-disabled:cursor-default"
          >
            {more.busy ? "Loading…" : "Load more"}
          </button>
        )}
      </div>
    </section>
  );
}
