"use client";

import { formatMoney, provinceNames, SUPERSTORE_TEXT, type Locale } from "@talad/shared";
import { CalendarClock, Carrot, Clock, CreditCard, MapPin, Plus, Repeat, ShoppingBasket, Snowflake, Sprout, Truck, Users, Wallet } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { addToCart } from "@/lib/cart-actions";
import { interpolate, localized } from "@/lib/format";
import { dayLabel, mainCategory, timeLeft, type SuperstoreHome, type SuperstoreProduct } from "@/lib/superstore";
import { addBasket, buyAgain, fillWeekly } from "@/lib/superstore-actions";
import { flyToCart } from "@/lib/fly-to-cart";
import { useSession } from "../auth/session-provider";
import { jump } from "../cart/cart-button";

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
  // Shown at once after adding (before the page refreshes), so the photo has somewhere to fly to.
  const [justAdded, setJustAdded] = useState(false);
  const sent = (from: HTMLElement | null, imageUrl: string | null) => {
    setJustAdded(true);
    requestAnimationFrame(() => requestAnimationFrame(() => flyToCart(from, imageUrl, "[data-ss-checkout]")));
  };
  const run = (fn: () => Promise<{ ok: true; data: { added: number } } | { ok: false; error: string }>, from?: HTMLElement, imageUrl: string | null = null) => {
    if (!signedIn) return login();
    start(async () => {
      const res = await fn();
      setNotice(res.ok ? interpolate(ss.added, { n: res.data.added }) : (ss.errors[res.error] ?? ss.error));
      if (res.ok && from) sent(from, imageUrl);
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

  const rules = [
    { icon: Wallet, label: interpolate(ss.minOrder, { amount: formatMoney(min, locale) }) },
    home.rules.freeDeliveryOver !== null && { icon: Truck, label: interpolate(ss.freeOver, { amount: formatMoney(home.rules.freeDeliveryOver, locale) }) },
    { icon: CreditCard, label: ss.onlineOnly },
    home.rules.serviceArea && { icon: MapPin, label: interpolate(ss.onlyIn, { areas: provinceNames(home.rules.serviceArea, locale) }) },
  ].filter((r): r is { icon: typeof Wallet; label: string } => !!r);
  const open = home.enabled && home.next;

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-8 px-4 py-5 pb-36 text-sm leading-relaxed sm:py-8">
      <section className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-[#1b5e20] to-[#43a047] text-white">
        <Sprout aria-hidden className="pointer-events-none absolute -right-4 -bottom-6 size-32 text-white/10" />
        <div className="relative grid gap-5 p-5 sm:p-7 md:grid-cols-[1fr_auto] md:items-center">
          <div className="flex flex-col gap-2.5">
            <span className="flex w-fit items-center gap-1.5 rounded-full bg-white/15 px-2.5 py-0.5 text-xs font-semibold tracking-wide">
              <Sprout className="size-3" />
              {ss.name}
            </span>
            <h1 className="text-xl leading-snug font-bold sm:text-2xl">{ss.tagline}</h1>
            <p className="max-w-xl leading-7 text-white/85">{ss.intro}</p>
          </div>
          <div className="flex items-center gap-3 rounded-xl bg-white/12 px-4 py-3 ring-1 ring-white/20 backdrop-blur md:max-w-xs">
            <Clock className="size-4 shrink-0 text-white" />
            <span className="leading-6 font-semibold">{open ? interpolate(ss.countdown, { time: timeLeft(home.next!.cutoffAt), day: dayLabel(ss.weekdays, home.next!.day) }) : ss.closedNow}</span>
          </div>
        </div>
        <ul className="relative flex flex-wrap gap-x-5 gap-y-2 border-t border-white/15 bg-black/10 px-5 py-3 text-xs leading-5 text-white/90 sm:px-7">
          {rules.map(({ icon: Icon, label }) => (
            <li key={label} className="flex items-center gap-1.5">
              <Icon className="size-3 shrink-0" />
              {label}
            </li>
          ))}
        </ul>
      </section>

      {(notice || signedIn) && (
        <div className="-mt-3 flex flex-col gap-3">
          {notice && <p className="rounded-xl bg-primary-soft px-4 py-2.5 font-medium text-primary">{notice}</p>}
          {signedIn && (
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={pending} onClick={() => run(buyAgain)} className={quick}>
                <Repeat className="size-3.5" />
                {ss.buyAgain}
              </button>
              <Link href={`/${locale}/superstore/weekly`} className={quick}>
                <CalendarClock className="size-3.5" />
                {ss.weekly}
              </Link>
            </div>
          )}
        </div>
      )}

      {home.baskets.length > 0 && (
        <section className="flex flex-col gap-4">
          <Heading icon={ShoppingBasket}>{ss.baskets}</Heading>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {home.baskets.map((b) => (
              <article key={b.id} className="flex gap-3 rounded-2xl bg-card p-3 shadow-[0_1px_3px_rgb(0_0_0/0.05)] ring-1 ring-transparent transition duration-200 hover:-translate-y-1 hover:shadow-xl hover:shadow-primary/10 hover:ring-primary/40">
                {b.imageUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={b.imageUrl} alt="" className="size-20 shrink-0 rounded-xl object-cover" />
                ) : (
                  <div className="flex size-20 shrink-0 items-center justify-center rounded-xl bg-primary-soft">
                    <ShoppingBasket className="size-5 text-primary" />
                  </div>
                )}
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <h3 className="leading-snug font-semibold">{locale === "en" && b.nameEn ? b.nameEn : b.name}</h3>
                  <p className="line-clamp-2 text-xs leading-5 text-muted-foreground">{b.items.map((i) => `${i.name} ×${i.quantity}`).join(", ")}</p>
                  <div className="mt-auto flex items-center justify-between gap-2 pt-1">
                    <span className="font-bold text-primary">{formatMoney(b.total, locale)}</span>
                    <button type="button" disabled={pending} onClick={(e) => run(() => addBasket(b.id), e.currentTarget, b.imageUrl)} className="flex h-8 items-center gap-1 rounded-full bg-primary px-3 text-xs font-semibold text-white hover:opacity-90">
                      <Plus className="size-3" />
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
        <section className="flex flex-col gap-4">
          <Heading icon={Users}>{ss.groupDeals}</Heading>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-5">
            {home.groupDeals.map((p) => (
              <Tile key={p.id} p={p} locale={locale} shopSlug={home.shop.slug} signedIn={signedIn} onLogin={login} onAdded={sent} />
            ))}
          </div>
        </section>
      )}

      <section className="flex flex-col gap-4">
        <Heading icon={Carrot}>{ss.items}</Heading>
        <div className="flex flex-col gap-2.5">
          <nav className="flex gap-2 overflow-x-auto pb-1" aria-label={ss.items}>
            <Chip href={`/${locale}/superstore`} active={!category} label={ss.all} />
            {home.categories.map((c) => (
              <Chip key={c.id} href={`/${locale}/superstore?category=${c.id}`} active={main?.id === c.id} label={localized(c.name, locale)} />
            ))}
          </nav>
          {main && main.children.length > 0 && (
            <nav className="flex gap-2 overflow-x-auto pb-1" aria-label={localized(main.name, locale)}>
              <Chip small href={`/${locale}/superstore?category=${main.id}`} active={category === main.id} label={ss.all} />
              {main.children.map((c) => (
                <Chip small key={c.id} href={`/${locale}/superstore?category=${c.id}`} active={category === c.id} label={localized(c.name, locale)} />
              ))}
            </nav>
          )}
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-5">
          {products.map((p) => (
            <Tile key={p.id} p={p} locale={locale} shopSlug={home.shop.slug} signedIn={signedIn} onLogin={login} onAdded={sent} />
          ))}
        </div>
      </section>

      {(basket.count > 0 || justAdded) && (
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
            <Link
              href={`/${locale}/superstore/checkout`}
              data-ss-checkout
              className={`relative flex h-11 items-center rounded-full bg-primary px-6 font-semibold text-white hover:opacity-90`}
            >
              {ss.goCheckout}
              {basket.count > 0 && (
                <span className={`absolute -top-1.5 -right-1.5 min-w-5 rounded-full bg-sale px-1 text-center text-xs leading-5 font-semibold tabular-nums text-white ring-2 ring-card ${jump}`}>
                  {basket.count > 99 ? "99+" : basket.count}
                </span>
              )}
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}

const quick = "flex h-8 items-center gap-1.5 rounded-full bg-card px-3.5 text-xs font-semibold text-foreground shadow-[0_1px_3px_rgb(0_0_0/0.08)] transition hover:text-primary";

function Heading({ icon: Icon, children }: { icon: typeof Users; children: ReactNode }) {
  return (
    <h2 className="flex items-center gap-1.5 text-base leading-snug font-semibold">
      <Icon className="size-4 text-primary" />
      {children}
    </h2>
  );
}

function Chip({ href, active, label, small }: { href: string; active: boolean; label: string; small?: boolean }) {
  const look = active
    ? small
      ? "bg-primary-soft font-semibold text-primary"
      : "bg-primary font-semibold text-white"
    : "bg-card text-foreground shadow-[0_1px_3px_rgb(0_0_0/0.08)] hover:text-primary";
  return (
    <Link href={href} scroll={false} className={`shrink-0 rounded-full leading-5 transition ${small ? "px-3 py-1 text-xs" : "px-4 py-1.5 text-sm"} ${look}`}>
      {label}
    </Link>
  );
}
function Tile({
  p,
  locale,
  shopSlug,
  signedIn,
  onLogin,
  onAdded,
}: {
  p: SuperstoreProduct;
  locale: Locale;
  shopSlug: string;
  signedIn: boolean;
  onLogin: () => void;
  /** Added: the button pressed and the photo, to fly to the Checkout button. */
  onAdded: (from: HTMLElement, imageUrl: string | null) => void;
}) {
  const ss = SUPERSTORE_TEXT[locale];
  const router = useRouter();
  const { setCartCount } = useSession();
  const [pending, start] = useTransition();
  const unit = localized(p.unit.name, locale);
  const g = p.group;
  return (
    <article className="group flex flex-col overflow-hidden rounded-2xl bg-card shadow-[0_1px_3px_rgb(0_0_0/0.05)] ring-1 ring-transparent transition duration-200 hover:-translate-y-1 hover:shadow-xl hover:shadow-primary/10 hover:ring-primary/40">
      <Link href={`/${locale}/p/${shopSlug}/${p.slug}`} className="relative aspect-square overflow-hidden bg-muted">
        {p.imageUrl && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={p.imageUrl} alt="" className="size-full object-cover transition duration-300 group-hover:scale-105" loading="lazy" />
        )}
        <span className="absolute top-2 left-2 flex flex-col items-start gap-1">
          {p.keepCold && (
            <span className="flex items-center gap-0.5 rounded-full bg-sky-700/90 px-2 py-0.5 text-[10px] leading-4 font-semibold text-white">
              <Snowflake className="size-3" />
              {ss.cold}
            </span>
          )}
          {p.soldByWeight && <span className="rounded-full bg-amber-700/90 px-2 py-0.5 text-[10px] leading-4 font-semibold text-white">{ss.weighed}</span>}
          {p.rewardPoints > 0 && <span className="rounded-full bg-primary/90 px-2 py-0.5 text-[10px] leading-4 font-semibold text-white">{interpolate(ss.pointsBadge, { n: p.rewardPoints })}</span>}
        </span>
      </Link>
      <div className="flex flex-1 flex-col gap-1.5 p-3">
        <Link href={`/${locale}/p/${shopSlug}/${p.slug}`} className="line-clamp-2 min-h-10 text-sm leading-5 hover:text-primary">
          {p.name}
        </Link>
        <p className="leading-6 font-bold text-primary">
          {formatMoney(g ? g.price : p.price, locale)} <span className="text-xs font-normal text-muted-foreground">{interpolate(ss.perUnit, { unit })}</span>
        </p>
        {g && (
          <>
            <p className="text-xs leading-5 text-muted-foreground">{interpolate(ss.groupOrdered, { n: g.ordered, unit })}</p>
            {g.next && <p className="text-xs leading-5 font-medium text-red-600">{interpolate(ss.groupNext, { n: g.next.more, unit, price: formatMoney(g.next.price, locale) })}</p>}
          </>
        )}
        <button
          type="button"
          disabled={!p.inStock || pending}
          onClick={(e) => {
            if (!signedIn) return onLogin();
            const from = e.currentTarget;
            start(async () => {
              const res = await addToCart({ productId: p.id, quantity: 1 });
              if (res.ok) {
                setCartCount(res.count);
                onAdded(from, p.imageUrl);
              }
              router.refresh();
            });
          }}
          className="mt-auto flex h-8 items-center justify-center gap-1 rounded-full bg-primary-soft text-xs font-semibold text-primary transition hover:bg-primary hover:text-white disabled:bg-muted disabled:text-muted-foreground"
        >
          {p.inStock && <Plus className="size-3.5" />}
          {p.inStock ? ss.add : ss.outOfStock}
        </button>
      </div>
    </article>
  );
}
