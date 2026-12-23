import type { DocumentMeta } from "../lib/api";

type DocumentHeadingProps = {
  /** The open document, if its row is loaded. */
  doc?: DocumentMeta;
  /** Whether a document is open. The row of a restored one may not be loaded. */
  isOpen: boolean;
  hasSession: boolean;
};

export function DocumentHeading({ doc, isOpen, hasSession }: DocumentHeadingProps) {
  return (
    <div className="px-4 py-3 border-b border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 shrink-0 sm:px-6">
      <h1 className="font-medium text-sm truncate" title={doc?.file_name}>
        {doc ? doc.file_name : isOpen ? "Saved document" : "No document selected"}
      </h1>
      <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
        {doc
          ? `${doc.page_count ?? "?"} pages · ${doc.chunk_count ?? "?"} chunks${hasSession ? " · ongoing session" : ""}`
          : isOpen
            ? "Restored from your last visit"
            : "Choose a document from the list to start asking questions"}
      </p>
    </div>
  );
}
