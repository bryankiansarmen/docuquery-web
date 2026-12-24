import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { DocumentHeading } from "../../app/components/DocumentHeading";

const doc = { document_id: "a", file_name: "a.pdf", uploaded_at: "", chunk_count: 1 };

describe("DocumentHeading", () => {
  it.each([
    [1, "1 page"],
    [2, "2 pages"],
  ])("says how long a document of %i page(s) is, and nothing else", (page_count, words) => {
    render(<DocumentHeading doc={{ ...doc, page_count }} isOpen />);

    expect(screen.getByRole("heading", { level: 1 }).nextElementSibling?.textContent).toBe(words);
  });
});
