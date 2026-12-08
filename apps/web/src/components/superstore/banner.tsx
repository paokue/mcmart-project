import { SUPERSTORE_TEXT, type Locale } from "@talad/shared";
import { ChevronRight, Sprout } from "lucide-react";
import Link from "next/link";

/** Home page strip: MC Superstore, fresh food ordered today and delivered tomorrow. */
export function SuperstoreBanner({ locale }: { locale: Locale }) {
  const ss = SUPERSTORE_TEXT[locale];
  return (
    <Link href={`/${locale}/superstore`} className="flex items-center gap-3 rounded-2xl bg-gradient-to-r from-[#f57c00] to-[#43a047] px-4 py-3 text-white transition hover:brightness-110 sm:px-5 sm:py-4">
      <span className="flex size-12 shrink-0 items-center justify-center rounded-full bg-white/20">
        <Sprout className="size-6" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-semibold">
          {ss.name} · {ss.tagline}
        </span>
        <span className="line-clamp-2 text-xs text-white/90 sm:text-sm">{ss.intro}</span>
      </span>
      <ChevronRight className="size-5 shrink-0" />
    </Link>
  );
}
