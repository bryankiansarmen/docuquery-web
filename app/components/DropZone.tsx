import { useEffect, useRef, useState } from "react";
import { DocIcon } from "./icons";

// Browsers repeat dragover at least every 350 ms, also while the pointer rests.
const DRAG_ENDED_MS = 1000;

const holdsFiles = (event: DragEvent) => event.dataTransfer?.types.includes("Files") ?? false;

const isEditable = (target: EventTarget | null) =>
  target instanceof Element && target.closest("input:enabled, textarea:enabled, [contenteditable]") !== null;

/** Takes files dropped anywhere on the page. Text and links can only be dropped where one can type. */
export function DropZone({ onFiles }: { onFiles: (files: File[]) => void }) {
  const [isDragging, setIsDragging] = useState(false);
  const onFilesRef = useRef(onFiles);

  useEffect(() => {
    onFilesRef.current = onFiles;
  });

  useEffect(() => {
    let timer: number | undefined;
    let current: EventTarget | null = null; // the element under the pointer

    function end() {
      window.clearTimeout(timer);
      setIsDragging(false);
    }

    /** The browser may open a dropped link in place of the page. */
    function refuse(event: DragEvent) {
      if (isEditable(event.target)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "none";
    }

    function handleDrag(event: DragEvent) {
      if (!holdsFiles(event)) return refuse(event);
      event.preventDefault(); // or the browser would open the dropped file
      event.dataTransfer!.dropEffect = "copy";
      if (event.type === "dragenter") current = event.target;
      setIsDragging(true);
      // Not every cancelled drag is reported, for one if the element under it is gone.
      window.clearTimeout(timer);
      timer = window.setTimeout(end, DRAG_ENDED_MS);
    }

    function handleLeave(event: DragEvent) {
      // The next element is entered before this one is left, unless the drag left the window.
      if (event.target === current) end();
    }

    function handleDrop(event: DragEvent) {
      if (!holdsFiles(event)) return refuse(event);
      event.preventDefault();
      end();
      onFilesRef.current(Array.from(event.dataTransfer!.files));
    }

    window.addEventListener("dragenter", handleDrag);
    window.addEventListener("dragover", handleDrag);
    window.addEventListener("dragleave", handleLeave);
    window.addEventListener("drop", handleDrop);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("dragenter", handleDrag);
      window.removeEventListener("dragover", handleDrag);
      window.removeEventListener("dragleave", handleLeave);
      window.removeEventListener("drop", handleDrop);
    };
  }, []);

  if (!isDragging) return null;
  return (
    <div
      aria-hidden
      className="fixed inset-0 z-50 p-4 pointer-events-none bg-white/80 dark:bg-gray-950/80 backdrop-blur-sm"
    >
      <div className="h-full flex flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed border-blue-500 bg-blue-50/60 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300">
        <DocIcon className="size-10" />
        <p className="text-lg font-medium">Drop PDFs to upload</p>
      </div>
    </div>
  );
}
