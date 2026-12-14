"use client";

import { formatMoney, MAX_PAYMENT_SLIPS, pinInServiceArea, provinceNames, SUPERSTORE_TEXT, type Locale } from "@talad/shared";
import { ArrowLeftRight, Check, Clock, LoaderCircle, LocateFixed, MapPin, Plus, Snowflake, SquarePen, Trash2, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState, useTransition } from "react";
import type { Dictionary } from "@/app/[lang]/dictionaries";
import { removeCartItem, setCartQuantity, uploadCheckoutSlip } from "@/lib/cart-actions";
import { compressImage } from "@/lib/compress-image";
import { interpolate, localized } from "@/lib/format";
import type { AddressItem } from "@/lib/profile";
import { dayLabel, type SuperstoreQuote } from "@/lib/superstore";
import { placeSuperstoreOrder, saveWeekly, superstoreQuote, updateSuperstoreLine } from "@/lib/superstore-actions";
import { AddressForm } from "../account/address-book";
import { Modal } from "../auth/modal";
import { QuantityStepper } from "../cart/quantity-stepper";
import { emptySlip, PaymentPanel, type SlipState } from "../cart/payment-panel";

type Slip = SlipState & { key: string | null; amount: number };

/** Superstore's own checkout (online transfer only, minimum order, day and time slot). */
export function SuperstoreCheckout({
  locale,
  dict,
  accountDict,
  closeLabel,
  addresses,
  slot,
}: {
  locale: Locale;
  dict: Dictionary["checkout"];
  accountDict: Dictionary["account"];
  closeLabel: string;
  addresses: AddressItem[];
  slot?: string;
}) {
  const ss = SUPERSTORE_TEXT[locale];
  const router = useRouter();
  const money = (n: number) => formatMoney(n, locale);
  const [addressId, setAddressId] = useState<string | undefined>(addresses.find((a) => a.isDefault)?.id ?? addresses[0]?.id);
  const [day, setDay] = useState<string | undefined>();
  const [slotId, setSlotId] = useState<string | undefined>(slot);
  const [q, setQ] = useState<SuperstoreQuote | null>(null);
  const [loading, startLoad] = useTransition();
  const [here, setHere] = useState<{ latitude: number; longitude: number } | null>(null);
  const [locating, setLocating] = useState(false);
  const [accepted, setAccepted] = useState(false);
  const [weekly, setWeekly] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const [slips, setSlips] = useState<Slip[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [placing, setPlacing] = useState(false);
  // Set when "pay" is pressed with something missing: the payment and terms cards then turn red too.
  const [tried, setTried] = useState(false);
  const [addressModal, setAddressModal] = useState<"edit" | "list" | "new" | null>(null);
  const err = (code: string) => ss.errors[code] ?? ss.error;

  // Priced again by the API whenever the address, day or slot changes.
  const load = useCallback(
    () =>
      startLoad(async () => {
        const res = await superstoreQuote({ ...(addressId && { addressId }), ...(day && { day }), ...(slotId && { slotId }) });
        if (res.ok) setQ(res.data);
        else setError(err(res.error));
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [addressId, day, slotId],
  );
  useEffect(() => {
    load();
  }, [load]);

  function locate() {
    if (!navigator.geolocation) return setError(ss.locateFailed);
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const round = (n: number) => Math.round(n * 1e6) / 1e6;
        setHere({ latitude: round(pos.coords.latitude), longitude: round(pos.coords.longitude) });
        setLocating(false);
        setError(null);
      },
      () => {
        setLocating(false);
        setError(ss.locateFailed);
      },
      { enableHighAccuracy: true, timeout: 15_000 },
    );
  }

  /** Takes a line out of the basket; the last one leaves the empty-basket screen. */
  function remove(id: string) {
    setRemoving(id);
    void removeCartItem(id).then((res) => {
      setRemoving(null);
      if (!res.ok) setError(err(res.error));
      load();
      router.refresh();
    });
  }

  async function pickSlip(original: File) {
    if (!q) return;
    const amount = q.total;
    const file = await compressImage(original);
    const preview = URL.createObjectURL(file);
    setSlips((list) => [...list.filter((s) => s.amount === amount), { ...emptySlip, preview, uploading: true, key: null, amount }]);
    const form = new FormData();
    form.set("slip", file);
    const res = await uploadCheckoutSlip(form);
    setSlips((list) => list.map((s) => (s.preview === preview ? { ...s, uploading: false, attached: res.ok, key: res.ok ? res.slipKey : null, error: res.ok ? null : ss.error } : s)));
  }

  const current = slips.filter((s) => s.amount === q?.total);
  const slipKeys = current.flatMap((s) => (s.key ? [s.key] : []));
  const slipsMissing = !slipKeys.length || current.some((s) => !s.key);
  const sel = q?.selected;
  const addressPin = q?.address?.latitude != null && q.address.longitude != null ? { latitude: q.address.latitude, longitude: q.address.longitude } : null;
  const pin = here ?? addressPin;
  const hasPin = !!pin;
  // Checked here too so a live location far away is caught before paying.
  const pinOutside = !!pin && !!q?.pinLimit && !pinInServiceArea(q.pinLimit, pin);

  async function place() {
    if (!q?.address || !sel) return;
    setPlacing(true);
    setError(null);
    if (weekly) await saveWeekly({ weekday: new Date(`${sel.day}T00:00:00Z`).getUTCDay(), slotId: sel.slotId });
    const res = await placeSuperstoreOrder({
      addressId: q.address.id,
      day: sel.day,
      slotId: sel.slotId,
      ...(here ?? {}),
      expectedTotal: q.total,
      slipKeys,
      acceptTerms: true,
    });
    setPlacing(false);
    if (res.ok) {
      router.push(`/${locale}/account/orders/${res.data.shopOrders[0]}`);
      router.refresh();
    } else {
      setError(err(res.error));
      load();
    }
  }

  if (!q) return <div className="flex justify-center py-20">{!error ? <LoaderCircle className="size-8 animate-spin text-primary" /> : <p className="text-muted-foreground">{error}</p>}</div>;
  if (!q.lines.length)
    return (
      <div className="mx-auto flex max-w-xl flex-col items-center gap-4 px-4 py-20 text-center">
        <p className="text-lg font-semibold">{ss.emptyBasket}</p>
        <Link href={`/${locale}/superstore`} className="rounded-full bg-primary px-6 py-2.5 font-semibold text-white">
          {ss.name}
        </Link>
      </div>
    );

  // Which card has a problem: it gets a red border and says why.
  const basketError = q.issues.length > 0 ? ss.errors.CART_CHANGED : q.short > 0 ? interpolate(ss.basketShort, { amount: money(q.short) }) : null;
  const addressError = !q.address
    ? ss.addressNeeded
    : q.outsideArea
      ? q.serviceArea
        ? interpolate(ss.outsideAreaIn, { areas: provinceNames(q.serviceArea, locale) })
        : ss.outsideArea
      : pinOutside && q.pinLimit
        ? interpolate(ss.pinOutside, { km: q.pinLimit.radiusKm })
        : !hasPin
          ? ss.pinNeeded
          : null;
  const slotError = !sel ? ss.slotNeeded : null;
  const slipError = tried && slipsMissing ? ss.slipRequired : null;
  const termsError = tried && !accepted ? ss.termsNeeded : null;
  const blocked = !q.enabled || !!basketError || !!addressError || !!slotError || !accepted || slipsMissing || !q.transferAvailable;
  const firstError = basketError ? "ss-basket" : addressError ? "ss-address" : slotError ? "ss-time" : slipsMissing ? "ss-pay" : !accepted ? "ss-terms" : null;
  const card = "flex scroll-mt-24 flex-col gap-3 rounded-2xl p-4 shadow-[0_1px_3px_rgb(0_0_0/0.08)]";
  // Only a red border: the card keeps its normal background so the text stays readable.
  const bad = (on: unknown) => (on ? "bg-card ring-1 ring-red-500" : "bg-card");

  function pay() {
    if (blocked) {
      setTried(true);
      if (firstError) document.getElementById(firstError)?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    void place();
  }
  const small = "flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3 text-xs font-semibold disabled:opacity-60";
  const field = "h-11 rounded-xl bg-muted px-3 text-sm outline-none focus:ring-2 focus:ring-primary/40";
  const pill = (active: boolean) => `rounded-full px-3 py-1 ${active ? "bg-primary font-semibold text-white" : "bg-muted hover:brightness-95"}`;
  const daySlots = q.days.find((d) => d.day === sel?.day)?.slots ?? [];

  return (
    <>
    <div className={`mx-auto grid max-w-6xl gap-5 px-4 py-6 lg:grid-cols-[1fr_22rem] ${loading ? "opacity-90" : ""}`}>
      <div className="flex min-w-0 flex-col gap-4">
        <h1 className="text-lg font-bold sm:text-xl">{ss.checkout}</h1>
        {!q.enabled && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-800">{ss.closedNow}</p>}

        <section id="ss-basket" className={`${card} ${bad(basketError)}`}>
          {q.lines.map((l) => (
            <div key={l.id} className={`flex flex-col gap-2 pb-3 last:pb-0 ${l.available ? "" : "opacity-60"}`}>
              <div className="flex gap-3">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {l.imageUrl ? <img src={l.imageUrl} alt="" className="size-16 rounded-lg object-cover" /> : <span className="size-16 rounded-lg bg-muted" />}
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <div className="flex items-start justify-between gap-2">
                    <span className="flex items-center gap-1 font-medium">
                      {l.keepCold && <Snowflake className="size-4 text-sky-600" />}
                      {l.name}
                    </span>
                    <button
                      type="button"
                      disabled={removing === l.id}
                      onClick={() => remove(l.id)}
                      aria-label={ss.remove}
                      title={ss.remove}
                      className="-mt-1 -mr-1 flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground transition hover:bg-red-50 hover:text-red-600 disabled:opacity-50"
                    >
                      {removing === l.id ? <LoaderCircle className="size-4 animate-spin" /> : <Trash2 className="size-4" />}
                    </button>
                  </div>
                  <span className="text-xs text-muted-foreground">
                    {money(l.unitPrice)} {interpolate(ss.perUnit, { unit: localized(l.unit.name, locale) })}
                    {l.soldByWeight && ` · ${ss.weighed}`}
                  </span>
                  {l.rewardPoints > 0 && <span className="w-fit rounded bg-primary-soft px-1.5 py-0.5 text-xs font-semibold text-primary">{interpolate(ss.pointsBadge, { n: l.rewardPoints })}</span>}
                  <div className="flex items-center justify-between">
                    <QuantityStepper
                      value={l.quantity}
                      max={Math.max(1, l.stock)}
                      onChange={(n) => void setCartQuantity(l.id, n).then(() => load())}
                      labels={{ decrease: "−", increase: "+" }}
                      soft
                    />
                    <span className="font-semibold">{money(l.lineTotal)}</span>
                  </div>
                </div>
              </div>
              <input
                defaultValue={l.note ?? ""}
                maxLength={200}
                placeholder={ss.notePlaceholder}
                onBlur={(e) => e.target.value !== (l.note ?? "") && void updateSuperstoreLine(l.id, { note: e.target.value })}
                className="h-9 rounded-lg bg-muted px-3 text-sm outline-none placeholder:text-xs focus:ring-2 focus:ring-primary/40"
              />
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="text-muted-foreground">{ss.ifSoldOut}</span>
                <button type="button" className={pill(l.substitute)} onClick={() => !l.substitute && void updateSuperstoreLine(l.id, { substitute: true }).then(() => load())}>
                  {ss.substituteYes}
                </button>
                <button type="button" className={pill(!l.substitute)} onClick={() => l.substitute && void updateSuperstoreLine(l.id, { substitute: false }).then(() => load())}>
                  {ss.substituteNo}
                </button>
              </div>
            </div>
          ))}
          {basketError && <ErrorText>{basketError}</ErrorText>}
        </section>

        <section id="ss-address" className={`${card} ${bad(addressError)}`}>
          <div className="flex items-center gap-2">
            <h2 className="flex min-w-0 flex-1 items-center gap-2 font-semibold">
              <MapPin className="size-5 shrink-0 text-primary" />
              {ss.where}
            </h2>
            <button type="button" disabled={locating} onClick={locate} className={`${small} bg-primary-soft text-primary hover:brightness-95`}>
              {locating ? <LoaderCircle className="size-3.5 animate-spin" /> : here ? <Check className="size-3.5" /> : <LocateFixed className="size-3.5" />}
              {locating ? ss.locating : here ? ss.usingCurrent : ss.useCurrent}
            </button>
            {q.address && (
              <button type="button" onClick={() => setAddressModal("edit")} className={`${small} bg-primary text-white hover:opacity-90`}>
                <SquarePen className="size-3.5" />
                {ss.editAddress}
              </button>
            )}
          </div>
          {q.address && (
            <div className="flex flex-col gap-0.5 rounded-xl bg-muted p-3 text-sm">
              <span className="font-semibold">
                {q.address.recipientName} · {q.address.phone}
              </span>
              <span className="text-muted-foreground">{[q.address.line, q.address.village, q.address.district].filter(Boolean).join(", ")}</span>
            </div>
          )}
          {addresses.length > 1 && (
            <button type="button" onClick={() => setAddressModal("list")} className="flex w-fit items-center gap-1.5 text-sm font-semibold text-primary hover:underline">
              <ArrowLeftRight className="size-4" />
              {ss.changeAddress}
            </button>
          )}
          {!q.address && (
            <button type="button" onClick={() => setAddressModal("new")} className={`${small} w-fit bg-primary text-white hover:opacity-90`}>
              <Plus className="size-3.5" />
              {ss.addAddress}
            </button>
          )}
          {addressError && <ErrorText>{addressError}</ErrorText>}
        </section>

        <section id="ss-time" className={`${card} ${bad(slotError)}`}>
          <h2 className="flex items-center gap-2 font-semibold">
            <Clock className="size-5 text-primary" />
            {ss.when}
          </h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1 text-sm font-medium">
              {ss.chooseDay}
              <select value={sel?.day ?? ""} onChange={(e) => setDay(e.target.value)} className={field}>
                {q.days.map((d) => (
                  <option key={d.day} value={d.day}>
                    {dayLabel(ss.weekdays, d.day)}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-sm font-medium">
              {ss.chooseTime}
              <select value={sel?.slotId ?? ""} onChange={(e) => setSlotId(e.target.value)} className={field}>
                {daySlots.map((t) => (
                  <option key={t.id} value={t.id} disabled={t.full}>
                    {t.label}
                    {t.full ? ` · ${ss.slotFull}` : t.left !== null && t.left <= 5 ? ` · ${interpolate(ss.slotLeft, { n: t.left })}` : ""}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {slotError && <ErrorText>{slotError}</ErrorText>}
        </section>

      </div>

      <aside className="flex flex-col gap-4 lg:sticky lg:top-24 lg:self-start">
        <section className={`${card} bg-card`}>
          <Row label={ss.subtotal} value={money(q.subtotal)} />
          <Row label={ss.delivery} value={q.deliveryFee === null ? "—" : q.deliveryFee === 0 ? ss.free : money(q.deliveryFee)} />
          {q.freeDeliveryShort ? <p className="text-xs text-primary">{interpolate(ss.freeShort, { amount: money(q.freeDeliveryShort) })}</p> : null}
          <Row label={ss.total} value={money(q.total)} bold />
          {q.rewardPoints > 0 && (
            <div className="flex flex-col gap-1 rounded-xl bg-primary-soft p-3">
              <div className="flex justify-between text-sm font-semibold text-primary">
                <span>{ss.pointsTotal}</span>
                <span>{interpolate(ss.pointsBadge, { n: q.rewardPoints.toLocaleString("en-US") })}</span>
              </div>
              <p className="text-xs text-muted-foreground">{ss.pointsHow}</p>
            </div>
          )}
        </section>
        {q.transfer && (
          <div id="ss-pay" className={`flex scroll-mt-24 flex-col gap-2 rounded-2xl ${slipError ? `${bad(slipError)} p-2` : ""}`}>
          <PaymentPanel
            title={ss.payTitle}
            qrSrc={q.transfer.hasQr ? "/api/payment-qr" : null}
            amount={money(q.total)}
            transfer={q.transfer}
            slips={current}
            max={MAX_PAYMENT_SLIPS}
            onPickSlip={(f) => void pickSlip(f)}
            onRemoveSlip={(i) => setSlips((list) => list.filter((s) => s.preview !== current[i]?.preview))}
            dict={dict}
            soft
            slipTone="yellow"
          />
          {slipError && <div className="px-4 pb-3"><ErrorText>{slipError}</ErrorText></div>}
          </div>
        )}
        {/* The rules, right before paying, in their own colour so nobody misses them. */}
        <section className="flex flex-col gap-2.5 rounded-2xl bg-amber-50 p-4 text-amber-950 ring-1 ring-amber-200">
          <h2 className="flex items-center gap-1.5 text-sm font-bold">
            <TriangleAlert className="size-4 text-amber-600" />
            {ss.rulesTitle}
          </h2>
          <ul className="flex flex-col gap-1.5 text-xs leading-5">
            {[interpolate(ss.ruleFresh, { cutoff: q.cutoff }), interpolate(ss.ruleHome, { fee: money(q.redeliveryFee) }), ss.ruleWeight, ss.ruleOnline].map((r, i) => (
              <li key={i} className="flex gap-2">
                <span aria-hidden>{["🥬", "🏠", "⚖️", "💳"][i]}</span>
                {r}
              </li>
            ))}
          </ul>
        </section>
        <label
          id="ss-terms"
          className={`flex scroll-mt-24 cursor-pointer items-center gap-3 rounded-2xl p-4 font-bold shadow-[0_1px_3px_rgb(0_0_0/0.08)] transition ${accepted ? "bg-primary text-white" : termsError ? "bg-card ring-1 ring-red-500" : "bg-card hover:bg-muted"}`}
        >
          <input type="checkbox" checked={accepted} onChange={(e) => setAccepted(e.target.checked)} className="size-5 accent-white" />
          {ss.acceptAll}
        </label>
        {sel && (
          <label className="flex cursor-pointer items-center gap-3 rounded-2xl bg-card p-4 text-sm shadow-[0_1px_3px_rgb(0_0_0/0.08)]">
            <input type="checkbox" checked={weekly} onChange={(e) => setWeekly(e.target.checked)} className="size-5 accent-primary" />
            {interpolate(ss.saveWeekly, { weekday: ss.weekdays[new Date(`${sel.day}T00:00:00Z`).getUTCDay()]! })}
          </label>
        )}
        {termsError ? <ErrorText>{termsError}</ErrorText> : !accepted && <p className="text-sm font-semibold text-amber-700">⚠ {ss.termsNeeded}</p>}
        {tried && blocked && <ErrorText>{ss.fixAbove}</ErrorText>}
        {error && <p className="text-sm text-red-600">{error}</p>}
        <button type="button" disabled={!q.enabled || placing || loading} onClick={pay} className="flex h-12 items-center justify-center gap-2 rounded-full bg-primary font-semibold text-white hover:opacity-90 disabled:opacity-50">
          {placing && <LoaderCircle className="size-5 animate-spin" />}
          {ss.pay} · {money(q.total)}
        </button>
      </aside>
    </div>

    <Modal open={addressModal !== null} onClose={() => setAddressModal(null)} closeLabel={closeLabel} size="lg">
      {addressModal === "list" && (
        <div className="flex flex-col gap-4">
          <h2 className="pr-8 text-xl font-bold">{ss.changeAddress}</h2>
          <div role="radiogroup" aria-label={ss.changeAddress} className="flex flex-col gap-2">
            {addresses.map((a) => (
              <button
                key={a.id}
                type="button"
                role="radio"
                aria-checked={a.id === q.address?.id}
                onClick={() => {
                  setAddressId(a.id);
                  setAddressModal(null);
                }}
                className={`flex flex-col gap-0.5 rounded-xl p-3 text-left text-sm transition ${a.id === q.address?.id ? "bg-primary-soft ring-2 ring-primary" : "bg-muted hover:brightness-95"}`}
              >
                <span className="font-semibold">
                  {a.recipientName} · {a.phone}
                </span>
                <span className="text-muted-foreground">{[a.line, a.village, a.district].filter(Boolean).join(", ")}</span>
              </button>
            ))}
          </div>
          <button type="button" onClick={() => setAddressModal("new")} className="flex items-center justify-center gap-1.5 rounded-full bg-primary-soft py-2.5 text-sm font-semibold text-primary hover:brightness-95">
            <Plus className="size-4" />
            {ss.addAddress}
          </button>
        </div>
      )}
      {/* The same form as the address book; saving re-prices the delivery. */}
      {addressModal === "edit" && q.address && (
        <AddressForm
          locale={locale}
          dict={accountDict}
          initial={addresses.find((a) => a.id === q.address?.id) ?? null}
          isFirst={false}
          onSaved={() => {
            setAddressModal(null);
            setHere(null);
            router.refresh();
            load();
          }}
        />
      )}
      {addressModal === "new" && (
        <AddressForm
          locale={locale}
          dict={accountDict}
          initial={null}
          isFirst={addresses.length === 0}
          onSaved={(id) => {
            setAddressModal(null);
            router.refresh();
            if (id) setAddressId(id);
            else load();
          }}
        />
      )}
    </Modal>
    </>
  );
}

function ErrorText({ children }: { children: React.ReactNode }) {
  return (
    <p className="flex items-start gap-1.5 text-sm font-medium text-red-600">
      <TriangleAlert className="mt-0.5 size-4 shrink-0" />
      {children}
    </p>
  );
}

function Row({ label, value, bold }: { label: string; value: string; bold?: boolean }) {
  return (
    <div className={`flex justify-between ${bold ? "text-lg font-bold" : "text-sm"}`}>
      <span className={bold ? "" : "text-muted-foreground"}>{label}</span>
      <span className={bold ? "text-primary" : ""}>{value}</span>
    </div>
  );
}
