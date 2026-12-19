/**
 * GET /api/meta/catalog.csv — Meta scheduled data feed (issue #260).
 *
 * Public, no auth: Meta's fetchers (MetaExternalAgent et al.) must reach it
 * unauthenticated — robots.ts explicitly allows them on /api/meta/ while the
 * default rule keeps the rest of /api/ blocked.
 *
 * force-dynamic like app/api/products/route.ts — a scheduled feed must never
 * serve stale platform-cache rows (price/stock/discount changes ride the
 * refresh). Supabase failure → 500 plain text, NEVER a truncated 200: a
 * partial feed silently deletes catalog items on Meta's side.
 */
import { NextResponse } from "next/server";
import { getProductsResult } from "@/lib/supabase/queries/products";
import { buildCatalogCsv } from "@/lib/shopping/metaCatalogFeed";

export const dynamic = "force-dynamic";

const siteUrl = process.env.NEXT_PUBLIC_SITE_URL ?? "https://agroastery.com";

export async function GET() {
  const result = await getProductsResult();
  if (!result.ok) {
    return new NextResponse("catalog feed: catalog read failed", { status: 500 });
  }
  const csv = buildCatalogCsv(result.products, siteUrl);
  return new NextResponse(csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      // Belt-and-braces: the robots allow above is for Meta's fetcher only —
      // the feed itself is not a search-indexable page (also absent from
      // sitemap.ts by construction: it lists pages, not API routes).
      "X-Robots-Tag": "noindex",
      "Cache-Control": "no-store",
    },
  });
}
