import { formatPhone } from '@talad/shared'
import { useI18n } from '@/i18n/context'
import { fill, formatDate, formatMoney, formatNumber, localized } from '@/lib/format'

export interface LabelItem {
  name: string
  quantity: number
  packedQuantity: number | null
  unit: { code: string; name: Record<string, string> }
  soldByWeight: boolean
  keepCold: boolean
  note: string | null
  substituteName: string | null
  soldOut: boolean
}

export interface Label {
  number: string
  total: number
  cold: boolean
  recipient: { name: string; phone: string | null }
  address: string
  district: string
  delivery: { day: string; slot: string; fee: number }
  orderNote: string | null
  items: LabelItem[]
}

export interface Labels {
  contact: { name: string; store: string; phone: string; whatsapp: string }
  labels: Label[]
}

/** MC Superstore stickers, one per order (100 × 150 mm), shown only when printing. */
export function LabelSheet({ data }: { data: Labels }) {
  return (
    <div className="label-sheet">
      {data.labels.map((l) => (
        <Sticker key={l.number} label={l} contact={data.contact} />
      ))}
    </div>
  )
}

function Sticker({ label: l, contact }: { label: Label; contact: Labels['contact'] }) {
  const { t, locale } = useI18n()
  const s = t.superstore.label
  return (
    <section className="label flex flex-col gap-2 font-sans text-[10pt] leading-snug">
      <header className="flex items-center gap-2 border-b-2 border-black pb-1.5">
        <img src="/brand-logo.png" alt="" className="size-10" />
        <div className="flex flex-1 flex-col">
          <span className="text-[12pt] font-bold">
            {contact.name} · {contact.store}
          </span>
          <span className="text-[9pt]">
            {s.call} {formatPhone(contact.phone)}
            {contact.whatsapp !== contact.phone && ` · ${s.whatsapp} ${formatPhone(contact.whatsapp)}`}
            {contact.whatsapp === contact.phone && ` (${s.whatsapp})`}
          </span>
        </div>
      </header>

      <div className="flex items-end justify-between gap-2">
        <div className="flex flex-col">
          <span className="text-[13pt] font-bold">{formatDate(`${l.delivery.day}T00:00:00+07:00`, locale)}</span>
          <span className="text-[15pt] font-extrabold tabular-nums">{l.delivery.slot}</span>
        </div>
        <span className="font-mono text-[10pt] font-bold">{l.number}</span>
      </div>
      {l.cold && <div className="rounded border-2 border-black px-2 py-0.5 text-center text-[10pt] font-bold">❄ {s.cold}</div>}

      <div className="flex flex-col rounded border border-black p-1.5">
        <span className="text-[8pt] uppercase">{s.deliverTo}</span>
        <span className="text-[13pt] font-bold">{l.recipient.name}</span>
        {l.recipient.phone && <span className="text-[13pt] font-bold tabular-nums">{formatPhone(l.recipient.phone)}</span>}
        <span className="text-[9.5pt]">{l.address}</span>
      </div>

      <table className="w-full border-collapse text-[9pt]">
        <thead>
          <tr className="border-b border-black text-left">
            <th className="py-0.5 font-bold">{fill(s.items, { n: l.items.length })}</th>
            <th className="py-0.5 text-right font-bold">{s.qty}</th>
          </tr>
        </thead>
        <tbody>
          {l.items.map((i, n) => (
            <tr key={n} className="border-b border-dashed border-black/40 align-top">
              <td className="py-0.5 pr-1">
                <span className={i.soldOut ? 'line-through' : ''}>
                  {i.keepCold && '❄ '}
                  {i.name}
                </span>
                {i.soldOut && <b> · {s.soldOut}</b>}
                {i.substituteName && <span> → {i.substituteName}</span>}
                {i.note && <span className="block text-[8pt] italic">“{i.note}”</span>}
              </td>
              <td className="py-0.5 text-right whitespace-nowrap tabular-nums">
                {formatNumber(i.soldByWeight && i.packedQuantity !== null && !i.soldOut ? i.packedQuantity : i.quantity, locale)} {localized(i.unit.name, locale)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {l.orderNote && (
        <p className="text-[9pt]">
          <b>{s.note}:</b> {l.orderNote}
        </p>
      )}

      <footer className="mt-auto flex flex-col gap-1 border-t-2 border-black pt-1.5">
        <div className="flex justify-between text-[11pt] font-bold">
          <span>{s.paid}</span>
          <span className="tabular-nums">{formatMoney(l.total, locale)}</span>
        </div>
        <p className="text-[7.5pt]">{s.thanks}</p>
      </footer>
    </section>
  )
}
