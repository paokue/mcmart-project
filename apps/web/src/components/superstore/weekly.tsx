"use client";

import { formatMoney, SUPERSTORE_TEXT, type Locale } from "@talad/shared";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { interpolate } from "@/lib/format";
import type { WeeklyBasket } from "@/lib/superstore";
import { fillWeekly, removeWeekly, updateWeekly } from "@/lib/superstore-actions";

/** Weekly baskets: order one now (fills the cart, opens checkout), pause or remove it. */
export function WeeklyBaskets({ locale, initial }: { locale: Locale; initial: WeeklyBasket[] }) {
  const ss = SUPERSTORE_TEXT[locale];
  const router = useRouter();
  const [list, setList] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const button = "h-9 rounded-full bg-muted px-4 text-sm font-semibold hover:brightness-95";

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4 px-4 py-6">
      <h1 className="text-2xl font-bold">{ss.weeklyTitle}</h1>
      <p className="text-muted-foreground">{list.length ? ss.weeklyBody : ss.weeklyEmpty}</p>
      {error && <p className="text-sm text-red-600">{error}</p>}
      {list.map((w) => (
        <article key={w.id} className={`flex flex-col gap-2 rounded-2xl bg-card p-4 shadow-[0_1px_3px_rgb(0_0_0/0.08)] ${w.isActive ? "" : "opacity-60"}`}>
          <h2 className="font-semibold">{interpolate(ss.every, { weekday: ss.weekdays[w.weekday] ?? "", slot: w.slot ?? "" })}</h2>
          <p className="text-sm text-muted-foreground">{w.items.map((i) => `${i.name} ×${i.quantity}`).join(", ")}</p>
          <p className="font-bold text-primary">{formatMoney(w.total, locale)}</p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={pending}
              className="h-9 rounded-full bg-primary px-4 text-sm font-semibold text-white hover:opacity-90"
              onClick={() =>
                start(async () => {
                  const res = await fillWeekly(w.id);
                  if (res.ok) router.push(`/${locale}/superstore/checkout?slot=${encodeURIComponent(res.data.slotId)}`);
                  else setError(ss.errors[res.error] ?? ss.error);
                })
              }
            >
              {ss.weeklyOrder}
            </button>
            <button type="button" disabled={pending} className={button} onClick={() => start(async () => { const r = await updateWeekly(w.id, { isActive: !w.isActive }); if (r.ok) setList(r.data); })}>
              {w.isActive ? ss.weeklyPause : ss.weeklyResume}
            </button>
            <button type="button" disabled={pending} className={button} onClick={() => start(async () => { const r = await removeWeekly(w.id); if (r.ok) setList(r.data); })}>
              {ss.weeklyRemove}
            </button>
          </div>
        </article>
      ))}
    </div>
  );
}
