"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import QRCode from "react-qr-code";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  addDays,
  diffDays,
  formatDateID,
  getTodayWIB,
  isRoastDate,
  milestoneStatus,
  parseCoffeeName,
  parseRestDays,
  type MilestoneStatus,
} from "./date";

const MILESTONES = [3, 7, 14, 21] as const;

function statusLabel(status: MilestoneStatus): string {
  if (status.kind === "today") return "Today";
  if (status.kind === "future") return `In ${status.days} day${status.days > 1 ? "s" : ""}`;
  return `${status.days} day${status.days > 1 ? "s" : ""} ago`;
}

function statusClass(status: MilestoneStatus): string {
  if (status.kind === "today") return "bg-foreground text-background";
  if (status.kind === "future") return "border border-amber-200/30 bg-amber-100/10 text-amber-100";
  return "border border-stone-400/20 bg-stone-300/10 text-stone-300";
}

/**
 * Issue #271 review: whatever the days field can HOLD must also survive the
 * URL round-trip unchanged — otherwise the render-time sync wipes the field.
 * Single source of truth for parse+clamp: int part of the typed value,
 * floored at 1, capped at 365; null = no value.
 */
function normalizeDays(raw: string): number | null {
  const intPart = raw.split(/[.,eE]/)[0].replace(/[^\d]/g, "");
  if (intPart === "") return null;
  return Math.min(Math.max(Number.parseInt(intPart, 10) || 1, 1), 365);
}

/** The query used by BOTH the URL sync and every share artifact (copy/QR). */
function buildQuery(roast: string, coffee: string, days: string): string {
  const query = new URLSearchParams();
  if (roast && isRoastDate(roast)) query.set("roast", roast);
  const trimmedCoffee = coffee.trim();
  if (trimmedCoffee) query.set("coffee", trimmedCoffee.slice(0, 60));
  const n = normalizeDays(days);
  if (n !== null) query.set("days", String(n));
  return query.toString();
}

export function RestingPeriod() {
  const searchParams = useSearchParams();
  const router = useRouter();

  // Round-2 review: roast was the only field without a local state mirror,
  // so a freshly picked date edited over inside the debounce window was
  // silently DROPPED (committed URL kept the old roast). All three fields
  // now behave identically: state is canonical, URL follows.
  const rawRoast = searchParams.get("roast");
  const [roastInput, setRoastInput] = useState(rawRoast ?? "");
  const [prevRawRoast, setPrevRawRoast] = useState(rawRoast);
  if (prevRawRoast !== rawRoast) {
    setPrevRawRoast(rawRoast);
    setRoastInput(rawRoast ?? "");
  }
  const roast = isRoastDate(roastInput) ? roastInput : null;
  const coffeeParam = parseCoffeeName(searchParams.get("coffee"));
  const daysParam = parseRestDays(searchParams.get("days"));
  const rawCoffee = searchParams.get("coffee");
  const rawDays = searchParams.get("days");

  const [coffeeInput, setCoffeeInput] = useState(coffeeParam ?? "");
  const [daysInput, setDaysInput] = useState(daysParam !== null ? String(daysParam) : "");

  const [prevRawCoffee, setPrevRawCoffee] = useState(rawCoffee);
  if (prevRawCoffee !== rawCoffee) {
    setPrevRawCoffee(rawCoffee);
    // Round-3 MINOR-F3: mirror the initial derivation (trim + 60 cap) so a
    // crafted ?coffee=%20… never shows raw while every artifact normalizes.
    setCoffeeInput(parseCoffeeName(rawCoffee) ?? "");
  }
  const [prevRawDays, setPrevRawDays] = useState(rawDays);
  if (prevRawDays !== rawDays) {
    setPrevRawDays(rawDays);
    // Mirror the initial-state derivation exactly: only values parseRestDays
    // accepts (so field and Rest-target card can never disagree).
    const n = parseRestDays(rawDays);
    setDaysInput(n !== null ? String(n) : "");
  }

  const [copied, setCopied] = useState(false);
  const [clipboardFailed, setClipboardFailed] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Issue #271: one router.replace per keystroke meant one RSC navigation per
  // character typed (measured 17=17). Coalesce; local state stays instant.
  const URL_SYNC_DEBOUNCE_MS = 250;
  const urlTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [qrOpen, setQrOpen] = useState(false);
  const [pngFailed, setPngFailed] = useState(false);
  const qrContainerRef = useRef<HTMLDivElement | null>(null);

  const [today] = useState(() => getTodayWIB(new Date()));
  const dayCount = roast ? diffDays(roast, today) : null;

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      if (urlTimerRef.current) clearTimeout(urlTimerRef.current);
    };
  }, []);

  function updateParams(next: { roast?: string; coffee?: string; days?: string }) {
    // Local state is canonical between edits and inside the debounce window;
    // an explicit "" still overrides (clearing a field), since "" is not
    // nullish. Same builder every share artifact uses.
    const qs = buildQuery(
      next.roast ?? roastInput,
      next.coffee ?? coffeeInput,
      next.days ?? daysInput,
    );
    if (urlTimerRef.current) clearTimeout(urlTimerRef.current);
    urlTimerRef.current = setTimeout(() => {
      urlTimerRef.current = null;
      router.replace(`/roast-age/${qs ? `?${qs}` : ""}`, { scroll: false });
    }, URL_SYNC_DEBOUNCE_MS);
  }

  // Issue #271 review (MAJOR-1): window.location.href is stale for the whole
  // debounce+commit window (~320ms measured) and the QR never self-heals
  // inside the open dialog. Derive the share URL from state instead.
  const shareHref =
    typeof window !== "undefined"
      ? (() => {
          const qs = buildQuery(roastInput, coffeeInput, daysInput);
          return `${window.location.origin}/roast-age/${qs ? `?${qs}` : ""}`;
        })()
      : "";
  const coffeeName = coffeeInput.trim();
  // Round-2 NIT: the Rest-target card used the URL-derived daysParam and
  // therefore lagged the field by the debounce; derive from the same state
  // the input shows (normalizeDays is the single source of truth).
  const restDays = normalizeDays(daysInput);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(shareHref);
      setCopied(true);
      setClipboardFailed(false);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopied(false), 2000);
    } catch {
      setClipboardFailed(true);
    }
  }

  function handleDownloadPng() {
    setPngFailed(false);
    try {
      const svg = qrContainerRef.current?.querySelector("svg");
      if (!svg) {
        setPngFailed(true);
        return;
      }
      const svgStr = new XMLSerializer().serializeToString(svg);
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement("canvas");
        canvas.width = 512;
        canvas.height = 512;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          setPngFailed(true);
          return;
        }
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, 512, 512);
        ctx.drawImage(img, 0, 0, 512, 512);
        const url = canvas.toDataURL("image/png");
        const a = document.createElement("a");
        a.href = url;
        a.download = "roast-age.png";
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
      };
      img.onerror = () => {
        // SVG→Image load failed; tell the user instead of failing silently.
        setPngFailed(true);
      };
      img.src = `data:image/svg+xml;base64,${btoa(String.fromCharCode(...new TextEncoder().encode(svgStr)))}`;
    } catch {
      setPngFailed(true);
    }
  }

  return (
    <>
      {coffeeName && (
        <p className="mb-4 text-base font-semibold text-amber-100">{coffeeName}</p>
      )}
      <section className="mb-8 flex flex-col gap-3">
        <div className="flex flex-col gap-3 sm:flex-row">
          <div className="flex-1">
            <label htmlFor="roast-date" className="mb-2 block text-sm font-medium text-foreground">
              Roast date
            </label>
            <input
              id="roast-date"
              type="date"
              value={roastInput}
              max="2100-12-31"
              onChange={(e) => {
                setRoastInput(e.target.value);
                updateParams({ roast: e.target.value });
              }}
              className="w-full rounded-xl border border-stone-500/40 bg-stone-950/60 p-3 text-foreground [color-scheme:dark] focus:border-amber-200 focus:outline-none"
            />
          </div>
          <div className="flex-1">
            <label htmlFor="coffee-name" className="mb-2 block text-sm font-medium text-foreground">
              Coffee name
            </label>
            <input
              id="coffee-name"
              type="text"
              maxLength={60}
              placeholder="e.g. Toraja Sapan"
              value={coffeeInput}
              onChange={(e) => {
                setCoffeeInput(e.target.value);
                updateParams({ coffee: e.target.value });
              }}
              className="w-full rounded-xl border border-stone-500/40 bg-stone-950/60 p-3 text-foreground placeholder:text-stone-400 focus:border-amber-200 focus:outline-none"
            />
          </div>
        </div>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <div className="flex-1">
            <label htmlFor="rest-days" className="mb-2 block text-sm font-medium text-foreground">
              Rest days (optional)
            </label>
            <input
              id="rest-days"
              type="number"
              min={1}
              max={365}
              placeholder="e.g. 10"
              value={daysInput}
              onChange={(e) => {
                // Issue #271 + review: normalize on the way in, so the field
                // value and the URL param can never disagree. The old silent
                // wipe happened whenever the URL guard dropped a value the
                // sync effect then cleared from the field.
                const n = normalizeDays(e.target.value);
                const next = n !== null ? String(n) : "";
                setDaysInput(next);
                updateParams({ days: next });
              }}
              className="w-full rounded-xl border border-stone-500/40 bg-stone-950/60 p-3 text-foreground [color-scheme:dark] placeholder:text-stone-400 focus:border-amber-200 focus:outline-none"
            />
          </div>
          <button
            type="button"
            onClick={() => {
              setPngFailed(false);
              setQrOpen(true);
            }}
            disabled={!roast}
            className="rounded-xl border border-stone-500/40 bg-stone-950/60 px-5 py-3 text-sm font-semibold text-stone-100 transition hover:bg-stone-900 disabled:cursor-not-allowed disabled:opacity-40"
          >
            Save QR
          </button>
          <button
            type="button"
            onClick={handleCopy}
            disabled={!roast}
            aria-live="polite"
            className="rounded-xl bg-foreground px-5 py-3 text-sm font-semibold text-background transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {copied ? "Copied!" : "Copy link"}
          </button>
        </div>
      </section>

      {clipboardFailed && (
        <div className="mb-8" aria-live="polite">
          <label
            htmlFor="copy-manually"
            className="mb-2 block text-sm text-stone-300"
          >
            Copy manually
          </label>
          <input
            id="copy-manually"
            type="text"
            readOnly
            value={shareHref}
            onFocus={(e) => e.target.select()}
            className="w-full rounded-xl border border-stone-500/40 bg-stone-950/60 p-3 text-sm text-foreground"
          />
        </div>
      )}

      {!roast ? (
        <p className="rounded-xl border border-stone-500/40 bg-stone-950/60 p-6 text-center text-stone-200">
          Enter your roast date above to see the resting milestones.
        </p>
      ) : (
        <>
          <section className="mb-8 rounded-2xl border border-stone-500/40 bg-stone-950/70 p-6 text-center shadow-[0_0_0_1px_rgba(245,235,201,0.04)]">
            {dayCount !== null && dayCount < 0 ? (
              <>
                <p className="text-sm uppercase tracking-wide text-stone-400">
                  Not roasted yet
                </p>
                <p className="mt-2 text-xl font-semibold text-foreground">
                  Roast on {formatDateID(roast)}
                </p>
              </>
            ) : (
              <>
                <p className="text-sm uppercase tracking-wide text-stone-300">
                  {dayCount === 0 ? "Today is roast day" : `Today is day ${dayCount} since roast`}
                </p>
                <p className="mt-3 text-5xl font-bold text-amber-50">
                  {dayCount === 0
                    ? "Roast day"
                    : `${dayCount} day${dayCount === 1 ? "" : "s"}`}
                </p>
                <p className="mt-3 text-sm text-stone-200">
                  Roasted on {formatDateID(roast)}
                </p>
              </>
            )}
          </section>

          <section className="grid gap-3 sm:grid-cols-2">
            {restDays !== null && (
              <div className="flex flex-wrap items-center justify-between gap-x-2 rounded-xl border border-amber-200/35 bg-amber-100/10 p-4 sm:col-span-2">
                <p className="text-sm text-stone-200">
                  Rest target — {restDays} day{restDays === 1 ? "" : "s"}
                </p>
                <span
                  className={`rounded-full px-3 py-1 text-xs font-semibold ${statusClass(
                    milestoneStatus(addDays(roast, restDays), today)
                  )}`}
                >
                  {statusLabel(milestoneStatus(addDays(roast, restDays), today))}
                </span>
                <p className="mt-1 w-full text-lg font-semibold text-foreground">
                  {formatDateID(addDays(roast, restDays))}
                </p>
              </div>
            )}
            {MILESTONES.map((day) => {
              const date = addDays(roast, day);
              const status = milestoneStatus(date, today);
              return (
                <div
                  key={day}
                  className="flex flex-wrap items-center justify-between gap-x-2 rounded-xl border border-stone-500/40 bg-stone-950/60 p-4"
                >
                  <p className="text-sm text-stone-200">Day {day}</p>
                  <span
                    className={`rounded-full px-3 py-1 text-xs font-semibold ${statusClass(status)}`}
                  >
                    {statusLabel(status)}
                  </span>
                  <p className="mt-1 w-full text-lg font-semibold text-foreground">
                    {formatDateID(date)}
                  </p>
                </div>
              );
            })}
          </section>
        </>
      )}
      <Dialog open={qrOpen} onOpenChange={setQrOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {coffeeName ? `QR Code — ${coffeeName}` : "QR Code"}
            </DialogTitle>
            <DialogDescription>
              Scan to open this roast-age page with all current details.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col items-center gap-4">
            <div className="rounded-lg bg-white p-4" ref={qrContainerRef}>
              <QRCode value={shareHref} size={256} />
            </div>
            <p className="break-all text-center text-xs font-mono text-stone-300">
              {shareHref}
            </p>
          </div>
          <DialogFooter>
            {pngFailed && (
              <p role="status" className="w-full text-center text-sm text-amber-200">
                Couldn&apos;t create the image — screenshot the QR instead.
              </p>
            )}
            <button
              type="button"
              onClick={handleDownloadPng}
              className="rounded-xl bg-foreground px-5 py-3 text-sm font-semibold text-background transition hover:opacity-90"
            >
              Download PNG
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
