import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { RestingPeriod } from "./index";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { RoastAgeHeader, RoastAgeSkeleton } from "./header";

const { mockReplace, mockParams } = vi.hoisted(() => ({
  mockReplace: vi.fn(),
  mockParams: { value: {} as Record<string, string> },
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: mockReplace }),
  useSearchParams: () => new URLSearchParams(mockParams.value),
}));

// Issue #271: URL sync is debounced (250ms). These tests use REAL timers for
// setTimeout (fake timers here only pin Date), so waitFor() sees the trailing
// navigation fire.
const flushUrlSync = () =>
  waitFor(() => expect(mockReplace).toHaveBeenCalled(), { timeout: 1000 });

describe("RestingPeriod", () => {
  beforeEach(() => {
    mockReplace.mockClear();
    mockParams.value = {};
    vi.useFakeTimers({ toFake: ["Date"] });
    // 2026-08-18T10:00:00Z = 2026-08-18 17:00 WIB
    vi.setSystemTime(new Date("2026-08-18T10:00:00Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows empty state prompting for a roast date when param is absent", () => {
    render(<RestingPeriod />);
    expect(screen.getByText(/enter.*roast date/i)).toBeInTheDocument();
    expect(screen.queryByText(/day 3/i)).not.toBeInTheDocument();
  });

  it("uses stronger contrast class for helper and empty-state text", () => {
    render(<RestingPeriod />);

    expect(screen.getByText(/enter your roast date above to see the resting milestones/i)).toHaveClass(
      "text-stone-200"
    );
  });

  it("ignores an invalid roast param and shows empty state", () => {
    mockParams.value = { roast: "not-a-date" };
    render(<RestingPeriod />);
    expect(screen.getByText(/enter.*roast date/i)).toBeInTheDocument();
  });

  it("shows today's day count for a valid roast date", () => {
    mockParams.value = { roast: "2026-08-04" };
    render(<RestingPeriod />);
    expect(screen.getByText(/today is day 14 since roast/i)).toBeInTheDocument();
    expect(screen.getByText(/roasted on 4 Agustus 2026/i)).toBeInTheDocument();
  });

  it("shows day 0 banner on the roast day itself", () => {
    mockParams.value = { roast: "2026-08-18" };
    render(<RestingPeriod />);
    expect(screen.getByText(/today is roast day/i)).toBeInTheDocument();
  });

  it("renders singular '1 day' on day one (issue #271)", () => {
    mockParams.value = { roast: "2026-08-17" };
    render(<RestingPeriod />);
    expect(screen.getByText("1 day")).toBeInTheDocument();
    expect(screen.queryByText("1 days")).not.toBeInTheDocument();
    expect(screen.getByText(/today is day 1 since roast/i)).toBeInTheDocument();
  });

  it("shows not roasted yet for a future roast date", () => {
    mockParams.value = { roast: "2026-08-20" };
    render(<RestingPeriod />);
    expect(screen.getByText(/not roasted yet/i)).toBeInTheDocument();
  });

  it("renders all four milestones with dates and statuses", () => {
    mockParams.value = { roast: "2026-08-04" };
    render(<RestingPeriod />);

    const day3 = screen.getByText("Day 3").closest("div");
    expect(day3).toHaveTextContent("7 Agustus 2026");
    expect(day3).toHaveTextContent("11 days ago");

    const day7 = screen.getByText("Day 7").closest("div");
    expect(day7).toHaveTextContent("11 Agustus 2026");
    expect(day7).toHaveTextContent("7 days ago");

    const day14 = screen.getByText("Day 14").closest("div");
    expect(day14).toHaveTextContent("18 Agustus 2026");
    expect(day14).toHaveTextContent("Today");

    const day21 = screen.getByText("Day 21").closest("div");
    expect(day21).toHaveTextContent("25 Agustus 2026");
    expect(day21).toHaveTextContent("In 7 days");
  });

  it("updates the URL param when the date input changes", async () => {
    render(<RestingPeriod />);
    fireEvent.change(screen.getByLabelText(/roast date/i), {
      target: { value: "2026-08-04" },
    });
    await flushUrlSync();
    expect(mockReplace).toHaveBeenCalledWith(
      "/roast-age/?roast=2026-08-04",
      { scroll: false }
    );
  });

  it("removes the param when the date input is cleared", async () => {
    mockParams.value = { roast: "2026-08-04" };
    render(<RestingPeriod />);
    fireEvent.change(screen.getByLabelText(/roast date/i), { target: { value: "" } });
    await flushUrlSync();
    expect(mockReplace).toHaveBeenCalledWith("/roast-age/", { scroll: false });
  });

  it("coalesces rapid keystrokes into a single navigation (issue #271)", async () => {
    mockParams.value = { roast: "2026-08-04" };
    render(<RestingPeriod />);
    const input = screen.getByLabelText(/coffee name/i);
    fireEvent.change(input, { target: { value: "G" } });
    fireEvent.change(input, { target: { value: "Ga" } });
    fireEvent.change(input, { target: { value: "Gay" } });
    await flushUrlSync();
    await new Promise((r) => setTimeout(r, 150));
    expect(mockReplace).toHaveBeenCalledTimes(1);
    expect(mockReplace).toHaveBeenCalledWith(
      "/roast-age/?roast=2026-08-04&coffee=Gay",
      { scroll: false }
    );
  });

  it("copies the current URL and shows feedback", async () => {
    mockParams.value = { roast: "2026-08-04" };
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    render(<RestingPeriod />);
    fireEvent.click(screen.getByRole("button", { name: /copy link/i }));
    expect(await screen.findByText(/copied!/i)).toBeInTheDocument();
    expect(writeText).toHaveBeenCalledWith(
      `${window.location.origin}/roast-age/?roast=2026-08-04`,
    );
  });

  it("shows a readonly URL fallback when the clipboard API fails", async () => {
    mockParams.value = { roast: "2026-08-04" };
    const writeText = vi.fn().mockRejectedValue(new Error("denied"));
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    render(<RestingPeriod />);
    fireEvent.click(screen.getByRole("button", { name: /copy link/i }));
    const input = await screen.findByLabelText(/copy manually/i);
    expect(input).toHaveValue(
      `${window.location.origin}/roast-age/?roast=2026-08-04`,
    );
  });

  it("shows coffee name under the header when param present", () => {
    mockParams.value = { roast: "2026-08-04", coffee: "Toraja Sapan" };
    render(<RestingPeriod />);
    expect(screen.getByText("Toraja Sapan")).toBeInTheDocument();
  });

  it("hides coffee name when param absent", () => {
    mockParams.value = { roast: "2026-08-04" };
    render(<RestingPeriod />);
    expect(screen.queryByText("Toraja Sapan")).not.toBeInTheDocument();
  });

  it("ignores whitespace-only coffee param", () => {
    mockParams.value = { roast: "2026-08-04", coffee: "   " };
    render(<RestingPeriod />);
    expect(screen.queryByText(/toraja/i)).not.toBeInTheDocument();
  });

  it("renders custom rest target card when days param valid", () => {
    mockParams.value = { roast: "2026-08-04", days: "10" };
    render(<RestingPeriod />);
    const card = screen.getByText("Rest target — 10 days").closest("div");
    expect(card).toHaveTextContent("14 Agustus 2026");
    expect(card).toHaveTextContent("4 days ago");
  });

  it("hides custom rest target card when days param invalid", () => {
    mockParams.value = { roast: "2026-08-04", days: "abc" };
    render(<RestingPeriod />);
    expect(screen.queryByText(/rest target/i)).not.toBeInTheDocument();
  });

  it("hides custom rest target card when days param out of range", () => {
    mockParams.value = { roast: "2026-08-04", days: "400" };
    render(<RestingPeriod />);
    expect(screen.queryByText(/rest target/i)).not.toBeInTheDocument();
  });

  it("clamps typed rest days above 365 instead of wiping the field (issue #271)", async () => {
    mockParams.value = { roast: "2026-08-04" };
    render(<RestingPeriod />);
    const input = screen.getByLabelText(/rest days/i) as HTMLInputElement;
    fireEvent.change(input, { target: { value: "400" } });
    expect(input.value).toBe("365");
    await flushUrlSync();
    expect(mockReplace).toHaveBeenCalledWith(
      "/roast-age/?roast=2026-08-04&days=365",
      { scroll: false }
    );
  });

  it("floors below-minimum rest days to 1 (value stays URL-consistent, never wiped)", async () => {
    // Issue #271 review (MAJOR-2): a real router would drop days=0 from the
    // URL and the sync effect would then wipe the field. Normalizing on input
    // means field and URL can never disagree.
    mockParams.value = { roast: "2026-08-04" };
    render(<RestingPeriod />);
    const input = screen.getByLabelText(/rest days/i) as HTMLInputElement;
    fireEvent.change(input, { target: { value: "0" } });
    expect(input.value).toBe("1");
    await flushUrlSync();
    expect(mockReplace).toHaveBeenLastCalledWith(
      "/roast-age/?roast=2026-08-04&days=1",
      { scroll: false },
    );
  });

  it("takes the integer part of decimal rest days", async () => {
    mockParams.value = { roast: "2026-08-04" };
    render(<RestingPeriod />);
    const input = screen.getByLabelText(/rest days/i) as HTMLInputElement;
    fireEvent.change(input, { target: { value: "12.5" } });
    expect(input.value).toBe("12");
    await flushUrlSync();
    expect(mockReplace).toHaveBeenLastCalledWith(
      "/roast-age/?roast=2026-08-04&days=12",
      { scroll: false },
    );
  });

  it("updates coffee param in URL when name input changes", async () => {
    mockParams.value = { roast: "2026-08-04" };
    render(<RestingPeriod />);
    fireEvent.change(screen.getByLabelText(/coffee name/i), {
      target: { value: "Gayo" },
    });
    await flushUrlSync();
    expect(mockReplace).toHaveBeenCalledWith(
      "/roast-age/?roast=2026-08-04&coffee=Gayo",
      { scroll: false }
    );
  });

  it("removes coffee param from URL when name input cleared", async () => {
    mockParams.value = { roast: "2026-08-04", coffee: "Gayo" };
    render(<RestingPeriod />);
    fireEvent.change(screen.getByLabelText(/coffee name/i), {
      target: { value: "" },
    });
    await flushUrlSync();
    expect(mockReplace).toHaveBeenCalledWith(
      "/roast-age/?roast=2026-08-04",
      { scroll: false }
    );
  });

  it("updates days param in URL when rest days input changes", async () => {
    mockParams.value = { roast: "2026-08-04" };
    render(<RestingPeriod />);
    fireEvent.change(screen.getByLabelText(/rest days/i), {
      target: { value: "12" },
    });
    await flushUrlSync();
    expect(mockReplace).toHaveBeenCalledWith(
      "/roast-age/?roast=2026-08-04&days=12",
      { scroll: false }
    );
  });

  it("removes days param from URL when rest days input cleared", async () => {
    mockParams.value = { roast: "2026-08-04", days: "12" };
    render(<RestingPeriod />);
    fireEvent.change(screen.getByLabelText(/rest days/i), {
      target: { value: "" },
    });
    await flushUrlSync();
    expect(mockReplace).toHaveBeenCalledWith(
      "/roast-age/?roast=2026-08-04",
      { scroll: false }
    );
  });

  it("keeps coffee param when roast changes right after coffee input", async () => {
    mockParams.value = { roast: "2026-08-04" };
    render(<RestingPeriod />);
    fireEvent.change(screen.getByLabelText(/coffee name/i), {
      target: { value: "Gayo" },
    });
    fireEvent.change(screen.getByLabelText(/roast date/i), {
      target: { value: "2026-08-11" },
    });
    await flushUrlSync();
    expect(mockReplace).toHaveBeenLastCalledWith(
      "/roast-age/?roast=2026-08-11&coffee=Gayo",
      { scroll: false }
    );
    expect(mockReplace).toHaveBeenCalledTimes(1);
  });

  it("encodes special characters in coffee param", async () => {
    mockParams.value = { roast: "2026-08-04" };
    render(<RestingPeriod />);
    fireEvent.change(screen.getByLabelText(/coffee name/i), {
      target: { value: "Gayo & Blend" },
    });
    await flushUrlSync();
    expect(mockReplace).toHaveBeenCalledWith(
      "/roast-age/?roast=2026-08-04&coffee=Gayo+%26+Blend",
      { scroll: false }
    );
  });
});

describe("RestingPeriod QR save", () => {
  beforeEach(() => {
    mockReplace.mockClear();
    mockParams.value = {};
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-08-18T10:00:00Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    window.history.replaceState({}, "", "/");
  });

  it("Save QR button is disabled when no roast date", () => {
    mockParams.value = {};
    render(<RestingPeriod />);
    expect(screen.getByRole("button", { name: /save qr/i })).toBeDisabled();
  });

  it("Save QR button is enabled when roast date set", () => {
    mockParams.value = { roast: "2026-08-04" };
    render(<RestingPeriod />);
    expect(screen.getByRole("button", { name: /save qr/i })).toBeEnabled();
  });

  it("opens dialog with QR and encoded URL on Save QR click", async () => {
    mockParams.value = { roast: "2026-08-04", coffee: "Toraja" };
    window.history.replaceState({}, "", "/roast-age/?roast=2026-08-04&coffee=Toraja");
    render(<RestingPeriod />);
    fireEvent.click(screen.getByRole("button", { name: /save qr/i }));
    expect(await screen.findByText(/QR Code — Toraja/i)).toBeInTheDocument();
    expect(document.querySelector("svg")).toBeInTheDocument();
    expect(screen.getByText(/roast=2026-08-04&coffee=Toraja/)).toBeInTheDocument();
    // Issue #271 review (MAJOR-3): text-muted-foreground was a dead class —
    // description rendered black on the #1A1A1A dialog.
    expect(screen.getByText(/scan to open/i)).toHaveClass("text-stone-400");
  });

  it("dialog title is 'QR Code' when no coffee name", async () => {
    mockParams.value = { roast: "2026-08-04" };
    render(<RestingPeriod />);
    fireEvent.click(screen.getByRole("button", { name: /save qr/i }));
    expect(await screen.findByText(/^QR Code$/i)).toBeInTheDocument();
  });

  it("dialog close button meets the 24px target floor (issue #271)", async () => {
    mockParams.value = { roast: "2026-08-04" };
    render(<RestingPeriod />);
    fireEvent.click(screen.getByRole("button", { name: /save qr/i }));
    const close = await screen.findByRole("button", { name: "Close" });
    // h-8/w-8 = 32px box; class assertion is the proxy jsdom allows.
    expect(close).toHaveClass("h-8", "w-8");
  });

  it("copies the state-derived URL while the debounced replace is still pending", async () => {
    // Issue #271 review (MAJOR-1): location.href lags input by
    // debounce+commit (measured 320ms live; under the mocked router it never
    // updates at all). Copy must reflect what the user sees NOW.
    mockParams.value = { roast: "2026-08-04" };
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    render(<RestingPeriod />);
    fireEvent.change(screen.getByLabelText(/coffee name/i), {
      target: { value: "Gayo Wine Natural" },
    });
    fireEvent.click(screen.getByRole("button", { name: /copy link/i }));
    expect(writeText).toHaveBeenCalledWith(
      `${window.location.origin}/roast-age/?roast=2026-08-04&coffee=Gayo+Wine+Natural`,
    );
  });

  it("cancels a pending URL sync on unmount", async () => {
    mockParams.value = { roast: "2026-08-04" };
    const { unmount } = render(<RestingPeriod />);
    fireEvent.change(screen.getByLabelText(/coffee name/i), {
      target: { value: "Gayo" },
    });
    unmount();
    await new Promise((r) => setTimeout(r, 400));
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it("shows a status message when the 2d context is unavailable", async () => {
    class LoadImage {
      onload: (() => void) | null = null;
      src = "";
      constructor() {
        setTimeout(() => this.onload?.(), 0);
      }
    }
    vi.stubGlobal("Image", LoadImage);
    const origGetContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = (() =>
      null) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    try {
      mockParams.value = { roast: "2026-08-04" };
      render(<RestingPeriod />);
      fireEvent.click(screen.getByRole("button", { name: /save qr/i }));
      const dialog = await screen.findByRole("dialog");
      fireEvent.click(within(dialog).getByText(/download png/i));
      expect(await screen.findByRole("status")).toHaveTextContent(/screenshot/i);
    } finally {
      HTMLCanvasElement.prototype.getContext = origGetContext;
      vi.unstubAllGlobals();
    }
  });

  it("uses singular 'day' on the Rest target card at one day", () => {
    // Round-3 MINOR-F1: same plural class as the hero, on the card label.
    mockParams.value = { roast: "2026-08-04", days: "1" };
    render(<RestingPeriod />);
    expect(screen.getByText(/Rest target — 1 day/)).toBeInTheDocument();
    expect(screen.queryByText(/Rest target — 1 days/)).not.toBeInTheDocument();
  });

  it("keeps the typed roast date in the field even before the URL commits", () => {
    // Round-3 sabotage pin (M-R3c): the date input is controlled by state.
    mockParams.value = { roast: "2026-08-04" };
    render(<RestingPeriod />);
    fireEvent.change(screen.getByLabelText(/roast date/i), {
      target: { value: "2026-08-11" },
    });
    expect(
      (screen.getByLabelText(/roast date/i) as HTMLInputElement).value,
    ).toBe("2026-08-11");
  });

  it("normalizes whitespace in the coffee param on navigation", () => {
    // Round-3 MINOR-F3: sync mirrors parseCoffeeName, not the raw param.
    mockParams.value = { roast: "2026-08-04", coffee: "  Toraja  " };
    const { rerender } = render(<RestingPeriod />);
    mockParams.value = { roast: "2026-08-04", coffee: "  Gayo Wine  " };
    rerender(<RestingPeriod />);
    expect(
      (screen.getByLabelText(/coffee name/i) as HTMLInputElement).value,
    ).toBe("Gayo Wine");
  });

  it("caps coffee names at 60 characters in the URL param", async () => {
    // Round-3 sabotage pin (M-B1): parseCoffeeName cap feeds buildQuery.
    mockParams.value = { roast: "2026-08-04" };
    render(<RestingPeriod />);
    fireEvent.change(screen.getByLabelText(/coffee name/i), {
      target: { value: "A".repeat(70) },
    });
    await flushUrlSync();
    expect(mockReplace).toHaveBeenLastCalledWith(
      `/roast-age/?roast=2026-08-04&coffee=${"A".repeat(60)}`,
      { scroll: false },
    );
  });

  it("binds the QRCode svg payload to shareHref (source pin)", () => {
    // Round-3 sabotage pin (M-C4): react-qr-code renders only paths, so the
    // svg value prop cannot be asserted through the DOM — pin the source.
    const src = readFileSync(
      resolve(process.cwd(), "components/roast-age/index.tsx"),
      "utf8",
    );
    expect(src).toMatch(/<QRCode\s+value=\{shareHref\}/);
  });

  it("reserves close-box space and wraps long titles (round-3 F2 pins)", async () => {
    mockParams.value = { roast: "2026-08-04", coffee: "X".repeat(57) };
    render(<RestingPeriod />);
    fireEvent.click(screen.getByRole("button", { name: /save qr/i }));
    const heading = await screen.findByRole("heading", { name: /QR Code/i });
    expect(heading.className).toContain("break-words");
    expect(heading.parentElement?.className).toContain("pr-10");
    expect(heading.parentElement?.className).toContain("min-w-0");
  });

  it("keeps a freshly picked roast date when another field is edited inside the debounce window", async () => {
    // Round-2 review (NEW-MAJOR): roast had no local state mirror, so a date
    // picked <250ms before a coffee keystroke was silently dropped and the
    // input snapped back to the old date.
    mockParams.value = { roast: "2026-08-04" };
    render(<RestingPeriod />);
    fireEvent.change(screen.getByLabelText(/roast date/i), {
      target: { value: "2026-08-11" },
    });
    await new Promise((r) => setTimeout(r, 100));
    fireEvent.change(screen.getByLabelText(/coffee name/i), {
      target: { value: "Gayo" },
    });
    await flushUrlSync();
    expect(mockReplace).toHaveBeenLastCalledWith(
      "/roast-age/?roast=2026-08-11&coffee=Gayo",
      { scroll: false },
    );
  });

  it("copies the state-derived roast while the replace is still pending", async () => {
    mockParams.value = { roast: "2026-08-04" };
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    render(<RestingPeriod />);
    fireEvent.change(screen.getByLabelText(/roast date/i), {
      target: { value: "2026-09-01" },
    });
    fireEvent.click(screen.getByRole("button", { name: /copy link/i }));
    expect(writeText).toHaveBeenCalledWith(
      `${window.location.origin}/roast-age/?roast=2026-09-01`,
    );
  });

  it("QR dialog reflects current field values, not the last committed URL", async () => {
    // Round-2 sabotage coverage (M-A/M-L): QR value, caption and title must
    // come from state even though the router never commits in tests.
    mockParams.value = { roast: "2026-08-04", coffee: "Toraja" };
    render(<RestingPeriod />);
    fireEvent.change(screen.getByLabelText(/coffee name/i), {
      target: { value: "Gayo" },
    });
    fireEvent.click(screen.getByRole("button", { name: /save qr/i }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/coffee=Gayo/)).toBeInTheDocument();
    expect(
      within(dialog).getByRole("heading", { name: /QR Code — Gayo/i }),
    ).toBeInTheDocument();
  });

  it("renders the Rest-target card immediately when days change", () => {
    mockParams.value = { roast: "2026-08-04" };
    render(<RestingPeriod />);
    fireEvent.change(screen.getByLabelText(/rest days/i), {
      target: { value: "9" },
    });
    expect(screen.getByText(/Rest target — 9 days/)).toBeInTheDocument();
  });

  it("normalizes hand-crafted URL params on navigation instead of showing raw values", () => {
    mockParams.value = { roast: "2026-08-04", days: "10" };
    const { rerender } = render(<RestingPeriod />);
    mockParams.value = { roast: "2026-08-04", days: "400" };
    rerender(<RestingPeriod />);
    // parseRestDays rejects 400 -> field is empty, not "400".
    expect(
      (screen.getByLabelText(/rest days/i) as HTMLInputElement).value,
    ).toBe("");
    mockParams.value = { roast: "2026-08-04", days: "abc" };
    rerender(<RestingPeriod />);
    expect(
      (screen.getByLabelText(/rest days/i) as HTMLInputElement).value,
    ).toBe("");
  });

  it("downloads PNG on Download button click", async () => {
    mockParams.value = { roast: "2026-08-04" };
    const toDataURL = vi.fn().mockReturnValue("data:image/png;base64,FAKE");
    const anchorClick = vi.fn();
    const origCreate = document.createElement.bind(document);
    const createElSpy = vi.spyOn(document, "createElement").mockImplementation((tag: string) => {
      if (tag === "canvas") {
        const c = origCreate("canvas");
        c.getContext = vi.fn().mockReturnValue({
          fillRect: vi.fn(),
          drawImage: vi.fn(),
          fillStyle: "",
        }) as any;
        c.toDataURL = toDataURL;
        return c;
      }
      if (tag === "a") {
        const a = origCreate("a");
        a.click = anchorClick;
        return a;
      }
      return origCreate(tag);
    });
    const OrigImage = globalThis.Image;
    class FakeImage {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      private _src = "";
      set src(v: string) {
        this._src = v;
        Promise.resolve().then(() => this.onload && this.onload());
      }
      get src() {
        return this._src;
      }
    }
    vi.stubGlobal("Image", FakeImage);

    render(<RestingPeriod />);
    fireEvent.click(screen.getByRole("button", { name: /save qr/i }));
    const dlBtn = await screen.findByRole("button", { name: /download png/i });
    fireEvent.click(dlBtn);
    await waitFor(() => expect(anchorClick).toHaveBeenCalled());

    expect(toDataURL).toHaveBeenCalledWith("image/png");
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    createElSpy.mockRestore();
    vi.stubGlobal("Image", OrigImage);
  });

  it("shows a status message when PNG export fails (issue #271)", async () => {
    mockParams.value = { roast: "2026-08-04" };
    const OrigImage = globalThis.Image;
    class FailingImage {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      private _src = "";
      set src(v: string) {
        this._src = v;
        Promise.resolve().then(() => this.onerror && this.onerror());
      }
      get src() {
        return this._src;
      }
    }
    vi.stubGlobal("Image", FailingImage);

    render(<RestingPeriod />);
    fireEvent.click(screen.getByRole("button", { name: /save qr/i }));
    const dlBtn = await screen.findByRole("button", { name: /download png/i });
    fireEvent.click(dlBtn);
    const status = await screen.findByRole("status");
    expect(status).toHaveTextContent(/couldn't create the image/i);
    expect(dlBtn).toBeInTheDocument(); // dialog stays open with the hint

    vi.stubGlobal("Image", OrigImage);
  });
});

describe("RoastAgeHeader / skeleton (server shell, issue #271)", () => {
  it("renders the H1, helper copy, and no client data", () => {
    render(<RoastAgeHeader />);
    expect(screen.getByRole("heading", { name: "Roast Age", level: 1 })).toBeInTheDocument();
    expect(screen.getByText(/track how long your coffee has been resting/i)).toHaveClass(
      "text-stone-300"
    );
    expect(screen.getByRole("heading", { name: "Roast Age" })).toHaveClass("text-foreground");
  });

  it("skeleton has no duplicated text and is aria-hidden", () => {
    const { container } = render(<RoastAgeSkeleton />);
    expect(container.textContent).toBe("");
    expect(container.firstChild).toHaveAttribute("aria-hidden", "true");
  });
});

describe("roast-age page wiring (issue #271 review)", () => {
  // page.tsx pulls in Navigation/auth context, so instead of rendering it we
  // pin the structural contract: header + skeleton live OUTSIDE the client
  // boundary, and the boundary fallback is the skeleton, not null.
  const pageSrc = readFileSync(
    resolve(process.cwd(), "app/(root)/roast-age/page.tsx"),
    "utf8",
  );
  it("ships the header and a non-null skeleton fallback in the server tree", () => {
    expect(pageSrc).toContain("<RoastAgeHeader");
    expect(pageSrc).toContain("fallback={<RoastAgeSkeleton");
    expect(pageSrc).not.toContain("fallback={null}");
  });
});
