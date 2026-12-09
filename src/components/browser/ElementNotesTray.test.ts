import { describe, expect, it } from "vitest";
import { notesMessage } from "./ElementNotesTray";

describe("notesMessage", () => {
  it("lists each page's notes with what the person wrote", () => {
    const text = notesMessage([
      { id: "a", selector: "main > button", label: 'button "Buy"', text: "Buy now", url: "https://shop.test/item" },
      { id: "b", selector: "input#qty", label: "input", text: "", url: "https://shop.test/item" },
      { id: "c", selector: "footer", label: "footer", text: "", url: "https://shop.test/" },
    ], { a: "  Make this green  ", c: "" });
    expect(text).toBe([
      "Notes on https://shop.test/item:",
      '1. button "Buy" (main > button) "Buy now"',
      "   Note: Make this green",
      "2. input (input#qty)",
      "",
      "Notes on https://shop.test/:",
      "3. footer (footer)",
    ].join("\n"));
  });
});
