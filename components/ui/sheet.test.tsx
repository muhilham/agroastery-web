// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Sheet, SheetContent } from "./sheet";

// Issue #271 review (MINOR-1): the sheet close shared the dialog's 16px
// target defect and is live on mobile checkout ("Varian produk") and the
// categories sheet.
describe("SheetContent close target", () => {
  it("has a ≥24px hitbox like the dialog close", () => {
    render(
      <Sheet open>
        <SheetContent>
          <p>content</p>
        </SheetContent>
      </Sheet>,
    );
    const close = screen.getByRole("button", { name: "Close" });
    expect(close).toHaveClass("h-8", "w-8");
    expect(close.className).not.toContain("focus:ring-ring"); // dead token class
  });
});
