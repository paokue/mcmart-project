"use client";

import { formatMoney, SUPERSTORE_TEXT, type Locale } from "@talad/shared";
import { Check, Phone, Snowflake, Truck } from "lucide-react";
import { useEffect, useState, useTransition } from "react";
import { uploadCheckoutSlip } from "@/lib/cart-actions";
import { compressImage } from "@/lib/compress-image";
import { interpolate, localized } from "@/lib/format";
import { formatDate } from "@/lib/orders";
import { dayLabel, type SuperstoreOrder } from "@/lib/superstore";
import { redeliverSuperstore, sendClaim, superstoreOrder, uploadClaimPhoto } from "@/lib/superstore-actions";

const STEP_OF: Record<string, number> = { paying: -1, paid: 0, buying: 1, packed: 2, notHome: 2, onTheWay: 3, delivered: 4, completed: 4, cancelled: -1 };

/**
 * MC Superstore part of an order page: delivery day and slot, where it is (paid → market →
 * packed → on the way → delivered), weights and refunds, a new slot when nobody was home, and
 * the freshness guarantee.
 */
export function SuperstoreOrderPanel({ locale, number }: { locale: Locale; number: string }) {
  const ss = SUPERSTORE_TEXT[locale];
  const money = (n: number) => formatMoney(n, locale);
  const [o, setO] = useState<SuperstoreOrder | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [day, setDay] = useState<string | null>(null);
  const [slot, setSlot] = useState<string | null>(null);
  const [feeSlip, setFeeSlip] = useState<string | null>(null);
  const [items, setItems] = useState<string[]>([]);
  const [reason, setReason] = useState("");
  const [photos, setPhotos] = useState<string[]>([]);
  const [uploading, setUploading] = useState(false);

  useEffect(() => {
    void superstoreOrder(number).then((r) => (r.ok ? setO(r.data) : setError(ss.errors[r.error] ?? null)));
  }, [number, ss]);
  if (!o) return error ? <p className="text-sm text-red-600">{error}</p> : null;

  const d = o.delivery;
  const step = STEP_OF[o.stage] ?? -1;
  const newDay = o.days.find((x) => x.day === (day ?? o.days[0]?.day));
  const done = (r: { ok: true; data: SuperstoreOrder } | { ok: false; error: string }) => (r.ok ? (setO(r.data), setError(null)) : setError(ss.errors[r.error] ?? ss.error));
  const card = "flex flex-col gap-3 rounded-2xl bg-card p-4 shadow-[0_1px_3px_rgb(0_0_0/0.08)]";
  const pill = (active: boolean, disabled?: boolean) => `rounded-full px-3 py-1 text-sm ${active ? "bg-primary font-semibold text-white" : "bg-muted hover:brightness-95"} ${disabled ? "opacity-50" : ""}`;

  async function upload(file: File, kind: "slip" | "claim") {
    setUploading(true);
    const form = new FormData();
    const small = await compressImage(file);
    if (kind === "slip") {
      form.set("slip", small);
      const r = await uploadCheckoutSlip(form);
      if (r.ok) setFeeSlip(r.slipKey);
    } else {
      form.set("file", small);
      const r = await uploadClaimPhoto(form);
      if (r.ok) setPhotos((p) => [...p, r.data.key].slice(0, 4));
    }
    setUploading(false);
  }

  return (
    <>
      <section className={card}>
        <p className="flex items-center gap-2 font-semibold">
          <Truck className="size-5 text-primary" />
          {interpolate(ss.deliveryOn, { day: dayLabel(ss.weekdays, d.day), slot: d.slot })}
        </p>
        <ol className="grid grid-cols-5 gap-1 text-center text-xs">
          {ss.steps.map((label, i) => (
            <li key={label} className={`flex flex-col items-center gap-1 ${i <= step ? "font-semibold text-primary" : "text-muted-foreground"}`}>
              <span className={`flex size-6 items-center justify-center rounded-full ${i <= step ? "bg-primary text-white" : "bg-muted"}`}>{i <= step && <Check className="size-3.5" />}</span>
              {label}
            </li>
          ))}
        </ol>
        <p className="text-sm text-muted-foreground">{ss.stages[o.stage]}</p>
        {o.stage === "onTheWay" && d.arrivingAt && <p className="rounded-xl bg-primary-soft p-2 text-sm font-medium text-primary">{ss.arriving}</p>}
        <div className="flex flex-wrap gap-2">
          {o.phone && (
            <a href={`tel:${o.phone}`} className="flex h-9 items-center gap-2 rounded-full px-4 text-sm font-semibold bg-primary-soft text-primary hover:brightness-95">
              <Phone className="size-4" />
              {ss.callStore}
            </a>
          )}
          {d.hasProof && (
            <a href={`/api/orders/${encodeURIComponent(o.number)}/delivery-photo`} target="_blank" rel="noreferrer" className="flex h-9 items-center rounded-full bg-muted px-4 text-sm font-semibold">
              {ss.proof}
            </a>
          )}
        </div>
      </section>

      {d.redelivery && (
        <section className={`${card} ${d.redelivery.paidAt ? "" : "bg-red-50 dark:bg-red-950/40"}`}>
          <h2 className="font-semibold">{ss.notHomeTitle}</h2>
          <p className="text-sm">{d.redelivery.paidAt ? ss.redeliveryPaid : d.redelivery.slipSent ? ss.redeliverySent : interpolate(ss.notHomeBody, { fee: money(d.redelivery.fee) })}</p>
          {d.redelivery.needed && (
            <>
              <div className="flex flex-wrap gap-2">
                {o.days.map((x) => (
                  <button key={x.day} type="button" className={pill(newDay?.day === x.day)} onClick={() => setDay(x.day)}>
                    {dayLabel(ss.weekdays, x.day)}
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap gap-2">
                {newDay?.slots.map((s) => (
                  <button key={s.id} type="button" disabled={s.full} className={pill(slot === s.id, s.full)} onClick={() => setSlot(s.id)}>
                    {s.label}
                  </button>
                ))}
              </div>
              <label className="text-sm">
                {ss.slipTitle}: <input type="file" accept="image/*" onChange={(e) => e.target.files?.[0] && void upload(e.target.files[0], "slip")} />
                {feeSlip && <Check className="inline size-4 text-primary" />}
              </label>
              <button
                type="button"
                disabled={!newDay || !slot || !feeSlip || pending || uploading}
                onClick={() => start(async () => done(await redeliverSuperstore(o.number, { day: newDay!.day, slotId: slot!, slipKey: feeSlip! })))}
                className="h-10 rounded-full bg-primary px-5 font-semibold text-white disabled:opacity-50"
              >
                {ss.sendFee}
              </button>
            </>
          )}
        </section>
      )}

      <section className={card}>
        {o.items.map((i) => {
          const unit = localized(i.unit.name, locale);
          const packed = i.substituteName ? interpolate(ss.replacedWith, { name: i.substituteName }) : i.packedQuantity === 0 ? ss.soldOut : i.packedQuantity !== null && i.packedQuantity !== i.quantity ? interpolate(ss.packedAs, { n: i.packedQuantity, unit }) : null;
          return (
            <div key={i.id} className="text-sm">
              <p className="flex items-center gap-1">
                {i.keepCold && <Snowflake className="size-4 text-sky-600" />}
                {i.name} × {i.quantity} {unit}
              </p>
              {i.note && <p className="text-xs text-muted-foreground">“{i.note}”</p>}
              {packed && <p className="text-xs">{packed}</p>}
              {i.refundAmount > 0 && <p className="text-xs text-primary">{interpolate(ss.refunded, { amount: money(i.refundAmount) })}</p>}
            </div>
          );
        })}
        {o.refundTotal > 0 && <p className="font-semibold text-primary">{interpolate(ss.refundTotal, { amount: money(o.refundTotal) })}</p>}
        {o.pointsEarned > 0 ? (
          <p className="font-semibold text-primary">{interpolate(ss.pointsEarned, { n: o.pointsEarned.toLocaleString("en-US") })}</p>
        ) : (
          o.rewardPoints > 0 &&
          o.status !== "COMPLETED" &&
          o.status !== "CANCELLED" && (
            <p className="rounded-xl bg-primary-soft p-3 text-sm">
              <span className="font-semibold text-primary">{interpolate(ss.pointsBadge, { n: o.rewardPoints.toLocaleString("en-US") })}</span> · {ss.pointsHow}
            </p>
          )
        )}
      </section>

      {o.claims.map((c) => (
        <section key={c.id} className={card}>
          <p className="font-semibold">
            {ss.claimTitle} · {ss.claimStatus[c.status]}
          </p>
          <p className="text-sm text-muted-foreground">{c.reason}</p>
          {c.points ? <p className="text-sm text-primary">{interpolate(ss.claimPoints, { n: c.points })}</p> : null}
          {c.decisionNote && <p className="text-sm">{c.decisionNote}</p>}
        </section>
      ))}

      {o.claimUntil && (
        <section className={card}>
          <h2 className="font-semibold">🥬 {ss.claimTitle}</h2>
          <p className="text-sm text-muted-foreground">{interpolate(ss.claimBody, { time: formatDate(o.claimUntil, locale, true) })}</p>
          <p className="text-sm">{ss.claimPick}</p>
          <div className="flex flex-wrap gap-2">
            {o.items.map((i) => (
              <button key={i.id} type="button" className={pill(items.includes(i.id))} onClick={() => setItems((l) => (l.includes(i.id) ? l.filter((x) => x !== i.id) : [...l, i.id]))}>
                {i.name}
              </button>
            ))}
          </div>
          <textarea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} rows={2} placeholder={ss.claimReason} className="rounded-lg bg-muted p-2 text-sm" />
          <label className="text-sm">
            {ss.claimPhotos}: <input type="file" accept="image/*" onChange={(e) => e.target.files?.[0] && void upload(e.target.files[0], "claim")} /> {photos.length}/4
          </label>
          <button
            type="button"
            disabled={!items.length || !reason.trim() || !photos.length || pending || uploading}
            onClick={() => start(async () => done(await sendClaim(o.number, { itemIds: items, reason: reason.trim(), photoKeys: photos })))}
            className="h-10 self-start rounded-full bg-primary px-5 font-semibold text-white disabled:opacity-50"
          >
            {ss.claimSend}
          </button>
        </section>
      )}
      {error && <p className="text-sm text-red-600">{error}</p>}
    </>
  );
}
