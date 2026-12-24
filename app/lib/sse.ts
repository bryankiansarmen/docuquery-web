/**
 * Parse a server-sent event stream. Comment lines are ignored, and so is an
 * event the stream ends in the middle of. Stopping early cancels the stream.
 */
export async function* readSse(
  body: ReadableStream<Uint8Array>,
): AsyncGenerator<{ event: string; data: string }> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let event = "";
  let data: string[] = [];

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return;
      buffer += decoder.decode(value, { stream: true });

      const lines = buffer.split("\n");
      // The last piece has no newline yet; a CRLF may still be split there.
      buffer = lines.pop() ?? "";

      for (const rawLine of lines) {
        const line = rawLine.replace(/\r$/, "");
        if (line === "") {
          if (data.length) yield { event: event || "message", data: data.join("\n") };
          event = "";
          data = [];
          continue;
        }
        // A comment line starts with ":", which leaves the field name empty.
        const [field] = line.split(":", 1);
        const fieldValue = line.slice(field.length + 1).replace(/^ /, "");
        if (field === "event") event = fieldValue;
        else if (field === "data") data.push(fieldValue);
      }
    }
  } finally {
    // Not awaited: the consumer must not wait on the connection closing.
    reader.cancel().catch(() => {});
  }
}
