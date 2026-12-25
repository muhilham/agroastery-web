import { formatDateID } from "@/components/roast-age/date";
import type { ProductRoastInfo } from "@/lib/supabase/queries/products";

/**
 * Issue #220: PDP roast-freshness card, derived from the anon RPC row
 * `product_roast_info` (agr-ops migration 108). Pure view law so the PDP
 * renders no logic of its own and the copy/predicate is unit-testable.
 *
 * - `complete` -> the freshness card: roast day + resting day + a prefilled
 *   /roast-age deep link (the issue's parallel low-effort win: same params
 *   the packaging QR uses, ?roast=YYYY-MM-DD&coffee=<name>).
 * - `incomplete` -> a neutral "being prepared" line. The linked bean(s)
 *   currently have NO dated in-bin stock, so no freshness claim may be made.
 * - `none` / failed fetch (null) -> hidden: non-coffee products and degraded
 *   data layers render nothing (the frozen contract: PDP renders nothing).
 *
 * The resting-day number comes from the RPC verbatim (age_days is computed
 * WIB-pinned in SQL) — the web never re-derives the day math.
 */
export type RoastFreshnessView =
  | { kind: "hidden" }
  | { kind: "complete"; dateLine: string; ageLine: string; trackHref: string }
  | { kind: "pending"; line: string };

export function roastFreshnessView(
  info: ProductRoastInfo | null | undefined,
  productName: string
): RoastFreshnessView {
  if (!info) return { kind: "hidden" };

  if (info.kind === "complete" && info.roast_day && info.age_days != null) {
    const ageDays = info.age_days;
    const dateLine =
      ageDays === 0 ? "Di-roast hari ini" : `Di-roast ${formatDateID(info.roast_day)}`;
    const ageLine = ageDays === 0 ? "Roast day" : `Hari ke-${ageDays} sejak roast`;
    const coffee = productName.trim().slice(0, 60);
    const trackHref = `/roast-age?roast=${encodeURIComponent(info.roast_day)}&coffee=${encodeURIComponent(coffee)}`;
    return { kind: "complete", dateLine, ageLine, trackHref };
  }

  if (info.kind === "incomplete") {
    return { kind: "pending", line: "Batch sedang disiapkan - tanggal roast menyusul" };
  }

  return { kind: "hidden" };
}
