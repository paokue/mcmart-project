"use client";

import { formatMoney, provinceNames, SUPERSTORE_TEXT, type Locale } from "@talad/shared";
import { Clock, Plus, Repeat, ShoppingBasket, Snowflake, Sprout, Users } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { addToCart } from "@/lib/cart-actions";
import { interpolate, localized } from "@/lib/format";
import { dayLabel, mainCategory, timeLeft, type SuperstoreHome, type SuperstoreProduct } from "@/lib/superstore";
import { addBasket, buyAgain, fillWeekly } from "@/lib/superstore-actions";
import { useSession } from "../auth/session-provider";

/** The Superstore page: countdown, quick refills, baskets, group deals and every product. */
export function SuperstoreStore({
  locale,
  home,
  products,
  category,
  signedIn,
  basket,
  weekly,
}: {
  locale: Locale;
  home: SuperstoreHome;
  products: SuperstoreProduct[];
  category: string | null;
  signedIn: boolean;
  basket: { count: number; subtotal: number };
  weekly: string | null;
}) {
  const ss = SUPERSTORE_TEXT[locale];
  const main = mainCategory(home.categories, category);
  const router = useRouter();
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [, tick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => tick((n) => n + 1), 30_000);
    return () => clearInterval(id);
  }, []);

  const login = () => router.push(`/${locale}/login?next=${encodeURIComponent(`/${locale}/superstore`)}`);
  const run = (fn: () => Promise<{ ok: true; data: { added: number } } | { ok: false; error: string }>) => {
    if (!signedIn) return login();
    start(async () => {
      const res = await fn();
      setNotice(res.ok ? interpolate(ss.added, { n: res.data.added }) : (ss.errors[res.error] ?? ss.error));
      router.refresh();
    });
  };

  // From the weekly reminder: put that basket in the cart and go to checkout.
  const filled = useRef(false);
  useEffect(() => {
    if (!weekly || !signedIn || filled.current) return;
    filled.current = true;
    void fillWeekly(weekly).then((res) => {
      if (res.ok) router.push(`/${locale}/superstore/checkout?slot=${encodeURIComponent(res.data.slotId)}`);
      else setNotice(ss.errors[res.error] ?? ss.error);
    });
  }, [weekly, signedIn, locale, router, ss]);

  const min = home.rules.minOrder;
  const short = Math.max(0, min - basket.subtotal);

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-6 px-4 py-6 pb-32 sm:py-8">
      <section className="flex flex-col gap-3 rounded-3xl bg-gradient-to-br from-[#14471a] via-[#2e7d32] to-[#43a047] p-5 text-white sm:p-8">
        <div className="flex items-center gap-2">
          <Sprout className="size-7" />
          <h1 className="text-2xl font-bold sm:text-3xl">
            {ss.name} · {ss.tagline}
          </h1>
        </div>
        <p className="max-w-2xl text-white/90">{ss.intro}</p>
        <p className="flex w-fit items-center gap-2 rounded-full bg-white/15 px-4 py-1.5 font-semibold">
          <Clock className="size-4" />
          {home.enabled && home.next ? interpolate(ss.countdown, { time: timeLeft(home.next.cutoffAt), day: dayLabel(ss.weekdays, home.next.day) }) : ss.closedNow}
        </p>
        <div className="flex flex-wrap gap-2 text-sm">
          {[interpolate(ss.minOrder, { amount: formatMoney(min, locale) }), home.rules.freeDeliveryOver !== null && interpolate(ss.freeOver, { amount: formatMoney(home.rules.freeDeliveryOver, locale) }), ss.onlineOnly, home.rules.serviceArea && interpolate(ss.onlyIn, { areas: provinceNames(home.rules.serviceArea, locale) })]
            .filter(Boolean)
            .map((label) => (
              <span key={label as string} className="rounded-full bg-white/15 px-3 py-0.5">
                {label}
              </span>
            ))}
        </div>
      </section>

      {notice && <p className="rounded-xl bg-primary-soft px-4 py-2 text-sm font-medium text-primary">{notice}</p>}

      {signedIn && (
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={pending} onClick={() => run(buyAgain)} className="flex h-10 items-center gap-2 rounded-full px-4 text-sm font-semibold bg-primary-soft text-primary hover:brightness-95">
            <Repeat className="size-4" />
            {ss.buyAgain}
          </button>
          <Link href={`/${locale}/superstore/weekly`} className="flex h-10 items-center gap-2 rounded-full px-4 text-sm font-semibold bg-primary-soft text-primary hover:brightness-95">
            <Clock className="size-4" />
            {ss.weekly}
          </Link>
        </div>
      )}

      {home.baskets.length > 0 && (
        <section className="flex flex-col gap-3">
          <h2 className="text-lg font-bold">{ss.baskets}</h2>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {home.baskets.map((b) => (
              <article key={b.id} className="group flex flex-col overflow-hidden rounded-xl bg-card shadow-[0_1px_3px_rgb(0_0_0/0.08)] ring-1 ring-transparent transition duration-200 hover:-translate-y-1 hover:shadow-lg hover:shadow-primary/10 hover:ring-primary/50">
                {b.imageUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={b.imageUrl} alt="" className="aspect-[2/1] w-full object-cover" />
                ) : (
                  <div className="flex aspect-[2/1] items-center justify-center bg-primary-soft">
                    <ShoppingBasket className="size-10 text-primary" />
                  </div>
                )}
                <div className="flex flex-1 flex-col gap-1 p-3">
                  <h3 className="font-semibold">{locale === "en" && b.nameEn ? b.nameEn : b.name}</h3>
                  <p className="line-clamp-2 text-sm text-muted-foreground">{b.items.map((i) => `${i.name} ×${i.quantity}`).join(", ")}</p>
                  <div className="mt-auto flex items-center justify-between pt-2">
                    <span className="font-bold text-primary">{formatMoney(b.total, locale)}</span>
                    <button type="button" disabled={pending} onClick={() => run(() => addBasket(b.id))} className="flex h-9 items-center gap-1 rounded-full bg-primary px-3 text-sm font-semibold text-white hover:opacity-90">
                      <Plus className="size-4" />
                      {ss.addBasket}
                    </button>
                  </div>
                </div>
              </article>
            ))}
          </div>
        </section>
      )}

      {home.groupDeals.length > 0 && (
        <section className="flex flex-col gap-3">
          <h2 className="flex items-center gap-2 text-lg font-bold">
            <Users className="size-5 text-primary" />
            {ss.groupDeals}
          </h2>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            {home.groupDeals.map((p) => (
              <Tile key={p.id} p={p} locale={locale} shopSlug={home.shop.slug} signedIn={signedIn} onLogin={login} />
            ))}
          </div>
        </section>
      )}

      <nav className="flex gap-2 overflow-x-auto pb-1" aria-label={ss.items}>
        <Chip href={`/${locale}/superstore`} active={!category} label={ss.all} />
        {home.categories.map((c) => (
          <Chip key={c.id} href={`/${locale}/superstore?category=${c.id}`} active={main?.id === c.id} label={localized(c.name, locale)} />
        ))}
      </nav>
      {main && main.children.length > 0 && (
        <nav className="-mt-3 flex gap-2 overflow-x-auto pb-1" aria-label={localized(main.name, locale)}>
          <Chip small href={`/${locale}/superstore?category=${main.id}`} active={category === main.id} label={ss.all} />
          {main.children.map((c) => (
            <Chip small key={c.id} href={`/${locale}/superstore?category=${c.id}`} active={category === c.id} label={localized(c.name, locale)} />
          ))}
        </nav>
      )}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {products.map((p) => (
          <Tile key={p.id} p={p} locale={locale} shopSlug={home.shop.slug} signedIn={signedIn} onLogin={login} />
        ))}
      </div>

      {basket.count > 0 && (
        <div className="fixed inset-x-0 bottom-16 z-30 bg-card/95 shadow-[0_-4px_16px_rgb(0_0_0/0.08)] backdrop-blur md:bottom-0">
          <div className="mx-auto flex max-w-6xl items-center gap-4 px-4 py-3">
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="text-xs text-muted-foreground">
                {ss.basket} · {basket.count}
              </span>
              <span className="text-lg font-bold text-primary">{formatMoney(basket.subtotal, locale)}</span>
              <span className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                <span className="block h-full rounded-full bg-primary" style={{ width: `${Math.min(100, min ? (basket.subtotal / min) * 100 : 100)}%` }} />
              </span>
              <span className={short ? "text-xs text-muted-foreground" : "text-xs font-semibold text-primary"}>{short ? interpolate(ss.basketShort, { amount: formatMoney(short, locale) }) : ss.basketReady}</span>
            </div>
            <Link href={`/${locale}/superstore/checkout`} className="flex h-11 items-center rounded-full bg-primary px-6 font-semibold text-white hover:opacity-90">
              {ss.goCheckout}
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}

function Chip({ href, active, label, small }: { href: string; active: boolean; label: string; small?: boolean }) {
  const look = small
    ? active
      ? "border-primary bg-primary/10 font-semibold text-primary"
      : "border-border bg-card hover:text-primary"
    : active
      ? "bg-primary font-semibold text-white"
      : "bg-card shadow-[0_1px_3px_rgb(0_0_0/0.08)] hover:text-primary";
  return (
    <Link href={href} scroll={false} className={`shrink-0 rounded-full text-sm transition ${small ? "border px-3 py-1" : "px-4 py-1.5"} ${look}`}>
      {label}
    </Link>
  );
}

function Tile({ p, locale, shopSlug, signedIn, onLogin }: { p: SuperstoreProduct; locale: Locale; shopSlug: string; signedIn: boolean; onLogin: () => void }) {
  const ss = SUPERSTORE_TEXT[locale];
  const router = useRouter();
  const { setCartCount } = useSession();
  const [pending, start] = useTransition();
  const unit = localized(p.unit.name, locale);
  const g = p.group;
  return (
    <article className="group flex flex-col overflow-hidden rounded-xl bg-card shadow-[0_1px_3px_rgb(0_0_0/0.08)] ring-1 ring-transparent transition duration-200 hover:-translate-y-1 hover:shadow-lg hover:shadow-primary/10 hover:ring-primary/50">
      <Link href={`/${locale}/p/${shopSlug}/${p.slug}`} className="relative aspect-square bg-muted">
        {p.imageUrl && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={p.imageUrl} alt="" className="size-full object-cover" loading="lazy" />
        )}
        <span className="absolute top-2 left-2 flex flex-col gap-1">
          {p.keepCold && (
            <span className="flex items-center gap-0.5 rounded bg-sky-700 px-1.5 py-0.5 text-[11px] font-semibold text-white">
              <Snowflake className="size-3" />
              {ss.cold}
            </span>
          )}
          {p.soldByWeight && <span className="rounded bg-amber-700 px-1.5 py-0.5 text-[11px] font-semibold text-white">{ss.weighed}</span>}
          {p.rewardPoints > 0 && <span className="rounded bg-primary px-1.5 py-0.5 text-[11px] font-semibold text-white">{interpolate(ss.pointsBadge, { n: p.rewardPoints })}</span>}
        </span>
      </Link>
      <div className="flex flex-1 flex-col gap-1 p-2.5">
        <Link href={`/${locale}/p/${shopSlug}/${p.slug}`} className="line-clamp-2 text-sm hover:underline">
          {p.name}
        </Link>
        <p className="font-bold text-primary">
          {formatMoney(g ? g.price : p.price, locale)} <span className="text-xs font-normal text-muted-foreground">{interpolate(ss.perUnit, { unit })}</span>
        </p>
        {g && (
          <>
            <p className="text-xs text-muted-foreground">{interpolate(ss.groupOrdered, { n: g.ordered, unit })}</p>
            {g.next && <p className="text-xs font-medium text-red-600">{interpolate(ss.groupNext, { n: g.next.more, unit, price: formatMoney(g.next.price, locale) })}</p>}
          </>
        )}
        <button
          type="button"
          disabled={!p.inStock || pending}
          onClick={() => {
            if (!signedIn) return onLogin();
            start(async () => {
              const res = await addToCart({ productId: p.id, quantity: 1 });
              if (res.ok) setCartCount(res.count);
              router.refresh();
            });
          }}
          className="mt-auto flex h-9 items-center justify-center gap-1 rounded-full bg-primary text-sm font-semibold text-white hover:opacity-90 disabled:opacity-50"
        >
          {p.inStock && <Plus className="size-4" />}
          {p.inStock ? ss.add : ss.outOfStock}
        </button>
      </div>
    </article>
  );
}
