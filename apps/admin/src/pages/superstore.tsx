import { formatPhone, nextSuperstoreDay, type SuperstoreSettings, type SuperstoreStage } from '@talad/shared'
import { Button } from '@talad/ui/components/button'
import { Card, CardContent, CardHeader, CardTitle } from '@talad/ui/components/card'
import { Input } from '@talad/ui/components/input'
import { MoneyInput } from '@talad/ui/components/money-input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@talad/ui/components/table'
import { cn } from '@talad/ui/lib/utils'
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { Ban, Bike, Camera, Check, Clock, History, MapPin, PackageCheck, Printer, Snowflake, Sprout, Truck, UserX, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router'
import { toast } from 'sonner'
import { FlagBadge } from '@/components/badges'
import { ConfirmDialog, type ConfirmOptions } from '@/components/confirm-dialog'
import { ContactButtons } from '@/components/contact-buttons'
import { PrivateFileThumb } from '@/components/file-viewer'
import { FilterTabs, Pager, SearchBox } from '@/components/list-controls'
import { PageBody, PageIntro, TopBar } from '@/components/page-header'
import { EmptyState, ErrorState, LoadingState } from '@/components/states'
import { useLabelPrinter } from '@/hooks/use-label-printer'
import { useSearchParamInput, useUrlParams } from '@/hooks/use-url-params'
import { useI18n } from '@/i18n/context'
import { ApiError, api, send, upload } from '@/lib/api'
import { fill, formatDate, formatMoney, formatNumber, localized } from '@/lib/format'
import { ALERTS_KEY } from '@/nav'

type Named = { code: string; name: Record<string, string> }

interface BuyingList {
  day: string
  cutoffAt: string
  paidOrders: number
  reviewingOrders: number
  waitingOrders: number
  estimatedCost: number
  items: ({ productId: string; name: string; unit: Named; category: { id: string; name: Record<string, string> }; soldByWeight: boolean; keepCold: boolean; imageUrl: string | null; orderCount: number; notes: string[] } & Record<PaymentState, number>)[]
}

type PaymentState = 'paid' | 'reviewing' | 'waiting'
type HistoryResult = 'success' | 'cancelled' | 'failed' | 'refunded'
const PAY_TONE: Record<PaymentState, 'good' | 'warn' | 'muted'> = { paid: 'good', reviewing: 'warn', waiting: 'muted' }
const RESULT_TONE: Record<HistoryResult, 'good' | 'muted' | 'bad' | 'info'> = { success: 'good', cancelled: 'muted', failed: 'bad', refunded: 'info' }
const RESULTS: HistoryResult[] = ['success', 'cancelled', 'failed', 'refunded']

interface HistoryPage {
  items: (DeliveryRow & { result: HistoryResult; finishedAt: string; cancelReason: string | null })[]
  counts: Record<HistoryResult, number>
  total: number
  page: number
  pageSize: number
}

interface DeliveryRow {
  number: string
  status: string
  stage: SuperstoreStage
  isNew: boolean
  payState: PaymentState
  total: number
  itemCount: number
  cold: boolean
  customer: { id: string; name: string; phone: string | null }
  recipient: { name: string; phone: string | null }
  address: string
  district: string
  delivery: {
    day: string
    slotId: string
    slot: string
    latitude: number
    longitude: number
    fee: number
    attempts: number
    arrivingAt: string | null
    deliveredAt: string | null
    notHomeAt: string | null
    redeliveryFee: number | null
    redeliverySlipSent: boolean
    redeliveryPaidAt: string | null
    hasProof: boolean
  }
  openClaims: number
}

interface Deliveries {
  day: string
  cutoffAt: string
  slots: { id: string; label: string; capacity: number; orders: number }[]
  counts: Partial<Record<SuperstoreStage, number>>
  items: DeliveryRow[]
  revenue: number
}

interface OrderView extends DeliveryRow {
  orderNumber: string
  note: string | null
  subtotal: number
  rewardPoints: number
  pointsEarned: number
  payment: { status: string; method: string } | null
  items: { id: string; name: string; quantity: number; unitPrice: number; lineTotal: number; unit: Named; soldByWeight: boolean; keepCold: boolean; imageUrl: string | null; note: string | null; substitute: boolean; packedQuantity: number | null; substituteName: string | null; refundAmount: number }[]
  claims: { id: string; itemIds: string[]; reason: string; photos: number; status: 'OPEN' | 'APPROVED' | 'REJECTED'; points: number | null; refundAmount: number | null; decisionNote: string | null; createdAt: string }[]
  history: { status: string; actorType: string | null; note: string | null; createdAt: string }[]
  redeliveryFee: number
}

const STAGE_TONE: Record<SuperstoreStage, 'good' | 'warn' | 'info' | 'bad' | 'muted'> = {
  paying: 'warn',
  paid: 'info',
  buying: 'info',
  packed: 'info',
  onTheWay: 'good',
  notHome: 'bad',
  delivered: 'good',
  completed: 'muted',
  cancelled: 'muted',
}

export function StageBadge({ stage }: { stage: SuperstoreStage }) {
  const { t } = useI18n()
  return <FlagBadge tone={STAGE_TONE[stage]}>{t.superstore.stages[stage]}</FlagBadge>
}

const mapUrl = (lat: number, lng: number) => `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`

function useSettings() {
  return useQuery({ queryKey: ['admin', 'superstore', 'settings'], queryFn: () => api<{ settings: SuperstoreSettings; shop: { id: string; slug: string; name: string } }>('/admin/superstore/settings') })
}

/** The day's work: what to buy at the market, then the orders to pack and deliver. */
export function SuperstoreTodayPage() {
  const { t } = useI18n()
  const { params, set } = useUrlParams()
  const settings = useSettings()
  const fallback = settings.data ? (nextSuperstoreDay(settings.data.settings)?.day ?? '') : ''
  const day = params.get('day') ?? fallback
  const tab = params.get('tab') === 'deliveries' ? 'deliveries' : params.get('tab') === 'history' ? 'history' : 'buying'
  const slotId = params.get('slot') ?? ''

  return (
    <>
      <TopBar title={t.nav.ssToday} />
      <PageBody>
        <PageIntro title={t.superstore.todayTitle} description={fill(t.superstore.todayDescription, { cutoff: settings.data?.settings.cutoff ?? '18:00' })} />
        <div className="flex flex-wrap items-center gap-3">
          {tab !== 'history' && (
            <label className="flex items-center gap-2 text-sm font-medium">
              {t.superstore.day}
              <Input type="date" value={day} onChange={(e) => set({ day: e.target.value || undefined, slot: undefined })} className="w-44" />
            </label>
          )}
          <FilterTabs
            tabs={[
              { key: 'buying' as const, label: t.superstore.tabs.buying },
              { key: 'deliveries' as const, label: t.superstore.tabs.deliveries },
              { key: 'history' as const, label: t.superstore.tabs.history },
            ]}
            active={tab}
            onSelect={(k) => set({ tab: k === 'buying' ? undefined : k, result: undefined, q: undefined, page: undefined })}
          />
        </div>
        {tab === 'history' ? <HistoryView /> : !day ? <LoadingState /> : tab === 'buying' ? <BuyingListView day={day} /> : <DeliveriesView day={day} slotId={slotId} onSlot={(s) => set({ slot: s || undefined })} />}
      </PageBody>
    </>
  )

}

function CutoffNote({ cutoffAt }: { cutoffAt: string }) {
  const { t, locale } = useI18n()
  const passed = new Date(cutoffAt) <= new Date()
  return (
    <p className={cn('flex items-center gap-1.5 text-sm', passed ? 'font-medium text-primary' : 'text-muted-foreground')}>
      <Clock className="size-4" />
      {passed ? t.superstore.closed : fill(t.superstore.cutoffAt, { time: formatDate(cutoffAt, locale, true) })}
    </p>
  )
}

function Flags({ cold, weighed }: { cold?: boolean; weighed?: boolean }) {
  const { t } = useI18n()
  return (
    <>
      {cold && (
        <span className="inline-flex items-center gap-0.5 rounded bg-sky-100 px-1.5 py-0.5 text-[11px] font-medium text-sky-800 dark:bg-sky-950 dark:text-sky-200">
          <Snowflake className="size-3" />
          {t.superstore.cold}
        </span>
      )}
      {weighed && <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-medium text-amber-800 dark:bg-amber-950 dark:text-amber-200">{t.superstore.weighed}</span>}
    </>
  )
}

function BuyingListView({ day }: { day: string }) {
  const { t, locale } = useI18n()
  const list = useQuery({ queryKey: ['admin', 'superstore', 'buying', day], queryFn: () => api<BuyingList>(`/admin/superstore/buying-list?day=${day}`), placeholderData: keepPreviousData })
  if (list.isPending) return <LoadingState />
  if (list.isError) return <ErrorState onRetry={() => void list.refetch()} />
  const b = list.data
  return (
    <Card className="gap-3">
      <CardHeader className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-col gap-1">
          <CardTitle className="text-base">{t.superstore.tabs.buying}</CardTitle>
          <CutoffNote cutoffAt={b.cutoffAt} />
          <p className="text-sm text-muted-foreground">
            {fill(t.superstore.paidOrders, { n: b.paidOrders })}
            {b.reviewingOrders > 0 && ` · ${fill(t.superstore.reviewingOrders, { n: b.reviewingOrders })}`}
            {b.waitingOrders > 0 && ` · ${fill(t.superstore.waitingOrders, { n: b.waitingOrders })}`} · {fill(t.superstore.estimatedCost, { amount: formatMoney(b.estimatedCost, locale) })}
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => window.print()}>
          <Printer />
          {t.superstore.print}
        </Button>
      </CardHeader>
      <CardContent className="px-0">
        {b.items.length === 0 ? (
          <EmptyState icon={Sprout} title={t.superstore.noOrders} />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-6">{t.superstore.product}</TableHead>
                <TableHead>{t.superstore.category}</TableHead>
                <TableHead className="text-right">{t.superstore.toBuy}</TableHead>
                <TableHead>{t.superstore.payment}</TableHead>
                <TableHead className="text-right">{t.superstore.orders}</TableHead>
                <TableHead className="pr-6">{t.superstore.notes}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {b.items.map((i) => (
                <TableRow key={i.productId}>
                  <TableCell className="pl-6">
                    <div className="flex items-center gap-2">
                      {i.imageUrl ? <img src={i.imageUrl} alt="" className="size-9 rounded object-cover" /> : <span className="size-9 rounded bg-muted" />}
                      <div className="flex flex-col gap-0.5">
                        <span className="font-medium">{i.name}</span>
                        <span className="flex gap-1">
                          <Flags cold={i.keepCold} weighed={i.soldByWeight} />
                        </span>
                      </div>
                    </div>
                  </TableCell>
                  <TableCell className="text-muted-foreground">{localized(i.category.name, locale)}</TableCell>
                  <TableCell className="text-right text-base font-semibold tabular-nums">
                    {formatNumber(i.paid, locale)} {localized(i.unit.name, locale)}
                  </TableCell>
                  <TableCell>
                    <span className="flex flex-wrap gap-1">
                      {i.reviewing > 0 && <PayBadge state="reviewing" quantity={i.reviewing} unit={localized(i.unit.name, locale)} />}
                      {i.waiting > 0 && <PayBadge state="waiting" quantity={i.waiting} unit={localized(i.unit.name, locale)} />}
                      {i.reviewing === 0 && i.waiting === 0 && <PayBadge state="paid" />}
                    </span>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{i.orderCount}</TableCell>
                  <TableCell className="max-w-72 pr-6 text-xs text-muted-foreground">{i.notes.join(' · ') || '—'}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  )
}

function PayBadge({ state, quantity, unit }: { state: PaymentState; quantity?: number; unit?: string }) {
  const { t, locale } = useI18n()
  return (
    <FlagBadge tone={PAY_TONE[state]}>
      {t.superstore.payState[state]}
      {quantity !== undefined && ` · ${formatNumber(quantity, locale)} ${unit ?? ''}`}
    </FlagBadge>
  )
}

/** Finished orders on every day: delivered, cancelled, never paid, refunded. */
function HistoryView() {
  const { t, locale } = useI18n()
  const { params, set, page } = useUrlParams()
  const raw = params.get('result') ?? ''
  const result = (RESULTS as string[]).includes(raw) ? (raw as HistoryResult) : ''
  const q = params.get('q') ?? ''
  const [search, setSearch] = useSearchParamInput(q, set)
  const query = new URLSearchParams({ page: String(page) })
  if (result) query.set('result', result)
  if (q) query.set('q', q)
  const list = useQuery({
    queryKey: ['admin', 'superstore', 'history', { result, q, page }],
    queryFn: () => api<HistoryPage>(`/admin/superstore/history?${query}`),
    placeholderData: keepPreviousData,
  })
  const counts = list.data?.counts
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <FilterTabs
          tabs={[{ key: '' as const, label: t.superstore.results.all }, ...RESULTS.map((r) => ({ key: r, label: t.superstore.results[r], count: counts?.[r] }))]}
          active={result}
          onSelect={(k) => set({ result: k || undefined, page: undefined })}
        />
        <SearchBox value={search} onChange={setSearch} placeholder={t.superstore.historySearch} />
      </div>
      {list.isPending ? (
        <LoadingState />
      ) : list.isError ? (
        <ErrorState onRetry={() => void list.refetch()} />
      ) : list.data.items.length === 0 ? (
        <EmptyState icon={History} title={t.superstore.noHistory} />
      ) : (
        <>
          <Card className="py-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-4">{t.superstore.orders}</TableHead>
                  <TableHead>{t.superstore.deliveryDay}</TableHead>
                  <TableHead>{t.superstore.customer}</TableHead>
                  <TableHead>{t.superstore.area}</TableHead>
                  <TableHead className="text-right">{t.superstore.total}</TableHead>
                  <TableHead className="pr-4 text-right">{t.superstore.finished}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {list.data.items.map((o) => (
                  <TableRow key={o.number}>
                    <TableCell className="pl-4">
                      <div className="flex flex-col gap-1">
                        <Link to={`/superstore/orders/${o.number}`} className="font-mono font-medium hover:underline">
                          {o.number}
                        </Link>
                        <span className="flex flex-wrap items-center gap-1">
                          <FlagBadge tone={RESULT_TONE[o.result]}>{t.superstore.results[o.result]}</FlagBadge>
                          {o.openClaims > 0 && <FlagBadge tone="bad">{fill(t.superstore.claimsOpen, { n: o.openClaims })}</FlagBadge>}
                        </span>
                        {o.cancelReason && <span className="max-w-64 text-xs text-muted-foreground">{o.cancelReason}</span>}
                      </div>
                    </TableCell>
                    <TableCell className="tabular-nums">
                      <span className="block">{formatDate(`${o.delivery.day}T00:00:00+07:00`, locale)}</span>
                      <span className="text-xs text-muted-foreground">{o.delivery.slot}</span>
                    </TableCell>
                    <TableCell>
                      <span className="block font-medium">{o.recipient.name}</span>
                      {o.recipient.phone && <span className="text-xs text-muted-foreground">{formatPhone(o.recipient.phone)}</span>}
                    </TableCell>
                    <TableCell className="max-w-64 min-w-40 text-sm whitespace-normal text-muted-foreground"><span className="line-clamp-2 break-words" title={o.address}>{o.address}</span></TableCell>
                    <TableCell className="text-right whitespace-nowrap tabular-nums">{formatMoney(o.total, locale)}</TableCell>
                    <TableCell className="pr-4 text-right text-sm text-muted-foreground">{formatDate(o.finishedAt, locale, true)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>
          <Pager page={list.data.page} totalPages={Math.ceil(list.data.total / list.data.pageSize)} onPage={(p) => set({ page: String(p) })} />
        </>
      )}
    </div>
  )
}

function DeliveriesView({ day, slotId, onSlot }: { day: string; slotId: string; onSlot: (slot: string) => void }) {
  const { t, locale } = useI18n()
  const printer = useLabelPrinter()
  const list = useQuery({
    queryKey: ['admin', 'superstore', 'deliveries', day, slotId],
    queryFn: () => api<Deliveries>(`/admin/superstore/deliveries?day=${day}${slotId ? `&slotId=${encodeURIComponent(slotId)}` : ''}`),
    placeholderData: keepPreviousData,
  })
  if (list.isPending) return <LoadingState />
  if (list.isError) return <ErrorState onRetry={() => void list.refetch()} />
  const d = list.data
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <FilterTabs
          tabs={[{ key: '', label: t.superstore.allSlots }, ...d.slots.map((s) => ({ key: s.id, label: s.label, count: s.orders }))]}
          active={slotId}
          onSelect={onSlot}
        />
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex flex-col items-end gap-0.5">
            <CutoffNote cutoffAt={d.cutoffAt} />
            <span className="text-sm text-muted-foreground">{fill(t.superstore.revenue, { amount: formatMoney(d.revenue, locale) })}</span>
          </div>
          <Button variant="outline" disabled={printer.busy} onClick={() => void printer.print(`day=${day}${slotId ? `&slotId=${encodeURIComponent(slotId)}` : ''}`)}>
            <Printer />
            {t.superstore.printLabels}
          </Button>
        </div>
      </div>
      {printer.sheet}
      <div className="flex flex-wrap gap-2 text-sm">
        {(Object.keys(t.superstore.stages) as SuperstoreStage[])
          .filter((s) => d.counts[s])
          .map((s) => (
            <span key={s} className="flex items-center gap-1.5">
              <StageBadge stage={s} />
              <span className="tabular-nums">{d.counts[s]}</span>
            </span>
          ))}
      </div>
      {d.items.length === 0 ? (
        <EmptyState icon={Truck} title={t.superstore.noOrders} />
      ) : (
        <Card className="py-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-4">{t.superstore.orders}</TableHead>
                <TableHead>{t.superstore.slot}</TableHead>
                <TableHead>{t.superstore.customer}</TableHead>
                <TableHead>{t.superstore.area}</TableHead>
                <TableHead className="text-right">{t.superstore.total}</TableHead>
                <TableHead className="pr-4" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {d.items.map((o) => (
                <TableRow key={o.number}>
                  <TableCell className="pl-4">
                    <div className="flex flex-col gap-1">
                      <Link to={`/superstore/orders/${o.number}`} className="font-mono font-medium hover:underline">
                        {o.number}
                      </Link>
                      <span className="flex flex-wrap items-center gap-1">
                        {o.isNew && <FlagBadge tone="bad">{t.superstore.newOrder}</FlagBadge>}
                        {o.payState === 'reviewing' ? <PayBadge state="reviewing" /> : <StageBadge stage={o.stage} />}
                        <Flags cold={o.cold} />
                        {o.stage === 'notHome' && o.delivery.redeliverySlipSent && <FlagBadge tone="warn">{t.superstore.feeSlipSent}</FlagBadge>}
                        {o.openClaims > 0 && <FlagBadge tone="bad">{fill(t.superstore.claimsOpen, { n: o.openClaims })}</FlagBadge>}
                      </span>
                    </div>
                  </TableCell>
                  <TableCell className="tabular-nums">{o.delivery.slot}</TableCell>
                  <TableCell>
                    <span className="block font-medium">{o.recipient.name}</span>
                    {o.recipient.phone && <span className="text-xs text-muted-foreground">{formatPhone(o.recipient.phone)}</span>}
                  </TableCell>
                  <TableCell className="max-w-64 min-w-40 text-sm whitespace-normal text-muted-foreground"><span className="line-clamp-2 break-words" title={o.address}>{o.address}</span></TableCell>
                  <TableCell className="text-right whitespace-nowrap tabular-nums">{formatMoney(o.total, locale)}</TableCell>
                  <TableCell className="pr-4 text-right">
                    <Button asChild variant="ghost" size="sm">
                      <a href={mapUrl(o.delivery.latitude, o.delivery.longitude)} target="_blank" rel="noreferrer">
                        <MapPin />
                        {t.superstore.openMap}
                      </a>
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
      )}
    </div>
  )
}

/** One order: pack it (weights, sold-out items), send it out, and record what happened at the door. */
export function SuperstoreOrderPage() {
  const { number = '' } = useParams()
  const { t, locale } = useI18n()
  const queryClient = useQueryClient()
  const key = ['admin', 'superstore', 'order', number]
  const order = useQuery({ queryKey: key, queryFn: () => api<OrderView>(`/admin/superstore/orders/${encodeURIComponent(number)}`) })
  const [confirm, setConfirm] = useState<ConfirmOptions | null>(null)
  const [busy, setBusy] = useState(false)
  const [pack, setPack] = useState<Record<string, { packedQuantity?: string; soldOut?: boolean; substituteName?: string }>>({})
  const [minutes, setMinutes] = useState('15')
  const [photo, setPhoto] = useState<File | null>(null)
  const printer = useLabelPrinter()
  // Opening a paid order marks it seen: refresh the "new orders" badge.
  const loaded = order.data?.number
  useEffect(() => {
    if (loaded) void queryClient.invalidateQueries({ queryKey: ALERTS_KEY })
  }, [loaded, queryClient])

  if (order.isPending || order.isError) {
    return (
      <>
        <TopBar title={number} backTo="/superstore?tab=deliveries" />
        {order.isPending ? <LoadingState /> : <ErrorState onRetry={() => void order.refetch()} />}
      </>
    )
  }
  const o = order.data
  const d = o.delivery
  const base = `/admin/superstore/orders/${encodeURIComponent(o.number)}`
  const errorText = (e: unknown) => (e instanceof ApiError ? e.message : t.common.saveError)

  async function act(fn: () => Promise<unknown>) {
    setBusy(true)
    try {
      await fn()
      await queryClient.invalidateQueries({ queryKey: ['admin', 'superstore'] })
      void queryClient.invalidateQueries({ queryKey: ALERTS_KEY })
      toast.success(t.superstore.done)
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  const packLines = () =>
    o.items.map((i) => {
      const p = pack[i.id] ?? {}
      const qty = p.packedQuantity?.trim() ? Number(p.packedQuantity.replace(',', '.')) : undefined
      return { id: i.id, ...(qty !== undefined && Number.isFinite(qty) && { packedQuantity: qty }), ...(p.soldOut && { soldOut: true, substituteName: p.substituteName?.trim() || undefined }) }
    })

  const canPack = o.status === 'CONFIRMED'
  const waitingFee = o.stage === 'notHome'

  return (
    <>
      <TopBar title={o.number} backTo={`/superstore?day=${d.day}&tab=deliveries`} />
      <PageBody>
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="font-mono text-2xl font-semibold">{o.number}</h2>
          <StageBadge stage={o.stage} />
          <Flags cold={o.cold} />
          <span className="text-sm text-muted-foreground">
            {formatDate(`${d.day}T00:00:00+07:00`, locale)} · {d.slot} · {fill(t.superstore.attempts, { n: d.attempts })}
          </span>
          {o.status !== 'PENDING' && o.status !== 'CANCELLED' && (
            <Button variant="outline" size="sm" className="ml-auto" disabled={printer.busy} onClick={() => void printer.print(`number=${encodeURIComponent(o.number)}`)}>
              <Printer />
              {t.superstore.printLabel}
            </Button>
          )}
        </div>
        {printer.sheet}

        <div className="grid gap-5 lg:grid-cols-[1fr_22rem]">
          <div className="flex min-w-0 flex-col gap-5">
            <Card className="gap-3">
              <CardHeader>
                <CardTitle className="text-base">{t.superstore.packTitle}</CardTitle>
                {canPack && <p className="text-sm text-muted-foreground">{t.superstore.packHint}</p>}
              </CardHeader>
              <CardContent className="flex flex-col divide-y">
                {o.items.map((i) => {
                  const p = pack[i.id] ?? {}
                  const setP = (v: Partial<typeof p>) => setPack((all) => ({ ...all, [i.id]: { ...all[i.id], ...v } }))
                  return (
                    <div key={i.id} className="flex flex-wrap items-start gap-3 py-3 first:pt-0">
                      {i.imageUrl ? <img src={i.imageUrl} alt="" className="size-12 rounded object-cover" /> : <span className="size-12 rounded bg-muted" />}
                      <div className="flex min-w-0 flex-1 flex-col gap-1">
                        <span className="flex flex-wrap items-center gap-1.5 font-medium">
                          {i.name}
                          <Flags cold={i.keepCold} weighed={i.soldByWeight} />
                        </span>
                        <span className="text-sm text-muted-foreground">
                          {t.superstore.ordered}: {formatNumber(i.quantity, locale)} {localized(i.unit.name, locale)} × {formatMoney(i.unitPrice, locale)} = {formatMoney(i.lineTotal, locale)}
                        </span>
                        {i.note && <span className="text-sm text-amber-800 dark:text-amber-200">“{i.note}”</span>}
                        <span className="text-xs text-muted-foreground">{i.substitute ? t.superstore.replaceOk : t.superstore.refundOnly}</span>
                        {!canPack && (i.packedQuantity !== null || i.substituteName || i.refundAmount > 0) && (
                          <span className="text-sm">
                            {i.substituteName ? `→ ${i.substituteName}` : i.packedQuantity === 0 ? t.superstore.soldOut : i.packedQuantity !== null && `${t.superstore.packed}: ${formatNumber(i.packedQuantity, locale)} ${localized(i.unit.name, locale)}`}
                            {i.refundAmount > 0 && <span className="ml-2 text-primary">{fill(t.superstore.refunded, { amount: formatMoney(i.refundAmount, locale) })}</span>}
                          </span>
                        )}
                      </div>
                      {canPack && (
                        <div className="flex w-full flex-col gap-2 sm:w-56">
                          {i.soldByWeight && !p.soldOut && (
                            <label className="flex items-center gap-2 text-sm">
                              {t.superstore.packed}
                              <Input inputMode="decimal" placeholder={String(i.quantity)} value={p.packedQuantity ?? ''} onChange={(e) => setP({ packedQuantity: e.target.value })} className="h-8" />
                            </label>
                          )}
                          <label className="flex items-center gap-2 text-sm">
                            <input type="checkbox" checked={!!p.soldOut} onChange={(e) => setP({ soldOut: e.target.checked })} />
                            {t.superstore.soldOut}
                          </label>
                          {p.soldOut && i.substitute && <Input placeholder={t.superstore.replaceWith} value={p.substituteName ?? ''} onChange={(e) => setP({ substituteName: e.target.value })} className="h-8" />}
                        </div>
                      )}
                    </div>
                  )
                })}
              </CardContent>
            </Card>

            {o.claims.length > 0 && (
              <Card className="gap-3">
                <CardHeader>
                  <CardTitle className="text-base">{t.superstore.claimsTitle}</CardTitle>
                </CardHeader>
                <CardContent className="flex flex-col gap-2 text-sm">
                  {o.claims.map((c) => (
                    <Link key={c.id} to="/superstore/claims" className="flex items-center justify-between gap-2 rounded-lg border p-2 hover:bg-muted">
                      <span>{c.reason}</span>
                      <FlagBadge tone={c.status === 'OPEN' ? 'warn' : c.status === 'APPROVED' ? 'good' : 'muted'}>{t.superstore.claimStatus[c.status]}</FlagBadge>
                    </Link>
                  ))}
                </CardContent>
              </Card>
            )}

            <Card className="gap-3">
              <CardHeader>
                <CardTitle className="text-base">{t.superstore.history}</CardTitle>
              </CardHeader>
              <CardContent>
                <ol className="flex flex-col gap-2 text-sm">
                  {o.history.map((h, i) => (
                    <li key={i} className="flex flex-wrap gap-x-2">
                      <span className="text-muted-foreground tabular-nums">{formatDate(h.createdAt, locale, true)}</span>
                      <span className="font-medium">{t.orderStatus[h.status as keyof typeof t.orderStatus] ?? h.status}</span>
                      {h.note && <span className="text-muted-foreground">· {h.note}</span>}
                    </li>
                  ))}
                </ol>
              </CardContent>
            </Card>
          </div>

          <div className="flex flex-col gap-5">
            <Card className="gap-2">
              <CardHeader>
                <CardTitle className="text-base">{t.superstore.deliverTo}</CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-2 text-sm">
                <p className="font-medium">{o.recipient.name}</p>
                {o.recipient.phone && <p>{formatPhone(o.recipient.phone)}</p>}
                <p className="text-muted-foreground">{o.address}</p>
                {o.note && <p className="rounded-lg bg-muted p-2">{o.note}</p>}
                <div className="flex flex-wrap gap-2">
                  {o.recipient.phone && <ContactButtons phone={o.recipient.phone} callLabel={t.customers.call} chatLabel={t.customers.whatsapp} />}
                  <Button asChild variant="outline">
                    <a href={mapUrl(d.latitude, d.longitude)} target="_blank" rel="noreferrer">
                      <MapPin />
                      {t.superstore.openMap}
                    </a>
                  </Button>
                </div>
              </CardContent>
            </Card>

            <Card className="gap-3">
              <CardContent className="flex flex-col gap-3">
                <div className="flex justify-between text-sm">
                  <span className="text-muted-foreground">{t.superstore.total}</span>
                  <span className="font-semibold tabular-nums">{formatMoney(o.total, locale)}</span>
                </div>
                {o.pointsEarned > 0 ? (
                  <p className="text-sm font-medium text-primary">{fill(t.superstore.pointsGiven, { n: formatNumber(o.pointsEarned, locale) })}</p>
                ) : (
                  o.rewardPoints > 0 &&
                  o.status !== 'CANCELLED' && <p className="text-sm text-muted-foreground">{fill(t.superstore.pointsOnReceive, { n: formatNumber(o.rewardPoints, locale) })}</p>
                )}
                {canPack && (
                  <Button disabled={busy} onClick={() => void act(() => send('POST', `${base}/pack`, { items: packLines() }))}>
                    <PackageCheck />
                    {t.superstore.markPacked}
                  </Button>
                )}
                {o.status === 'PACKED' && !waitingFee && (
                  <Button disabled={busy} onClick={() => void act(() => send('POST', `${base}/out`))}>
                    <Truck />
                    {t.superstore.outForDelivery}
                  </Button>
                )}
                {waitingFee && (
                  <div className="flex flex-col gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-900 dark:border-red-900 dark:bg-red-950 dark:text-red-100">
                    <span className="flex items-center gap-1.5 font-medium">
                      <UserX className="size-4" />
                      {t.superstore.stages.notHome}
                    </span>
                    {d.redeliverySlipSent ? (
                      <>
                        <span>{fill(t.superstore.redeliverySent, { day: d.day, slot: d.slot })}</span>
                        <PrivateFileThumb path={`${base}/redelivery-slip`} title={t.superstore.feeSlipSent} className="w-28" />
                        <div className="flex flex-wrap gap-2">
                          <Button size="sm" disabled={busy} onClick={() => void act(() => send('POST', `${base}/redelivery`, { approve: true }))}>
                            <Check />
                            {t.superstore.confirmFee}
                          </Button>
                          <Button size="sm" variant="outline" disabled={busy} onClick={() => void act(() => send('POST', `${base}/redelivery`, { approve: false }))}>
                            <X />
                            {t.superstore.rejectFee}
                          </Button>
                        </div>
                      </>
                    ) : (
                      <>
                        <span>{fill(t.superstore.redeliveryWaiting, { fee: formatMoney(d.redeliveryFee ?? o.redeliveryFee, locale) })}</span>
                        <Button size="sm" variant="outline" className="self-start bg-background" disabled={busy} onClick={() => void act(() => send('POST', `${base}/redelivery`, { approve: true }))}>
                          {t.superstore.waiveFee}
                        </Button>
                      </>
                    )}
                  </div>
                )}
                {o.status === 'SHIPPED' && (
                  <>
                    <div className="flex items-end gap-2">
                      <label className="flex flex-1 flex-col gap-1 text-sm">
                        {t.superstore.arrivingMinutes}
                        <Input inputMode="numeric" value={minutes} onChange={(e) => setMinutes(e.target.value.replace(/\D/g, '').slice(0, 3))} className="h-9" />
                      </label>
                      <Button variant="outline" disabled={busy || !Number(minutes)} onClick={() => void act(() => send('POST', `${base}/arriving`, { minutes: Number(minutes) }))}>
                        <Bike />
                        {t.superstore.sendArriving}
                      </Button>
                    </div>
                    {d.arrivingAt && <p className="text-xs text-muted-foreground">{t.superstore.arriving}: {formatDate(d.arrivingAt, locale, true)}</p>}
                    <label className="flex flex-col gap-1 text-sm">
                      <span className="flex items-center gap-1.5">
                        <Camera className="size-4" />
                        {t.superstore.deliveredPhoto}
                      </span>
                      <Input type="file" accept="image/*" capture="environment" onChange={(e) => setPhoto(e.target.files?.[0] ?? null)} />
                    </label>
                    <Button
                      disabled={busy}
                      onClick={() =>
                        void act(() => (photo ? upload(`${base}/delivered`, photo) : send('POST', `${base}/delivered`)).then(() => setPhoto(null)))
                      }
                    >
                      <Check />
                      {t.superstore.delivered}
                    </Button>
                    <Button
                      variant="outline"
                      className="text-destructive hover:text-destructive"
                      disabled={busy}
                      onClick={() =>
                        setConfirm({
                          title: t.superstore.notHomeConfirm,
                          description: fill(t.superstore.notHomeBody, { fee: formatMoney(o.redeliveryFee, locale) }),
                          confirmLabel: t.superstore.notHome,
                          destructive: true,
                          onConfirm: async () => {
                            await send('POST', `${base}/not-home`)
                            await queryClient.invalidateQueries({ queryKey: ['admin', 'superstore'] })
                          },
                          errorText,
                        })
                      }
                    >
                      <UserX />
                      {t.superstore.notHome}
                    </Button>
                  </>
                )}
                {d.hasProof && <PrivateFileThumb path={`${base}/proof`} title={t.superstore.photo} className="w-32" />}
                {(o.status === 'CONFIRMED' || o.status === 'PACKED') && (
                  <Button
                    variant="ghost"
                    className="text-destructive hover:text-destructive"
                    disabled={busy}
                    onClick={() =>
                      setConfirm({
                        title: t.superstore.cancelOrder,
                        description: t.superstore.cancelBody,
                        confirmLabel: t.superstore.cancelOrder,
                        destructive: true,
                        reason: { required: true },
                        onConfirm: async ({ reason }) => {
                          await send('POST', `${base}/cancel`, { reason })
                          await queryClient.invalidateQueries({ queryKey: ['admin', 'superstore'] })
                          void queryClient.invalidateQueries({ queryKey: ALERTS_KEY })
                        },
                        errorText,
                      })
                    }
                  >
                    <Ban />
                    {t.superstore.cancelOrder}
                  </Button>
                )}
                <Link to={`/orders/${o.number}`} className="text-center text-xs text-muted-foreground hover:underline">
                  {o.orderNumber}
                </Link>
              </CardContent>
            </Card>
          </div>
        </div>
      </PageBody>
      <ConfirmDialog options={confirm} onClose={() => setConfirm(null)} />
    </>
  )
}

interface ClaimList {
  items: { id: string; number: string; customer: { id: string; name: string; phone: string | null }; items: { id: string; name: string; quantity: number; lineTotal: number }[]; reason: string; photos: number; status: 'OPEN' | 'APPROVED' | 'REJECTED'; refundAmount: number | null; points: number | null; decisionNote: string | null; createdAt: string }[]
  page: number
  totalPages: number
  open: number
}

/** Freshness guarantee: bad items reported with photos; approve to refund as points. */
export function SuperstoreClaimsPage() {
  const { t, locale } = useI18n()
  const { params, set, page } = useUrlParams()
  const status = (['OPEN', 'APPROVED', 'REJECTED'] as const).find((s) => s === params.get('status')) ?? 'OPEN'
  const queryClient = useQueryClient()
  const list = useQuery({ queryKey: ['admin', 'superstore', 'claims', status, page], queryFn: () => api<ClaimList>(`/admin/superstore/claims?status=${status}&page=${page}`), placeholderData: keepPreviousData })
  const [amounts, setAmounts] = useState<Record<string, string>>({})
  const [confirm, setConfirm] = useState<ConfirmOptions | null>(null)

  async function decide(id: string, body: { approve: boolean; amount?: number; note?: string }) {
    await send('POST', `/admin/superstore/claims/${id}/decide`, body)
    await queryClient.invalidateQueries({ queryKey: ['admin', 'superstore'] })
    void queryClient.invalidateQueries({ queryKey: ALERTS_KEY })
    toast.success(t.superstore.done)
  }

  return (
    <>
      <TopBar title={t.nav.ssClaims} />
      <PageBody>
        <PageIntro title={t.superstore.claimsTitle} description={t.superstore.claimsDescription} />
        <FilterTabs
          tabs={(['OPEN', 'APPROVED', 'REJECTED'] as const).map((k) => ({ key: k, label: t.superstore.claimStatus[k], count: k === 'OPEN' ? list.data?.open : undefined }))}
          active={status}
          onSelect={(k) => set({ status: k === 'OPEN' ? undefined : k, page: undefined })}
        />
        {list.isPending ? (
          <LoadingState />
        ) : list.isError ? (
          <ErrorState onRetry={() => void list.refetch()} />
        ) : list.data.items.length === 0 ? (
          <EmptyState icon={Sprout} title={t.superstore.noClaims} />
        ) : (
          <div className="flex flex-col gap-3">
            {list.data.items.map((c) => {
              const max = c.items.reduce((n, i) => n + i.lineTotal, 0)
              return (
                <Card key={c.id} className="gap-3">
                  <CardContent className="flex flex-col gap-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <Link to={`/superstore/orders/${c.number}`} className="font-mono font-medium hover:underline">
                          {c.number}
                        </Link>
                        <span className="text-sm text-muted-foreground">
                          {c.customer.name} · {formatDate(c.createdAt, locale, true)}
                        </span>
                      </div>
                      <FlagBadge tone={c.status === 'OPEN' ? 'warn' : c.status === 'APPROVED' ? 'good' : 'muted'}>{t.superstore.claimStatus[c.status]}</FlagBadge>
                    </div>
                    <p className="text-sm">
                      <span className="text-muted-foreground">{t.superstore.claimItems}: </span>
                      {c.items.map((i) => `${i.name} (${formatMoney(i.lineTotal, locale)})`).join(', ')}
                    </p>
                    <p className="rounded-lg bg-muted p-2 text-sm">{c.reason}</p>
                    <div className="flex flex-wrap gap-2">
                      {Array.from({ length: c.photos }, (_, i) => (
                        <PrivateFileThumb key={i} path={`/admin/superstore/claims/${c.id}/photos/${i}`} title={fill(t.common.imageOf, { n: i + 1, total: c.photos })} className="w-24" />
                      ))}
                    </div>
                    {c.status === 'OPEN' ? (
                      <div className="flex flex-wrap items-end gap-2">
                        <label className="flex flex-col gap-1 text-sm">
                          {t.superstore.refundAmount}
                          <MoneyInput value={amounts[c.id] ?? String(max)} onValueChange={(v) => setAmounts((a) => ({ ...a, [c.id]: v }))} className="w-44" />
                        </label>
                        <Button onClick={() => void decide(c.id, { approve: true, amount: Number(amounts[c.id] ?? max) }).catch(() => toast.error(t.common.saveError))}>
                          <Check />
                          {t.superstore.approve}
                        </Button>
                        <Button
                          variant="outline"
                          onClick={() =>
                            setConfirm({
                              title: t.superstore.reject,
                              description: c.reason,
                              confirmLabel: t.superstore.reject,
                              destructive: true,
                              reason: { label: t.superstore.rejectReason, required: true },
                              onConfirm: ({ reason }) => decide(c.id, { approve: false, note: reason }),
                            })
                          }
                        >
                          <X />
                          {t.superstore.reject}
                        </Button>
                      </div>
                    ) : (
                      <p className="text-sm text-muted-foreground">
                        {c.status === 'APPROVED' && c.refundAmount !== null && `${formatMoney(c.refundAmount, locale)} → ${c.points}`}
                        {c.decisionNote && ` ${c.decisionNote}`}
                      </p>
                    )}
                  </CardContent>
                </Card>
              )
            })}
            <Pager page={list.data.page} totalPages={list.data.totalPages} onPage={(p) => set({ page: p > 1 ? String(p) : undefined })} />
          </div>
        )}
      </PageBody>
      <ConfirmDialog options={confirm} onClose={() => setConfirm(null)} />
    </>
  )
}
