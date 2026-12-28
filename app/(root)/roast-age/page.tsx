import { Suspense } from "react";
import Navigation from "@/components/navigation";
import { RestingPeriod } from "@/components/roast-age";
import { RoastAgeHeader, RoastAgeSkeleton } from "@/components/roast-age/header";

export const metadata = {
  title: "Roast Age — Agroastery",
  description:
    "Track your coffee's roast age: see days 3, 7, 14, and 21 after roast, and which rest day today is.",
  alternates: { canonical: "/roast-age" },
};

export default function RestingPeriodPage() {
  return (
    <div className="min-h-svh bg-background flex flex-col">
      <Navigation />
      <main className="flex-1 pt-24 pb-16 px-4 tablet:px-10 desktop:px-20">
        <div className="mx-auto w-full max-w-2xl">
          {/* Server-rendered so the shell is in the HTML: crawlers and a
              bag-QR scan on a weak connection no longer get an empty main
              (issue #271). */}
          <RoastAgeHeader />
          <Suspense fallback={<RoastAgeSkeleton />}>
            <RestingPeriod />
          </Suspense>
        </div>
      </main>
    </div>
  );
}
