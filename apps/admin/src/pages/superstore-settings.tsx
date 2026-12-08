import { LAO_PROVINCES, PROVINCE_CODES, type ProvinceCode, type SuperstoreSettings } from '@talad/shared'
import { Button } from '@talad/ui/components/button'
import { Card, CardContent, CardHeader, CardTitle } from '@talad/ui/components/card'
import { Input } from '@talad/ui/components/input'
import { MoneyInput } from '@talad/ui/components/money-input'
import { Switch } from '@talad/ui/components/switch'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { LoaderCircle, Plus, X } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Field } from '@/components/field'
import { PageBody, PageIntro, TopBar } from '@/components/page-header'
import { ErrorState, LoadingState } from '@/components/states'
import { useI18n } from '@/i18n/context'
import { api, send } from '@/lib/api'

type Data = { settings: SuperstoreSettings; shop: { id: string; slug: string; name: string } }

/** The Superstore rules: minimum order, cut-off, time slots, areas and fees. */
export function SuperstoreSettingsPage() {
  const { t } = useI18n()
  const data = useQuery({ queryKey: ['admin', 'superstore', 'settings'], queryFn: () => api<Data>('/admin/superstore/settings') })
  return (
    <>
      <TopBar title={t.nav.ssSettings} />
      <PageBody>
        <PageIntro title={t.superstore.settingsTitle} description={t.superstore.settingsDescription} />
        {data.isPending ? <LoadingState /> : data.isError ? <ErrorState onRetry={() => void data.refetch()} /> : <Form initial={data.data.settings} />}
      </PageBody>
    </>
  )
}

function Form({ initial }: { initial: SuperstoreSettings }) {
  const { t, locale } = useI18n()
  const queryClient = useQueryClient()
  const [s, setS] = useState(initial)
  const [closed, setClosed] = useState(initial.closedDates.join(', '))
  const [districts, setDistricts] = useState(initial.areas.map((a) => a.districts.join(', ')))
  const [lat, setLat] = useState(String(initial.center.latitude))
  const [lng, setLng] = useState(String(initial.center.longitude))
  const [busy, setBusy] = useState(false)
  const patch = (p: Partial<SuperstoreSettings>) => setS((x) => ({ ...x, ...p }))
  const select = 'h-9 w-full rounded-md border border-input bg-background px-3 text-sm'

  async function save() {
    setBusy(true)
    try {
      const body: SuperstoreSettings = {
        ...s,
        closedDates: closed.split(/[\s,]+/).filter(Boolean),
        center: Number.isFinite(Number(lat)) && Number.isFinite(Number(lng)) && lat.trim() && lng.trim() ? { latitude: Number(lat), longitude: Number(lng) } : s.center,
        areas: s.areas.map((a, i) => ({ ...a, districts: (districts[i] ?? '').split(',').map((d) => d.trim()).filter(Boolean) })),
      }
      const res = await send<{ settings: SuperstoreSettings }>('PUT', '/admin/superstore/settings', { settings: body })
      setS(res.settings)
      setClosed(res.settings.closedDates.join(', '))
      setLat(String(res.settings.center.latitude))
      setLng(String(res.settings.center.longitude))
      setDistricts(res.settings.areas.map((a) => a.districts.join(', ')))
      await queryClient.invalidateQueries({ queryKey: ['admin', 'superstore'] })
      toast.success(t.common.saved)
    } catch {
      toast.error(t.common.saveError)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <Card className="gap-4">
        <CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <label className="flex items-center justify-between gap-3 rounded-lg border p-3 text-sm font-medium sm:col-span-2 lg:col-span-3">
            {t.superstore.enabled}
            <Switch checked={s.enabled} onCheckedChange={(c) => patch({ enabled: c })} />
          </label>
          <Field id="minOrder" label={t.superstore.minOrder}>
            <MoneyInput id="minOrder" value={s.minOrder} onValueChange={(v) => patch({ minOrder: Number(v || 0) })} />
          </Field>
          <Field id="cutoff" label={t.superstore.cutoff}>
            <Input id="cutoff" type="time" value={s.cutoff} onChange={(e) => patch({ cutoff: e.target.value })} />
          </Field>
          <Field id="leadDays" label={t.superstore.leadDays}>
            <Input id="leadDays" inputMode="numeric" value={s.leadDays} onChange={(e) => patch({ leadDays: Number(e.target.value.replace(/\D/g, '') || 1) })} />
          </Field>
          <Field id="freeOver" label={t.superstore.freeOver} hint={t.superstore.freeOverHint}>
            <MoneyInput id="freeOver" value={s.freeDeliveryOver ?? ''} onValueChange={(v) => patch({ freeDeliveryOver: v ? Number(v) : null })} />
          </Field>
          <Field id="redelivery" label={t.superstore.redeliveryFee}>
            <MoneyInput id="redelivery" value={s.redeliveryFee} onValueChange={(v) => patch({ redeliveryFee: Number(v || 0) })} />
          </Field>
          <Field id="phone" label={t.superstore.phone}>
            <Input id="phone" inputMode="tel" placeholder="+856 20…" value={s.phone ?? ''} onChange={(e) => patch({ phone: e.target.value || null })} />
          </Field>
          <Field id="claimHours" label={t.superstore.claimHours}>
            <Input id="claimHours" inputMode="numeric" value={s.claimHours} onChange={(e) => patch({ claimHours: Number(e.target.value.replace(/\D/g, '') || 1) })} />
          </Field>
          <Field id="reminder" label={t.superstore.reminderTime}>
            <Input id="reminder" type="time" value={s.reminderTime} onChange={(e) => patch({ reminderTime: e.target.value })} />
          </Field>
          <Field id="payMin" label={t.superstore.paymentMinutes}>
            <Input id="payMin" inputMode="numeric" value={s.paymentMinutes} onChange={(e) => patch({ paymentMinutes: Number(e.target.value.replace(/\D/g, '') || 5) })} />
          </Field>
          <div className="sm:col-span-2 lg:col-span-3">
            <Field id="closed" label={t.superstore.closedDates}>
              <Input id="closed" placeholder="2026-12-31, 2027-01-01" value={closed} onChange={(e) => setClosed(e.target.value)} />
            </Field>
          </div>
        </CardContent>
      </Card>

      <Card className="gap-3">
        <CardHeader>
          <CardTitle className="text-base">{t.superstore.slots}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-2">
          {s.slots.map((slot, i) => (
            <div key={i} className="flex flex-wrap items-end gap-2">
              <label className="flex flex-col gap-1 text-xs">
                {t.superstore.from}
                <Input type="time" value={slot.start} onChange={(e) => patch({ slots: s.slots.map((x, j) => (j === i ? { ...x, start: e.target.value } : x)) })} className="w-32" />
              </label>
              <label className="flex flex-col gap-1 text-xs">
                {t.superstore.to}
                <Input type="time" value={slot.end} onChange={(e) => patch({ slots: s.slots.map((x, j) => (j === i ? { ...x, end: e.target.value } : x)) })} className="w-32" />
              </label>
              <label className="flex flex-col gap-1 text-xs">
                {t.superstore.capacity}
                <Input inputMode="numeric" value={slot.capacity} onChange={(e) => patch({ slots: s.slots.map((x, j) => (j === i ? { ...x, capacity: Number(e.target.value.replace(/\D/g, '') || 0) } : x)) })} className="w-40" />
              </label>
              <Button variant="ghost" size="icon" aria-label={t.common.delete} disabled={s.slots.length <= 1} onClick={() => patch({ slots: s.slots.filter((_, j) => j !== i) })}>
                <X />
              </Button>
            </div>
          ))}
          <Button
            variant="outline"
            size="sm"
            className="self-start"
            onClick={() => patch({ slots: [...s.slots, { id: `slot-${Date.now().toString(36)}`, start: '18:00', end: '20:00', capacity: 30 }] })}
          >
            <Plus />
            {t.superstore.addSlot}
          </Button>
        </CardContent>
      </Card>

      <Card className="gap-3">
        <CardHeader>
          <CardTitle className="text-base">{t.superstore.areas}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {s.areas.map((a, i) => (
            <div key={i} className="grid gap-2 rounded-lg border p-3 sm:grid-cols-[12rem_1fr_10rem_auto] sm:items-end">
              <label className="flex flex-col gap-1 text-xs">
                {t.superstore.province}
                <select className={select} value={a.province} onChange={(e) => patch({ areas: s.areas.map((x, j) => (j === i ? { ...x, province: e.target.value as ProvinceCode } : x)) })}>
                  {PROVINCE_CODES.map((p) => (
                    <option key={p} value={p}>
                      {LAO_PROVINCES[p][locale === 'lo' ? 'lo' : 'en']}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-xs">
                {t.superstore.districts}
                <Input value={districts[i] ?? ''} onChange={(e) => setDistricts((d) => d.map((x, j) => (j === i ? e.target.value : x)))} />
              </label>
              <label className="flex flex-col gap-1 text-xs">
                {t.superstore.fee}
                <MoneyInput value={a.fee} onValueChange={(v) => patch({ areas: s.areas.map((x, j) => (j === i ? { ...x, fee: Number(v || 0) } : x)) })} />
              </label>
              <Button
                variant="ghost"
                size="icon"
                aria-label={t.common.delete}
                onClick={() => {
                  patch({ areas: s.areas.filter((_, j) => j !== i) })
                  setDistricts((d) => d.filter((_, j) => j !== i))
                }}
              >
                <X />
              </Button>
            </div>
          ))}
          <div className="max-w-sm">
            <Field id="otherFee" label={t.superstore.otherFee} hint={t.superstore.otherFeeHint}>
              <MoneyInput id="otherFee" value={s.otherFee ?? ''} onValueChange={(v) => patch({ otherFee: v ? Number(v) : null })} />
            </Field>
          </div>
          <div className="grid gap-4 border-t pt-4 sm:grid-cols-3">
            <Field id="radius" label={t.superstore.radius} hint={t.superstore.radiusHint}>
              <Input id="radius" inputMode="numeric" value={s.radiusKm ?? ''} onChange={(e) => {
                const n = e.target.value.replace(/\D/g, '')
                patch({ radiusKm: n ? Number(n) : null })
              }} />
            </Field>
            <Field id="centerLat" label={t.superstore.centerLat} hint={t.superstore.centerHint}>
              <Input id="centerLat" inputMode="decimal" value={lat} onChange={(e) => setLat(e.target.value)} />
            </Field>
            <Field id="centerLng" label={t.superstore.centerLng}>
              <Input id="centerLng" inputMode="decimal" value={lng} onChange={(e) => setLng(e.target.value)} />
            </Field>
          </div>
          <a
            className="self-start text-sm font-medium text-primary hover:underline"
            href={`https://www.google.com/maps/search/?api=1&query=${lat},${lng}`}
            target="_blank"
            rel="noreferrer"
          >
            {t.superstore.openCenter}
          </a>
          <Button
            variant="outline"
            size="sm"
            className="self-start"
            onClick={() => {
              patch({ areas: [...s.areas, { province: 'VT', districts: [], fee: 15_000 }] })
              setDistricts((d) => [...d, ''])
            }}
          >
            <Plus />
            {t.superstore.addArea}
          </Button>
        </CardContent>
      </Card>

      <Button className="self-end" disabled={busy} onClick={() => void save()}>
        {busy && <LoaderCircle className="animate-spin" />}
        {t.common.save}
      </Button>
    </div>
  )
}
