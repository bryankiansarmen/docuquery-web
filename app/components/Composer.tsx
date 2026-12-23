import { useId, useState, type KeyboardEvent } from "react";

const MAX_LENGTH = 4000;
const COUNTER_FROM = 3600;

const formatCount = (count: number) => count.toLocaleString("en");

/** Enter may confirm Japanese or Chinese characters rather than end the question. */
function isComposing(event: KeyboardEvent): boolean {
  // Safari ends the composition before this event, and only the key code tells.
  return event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229;
}

type ComposerProps = {
  disabled: boolean;
  /** An answer is on its way, so it can be stopped but nothing can be sent. */
  busy: boolean;
  /** What to call the open document. Without one, no document is open. */
  documentName?: string;
  onSend: (text: string) => void;
  onStop: () => void;
};

export function Composer({ disabled, busy, documentName, onSend, onStop }: ComposerProps) {
  const [draft, setDraft] = useState("");
  const counterId = useId();
  const canSend = !disabled && !busy && draft.trim() !== "";
  const showCounter = draft.length >= COUNTER_FROM;

  function submit() {
    if (!canSend) return;
    onSend(draft);
    setDraft("");
  }

  return (
    <form
      className="max-w-3xl mx-auto"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <div className="flex items-end gap-2">
        {/* An invisible copy of the draft gives the textarea its height, up to six lines.
            Padding, border and type must match, so that both wrap alike. */}
        <div
          data-draft={draft}
          className="grid flex-1 min-w-0 after:content-[attr(data-draft)_'_'] after:invisible after:overflow-hidden after:whitespace-pre-wrap after:wrap-break-word after:max-h-[calc(8.75rem+2px)] after:col-start-1 after:row-start-1 after:border after:px-4 after:py-2.5 after:text-sm"
        >
          <textarea
            rows={1}
            value={draft}
            maxLength={MAX_LENGTH}
            disabled={disabled}
            aria-label={`Ask a question about ${documentName ?? "your documents"}`}
            aria-describedby={showCounter ? counterId : undefined}
            placeholder={documentName ? "Type your question…" : "Select a document to start"}
            enterKeyHint="send"
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.shiftKey || isComposing(event)) return;
              event.preventDefault();
              submit();
            }}
            className="col-start-1 row-start-1 rounded-xl border px-4 py-2.5 text-sm resize-none border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-50"
          />
        </div>
        {/* One button, so that it keeps the focus when it changes. */}
        <button
          type="submit"
          disabled={!busy && !canSend}
          onClick={(event) => {
            // The second click of a double click was meant for what the button was before.
            const isRepeat = event.detail > 1;
            // Submitting is up to the browser, which acts once Stop has become Send again.
            if (busy || isRepeat) event.preventDefault();
            if (busy && !isRepeat) onStop();
          }}
          className="px-4 py-2.5 rounded-xl border border-transparent bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {busy ? "Stop" : "Send"}
        </button>
      </div>
      <div className={`flex justify-end gap-2 text-xs text-gray-500 dark:text-gray-400 ${showCounter ? "mt-1.5" : ""}`}>
        <span aria-live="polite">{draft.length >= MAX_LENGTH && "Character limit reached"}</span>
        {showCounter && (
          <span id={counterId} className="tabular-nums">
            {formatCount(draft.length)} / {formatCount(MAX_LENGTH)}
          </span>
        )}
      </div>
    </form>
  );
}
