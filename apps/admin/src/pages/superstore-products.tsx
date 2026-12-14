import type { GroupTier } from '@talad/shared'
import { Button } from '@talad/ui/components/button'
import { Card, CardContent } from '@talad/ui/components/card'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@talad/ui/components/dialog'
import { Input } from '@talad/ui/components/input'
import { MoneyInput } from '@talad/ui/components/money-input'
import { Switch } from '@talad/ui/components/switch'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@talad/ui/components/table'
import { Textarea } from '@talad/ui/components/textarea'
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { Carrot, ExternalLink, Eye, EyeOff, ImagePlus, LoaderCircle, Pencil, Plus, ShoppingBasket, Snowflake, Trash2, X } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { toast } from 'sonner'
import { FlagBadge } from '@/components/badges'
import { Field } from '@/components/field'
import { FilterTabs, Pager, SearchBox } from '@/components/list-controls'
import { PageBody, PageIntro, TopBar } from '@/components/page-header'
import { EmptyState, ErrorState, LoadingState } from '@/components/states'
import { useSearchParamInput, useUrlParams } from '@/hooks/use-url-params'
import { useI18n } from '@/i18n/context'
import { ApiError, api, send, upload } from '@/lib/api'
import { fill, formatDate, formatMoney, localized, storefrontUrl } from '@/lib/format'

type L10n = Record<string, string>
interface Row {
  id: string
  name: string
  sku: string
  slug: string
  price: number
  compareAtPrice: number | null
  published: boolean
  soldByWeight: boolean
  keepCold: boolean
  rewardPoints: number
  groupTiers: GroupTier[]
  imageUrl: string | null
  category: { id: string; name: L10n }
  unit: { id: string; code: string; name: L10n }
  soldCount: number
}
interface ProductList {
  items: Row[]
  page: number
  totalPages: number
  total: number
  shop: { id: string; slug: string; name: string }
}
interface Editing {
  id: string | null
  name: string
  description: string
  categoryId: string
  unitId: string
  price: string
  compareAtPrice: string
  soldByWeight: boolean
  keepCold: boolean
  rewardPoints: string
  groupTiers: { minQuantity: string; price: string }[]
  images: { key: string; url: string }[]
  published: boolean
}
interface Category {
  id: string
  name: L10n
  children?: Category[]
}

const blank: Editing = { id: null, name: '', description: '', categoryId: '', unitId: '', price: '', compareAtPrice: '', rewardPoints: '0', soldByWeight: false, keepCold: false, groupTiers: [], images: [], published: true }

function useCatalog() {
  const categories = useQuery({ queryKey: ['public', 'categories'], queryFn: () => api<Category[]>('/categories'), staleTime: 300_000 })
  const units = useQuery({ queryKey: ['public', 'units'], queryFn: () => api<{ id: string; code: string; name: L10n }[]>('/units'), staleTime: 300_000 })
  const flat = (list: Category[] = [], depth = 0): { id: string; name: L10n; depth: number }[] => list.flatMap((c) => [{ id: c.id, name: c.name, depth }, ...flat(c.children, depth + 1)])
  return { categories: flat(categories.data), units: units.data ?? [] }
}

const select = 'h-9 w-full rounded-md border border-input bg-background px-3 text-sm'

/** Superstore's products: add and edit them, update prices every morning, hide and unhide. No stock: MC Mart buys what is ordered. */
export function SuperstoreProductsPage() {
  const { t, locale } = useI18n()
  const { params, set, page } = useUrlParams()
  const q = params.get('q') ?? ''
  const status = params.get('status') === 'published' || params.get('status') === 'hidden' ? (params.get('status') as 'published' | 'hidden') : 'all'
  const categoryId = params.get('category') ?? ''
  const { categories } = useCatalog()
  const [search, setSearch] = useSearchParamInput(q, set)
  const queryClient = useQueryClient()
  const query = new URLSearchParams({ page: String(page) })
  if (q) query.set('q', q)
  if (status !== 'all') query.set('status', status)
  if (categoryId) query.set('categoryId', categoryId)
  const list = useQuery({ queryKey: ['admin', 'superstore', 'products', { q, status, categoryId, page }], queryFn: () => api<ProductList>(`/admin/superstore/products?${query}`), placeholderData: keepPreviousData })
  const [editing, setEditing] = useState<Editing | null>(null)
  const [prices, setPrices] = useState<Record<string, { price?: string; rewardPoints?: string }>>({})
  const [saving, setSaving] = useState(false)
  const [toggling, setToggling] = useState<string | null>(null)
  const changed = Object.entries(prices).filter(([, v]) => v.price !== undefined || v.rewardPoints !== undefined)

  async function open(id: string) {
    try {
      const p = await api<Omit<Editing, 'price' | 'compareAtPrice' | 'rewardPoints' | 'groupTiers' | 'description'> & { price: number; compareAtPrice: number | null; rewardPoints: number; groupTiers: GroupTier[]; description: string | null }>(`/admin/superstore/products/${id}`)
      setEditing({
        ...p,
        description: p.description ?? '',
        price: String(p.price),
        compareAtPrice: p.compareAtPrice ? String(p.compareAtPrice) : '',
        rewardPoints: String(p.rewardPoints),
        groupTiers: p.groupTiers.map((g) => ({ minQuantity: String(g.minQuantity), price: String(g.price) })),
      })
    } catch {
      toast.error(t.common.loadError)
    }
  }

  async function savePrices() {
    const rows = list.data?.items ?? []
    setSaving(true)
    try {
      const body = changed.map(([id, v]) => {
        const row = rows.find((r) => r.id === id)
        return { id, price: Number(v.price ?? row?.price), ...(v.rewardPoints !== undefined && { rewardPoints: Number(v.rewardPoints || 0) }) }
      })
      const res = await send<{ updated: number }>('PUT', '/admin/superstore/prices', { rows: body })
      setPrices({})
      await queryClient.invalidateQueries({ queryKey: ['admin', 'superstore', 'products'] })
      toast.success(fill(t.superstore.pricesSaved, { n: res.updated }))
    } catch {
      toast.error(t.common.saveError)
    } finally {
      setSaving(false)
    }
  }

  async function setPublished(p: Row, published: boolean) {
    setToggling(p.id)
    try {
      await send('PATCH', `/admin/superstore/products/${p.id}/published`, { published })
      await queryClient.invalidateQueries({ queryKey: ['admin', 'superstore', 'products'] })
      toast.success(published ? t.superstore.shownDone : t.superstore.hiddenDone)
    } catch {
      toast.error(t.common.saveError)
    } finally {
      setToggling(null)
    }
  }

  return (
    <>
      <TopBar title={t.nav.ssProducts} />
      <PageBody>
        <PageIntro
          title={t.superstore.productsTitle}
          description={t.superstore.productsDescription}
          actions={
            <div className="flex flex-wrap gap-2">
              {list.data && (
                <Button asChild variant="outline">
                  <a href={storefrontUrl.shop(locale, list.data.shop.slug)} target="_blank" rel="noreferrer">
                    {t.superstore.openStore}
                    <ExternalLink />
                  </a>
                </Button>
              )}
              <Button onClick={() => setEditing(blank)}>
                <Plus />
                {t.superstore.addProduct}
              </Button>
            </div>
          }
        />
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <FilterTabs
            tabs={(['all', 'published', 'hidden'] as const).map((k) => ({ key: k, label: t.superstore.filters[k] }))}
            active={status}
            onSelect={(k) => set({ status: k === 'all' ? undefined : k, page: undefined })}
          />
          <div className="flex flex-col gap-2 sm:flex-row">
            <select aria-label={t.superstore.category} className={`${select} sm:w-56`} value={categoryId} onChange={(e) => set({ category: e.target.value || undefined, page: undefined })}>
              <option value="">{t.superstore.allCategories}</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {'— '.repeat(c.depth)}
                  {localized(c.name, locale)}
                </option>
              ))}
            </select>
            <SearchBox value={search} onChange={setSearch} placeholder={t.common.search} />
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-muted/50 p-3 text-sm">
          <span>
            <span className="font-medium">{t.superstore.morningPrices}: </span>
            <span className="text-muted-foreground">{t.superstore.morningHint}</span>
          </span>
          <Button size="sm" disabled={!changed.length || saving} onClick={() => void savePrices()}>
            {saving && <LoaderCircle className="animate-spin" />}
            {fill(t.superstore.saveAll, { n: changed.length })}
          </Button>
        </div>
        {list.isPending ? (
          <LoadingState />
        ) : list.isError ? (
          <ErrorState onRetry={() => void list.refetch()} />
        ) : list.data.items.length === 0 ? (
          <EmptyState icon={Carrot} title={t.superstore.addProduct} />
        ) : (
          <Card className="py-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-4">{t.superstore.product}</TableHead>
                  <TableHead>{t.superstore.category}</TableHead>
                  <TableHead className="w-40">{t.superstore.price}</TableHead>
                  <TableHead className="w-32">{t.superstore.rewardPoints}</TableHead>
                  <TableHead className="pr-4" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {list.data.items.map((p) => (
                  <TableRow key={p.id}>
                    <TableCell className="pl-4">
                      <div className="flex items-center gap-2">
                        {p.imageUrl ? <img src={p.imageUrl} alt="" className="size-10 rounded object-cover" /> : <span className="size-10 rounded bg-muted" />}
                        <div className="flex flex-col gap-0.5">
                          <span className="font-medium">{p.name}</span>
                          <span className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
                            / {localized(p.unit.name, locale)}
                            {!p.published && <FlagBadge tone="muted">{t.superstore.hidden}</FlagBadge>}
                            {p.keepCold && <Snowflake className="size-3.5 text-sky-600" />}
                            {p.soldByWeight && <FlagBadge tone="warn">{t.superstore.weighed}</FlagBadge>}
                            {p.groupTiers.length > 0 && <FlagBadge tone="good">{t.superstore.groupTiers}</FlagBadge>}
                          </span>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell className="text-muted-foreground">{localized(p.category.name, locale)}</TableCell>
                    <TableCell>
                      <MoneyInput value={prices[p.id]?.price ?? String(p.price)} onValueChange={(v) => setPrices((all) => ({ ...all, [p.id]: { ...all[p.id], price: v } }))} className="h-8" />
                    </TableCell>
                    <TableCell>
                      <Input
                        inputMode="numeric"
                        aria-label={t.superstore.rewardPoints}
                        value={prices[p.id]?.rewardPoints ?? String(p.rewardPoints)}
                        onChange={(e) => setPrices((all) => ({ ...all, [p.id]: { ...all[p.id], rewardPoints: e.target.value.replace(/\D/g, '') } }))}
                        className="h-8"
                      />
                    </TableCell>
                    <TableCell className="pr-4">
                      <div className="flex justify-end gap-1">
                        <Button variant="ghost" size="sm" disabled={toggling === p.id} onClick={() => void setPublished(p, !p.published)}>
                          {toggling === p.id ? <LoaderCircle className="animate-spin" /> : p.published ? <EyeOff /> : <Eye />}
                          {p.published ? t.superstore.hide : t.superstore.unhide}
                        </Button>
                        <Button variant="ghost" size="sm" onClick={() => void open(p.id)}>
                          <Pencil />
                          {t.common.edit}
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>
        )}
        {list.data && <Pager page={list.data.page} totalPages={list.data.totalPages} onPage={(p) => set({ page: p > 1 ? String(p) : undefined })} />}
      </PageBody>
      {editing && <ProductDialog value={editing} onClose={() => setEditing(null)} />}
    </>
  )
}

function ProductDialog({ value, onClose }: { value: Editing; onClose: () => void }) {
  const { t, locale } = useI18n()
  const queryClient = useQueryClient()
  const { categories, units } = useCatalog()
  const [v, setV] = useState(value)
  const [busy, setBusy] = useState(false)
  const [uploading, setUploading] = useState(false)
  const patch = (p: Partial<Editing>) => setV((x) => ({ ...x, ...p }))

  async function addPhoto(file?: File) {
    if (!file) return
    setUploading(true)
    try {
      const res = await upload<{ key: string; url: string }>('/admin/superstore/products/images', file)
      patch({ images: [...v.images, res] })
    } catch {
      toast.error(t.common.saveError)
    } finally {
      setUploading(false)
    }
  }

  async function save() {
    setBusy(true)
    try {
      const body = {
        name: v.name,
        description: v.description || null,
        categoryId: v.categoryId,
        unitId: v.unitId,
        price: Number(v.price),
        compareAtPrice: v.compareAtPrice ? Number(v.compareAtPrice) : null,
        soldByWeight: v.soldByWeight,
        keepCold: v.keepCold,
        rewardPoints: Number(v.rewardPoints || 0),
        groupTiers: v.groupTiers.filter((g) => g.minQuantity && g.price).map((g) => ({ minQuantity: Number(g.minQuantity), price: Number(g.price) })),
        images: v.images.map((i) => i.key),
        published: v.published,
      }
      await send(v.id ? 'PUT' : 'POST', v.id ? `/admin/superstore/products/${v.id}` : '/admin/superstore/products', body)
      await queryClient.invalidateQueries({ queryKey: ['admin', 'superstore', 'products'] })
      toast.success(t.common.saved)
      onClose()
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : t.common.saveError)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{v.id ? t.superstore.editProduct : t.superstore.addProduct}</DialogTitle>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <Field id="ss-name" label={t.superstore.name} required>
              <Input id="ss-name" value={v.name} onChange={(e) => patch({ name: e.target.value })} />
            </Field>
          </div>
          <Field id="ss-cat" label={t.superstore.category} required>
            <select id="ss-cat" className={select} value={v.categoryId} onChange={(e) => patch({ categoryId: e.target.value })}>
              <option value="">—</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {'— '.repeat(c.depth)}
                  {localized(c.name, locale)}
                </option>
              ))}
            </select>
            <Link to="/categories" target="_blank" className="text-xs text-primary hover:underline">
              {t.superstore.manageCategories}
            </Link>
          </Field>
          <Field id="ss-unit" label={t.superstore.unit} required>
            <select id="ss-unit" className={select} value={v.unitId} onChange={(e) => patch({ unitId: e.target.value })}>
              <option value="">—</option>
              {units.map((u) => (
                <option key={u.id} value={u.id}>
                  {localized(u.name, locale)} ({u.code})
                </option>
              ))}
            </select>
          </Field>
          <Field id="ss-price" label={t.superstore.price} required>
            <MoneyInput id="ss-price" value={v.price} onValueChange={(x) => patch({ price: x })} />
          </Field>
          <Field id="ss-compare" label={t.superstore.compareAt}>
            <MoneyInput id="ss-compare" value={v.compareAtPrice} onValueChange={(x) => patch({ compareAtPrice: x })} />
          </Field>
          <Field id="ss-points" label={t.superstore.rewardPoints} hint={t.superstore.rewardPointsHint}>
            <Input id="ss-points" inputMode="numeric" value={v.rewardPoints} onChange={(e) => patch({ rewardPoints: e.target.value.replace(/\D/g, '') })} />
          </Field>
          <label className="flex items-center justify-between gap-3 self-end rounded-lg border p-2 text-sm">
            {t.superstore.onSale}
            <Switch checked={v.published} onCheckedChange={(c) => patch({ published: c })} />
          </label>
          <label className="flex items-center justify-between gap-3 rounded-lg border p-2 text-sm">
            <span>
              <span className="block font-medium">{t.superstore.soldByWeight}</span>
              <span className="text-xs text-muted-foreground">{t.superstore.soldByWeightHint}</span>
            </span>
            <Switch checked={v.soldByWeight} onCheckedChange={(c) => patch({ soldByWeight: c })} />
          </label>
          <label className="flex items-center justify-between gap-3 rounded-lg border p-2 text-sm">
            <span>
              <span className="block font-medium">{t.superstore.keepCold}</span>
              <span className="text-xs text-muted-foreground">{t.superstore.keepColdHint}</span>
            </span>
            <Switch checked={v.keepCold} onCheckedChange={(c) => patch({ keepCold: c })} />
          </label>
          <div className="flex flex-col gap-2 sm:col-span-2">
            <span className="text-sm font-medium">{t.superstore.groupTiers}</span>
            <span className="text-xs text-muted-foreground">{t.superstore.groupTiersHint}</span>
            {v.groupTiers.map((g, i) => (
              <div key={i} className="flex items-end gap-2">
                <label className="flex flex-1 flex-col gap-1 text-xs">
                  {t.superstore.minQuantity}
                  <Input inputMode="numeric" value={g.minQuantity} onChange={(e) => patch({ groupTiers: v.groupTiers.map((x, j) => (j === i ? { ...x, minQuantity: e.target.value.replace(/\D/g, '') } : x)) })} />
                </label>
                <label className="flex flex-1 flex-col gap-1 text-xs">
                  {t.superstore.tierPrice}
                  <MoneyInput value={g.price} onValueChange={(x) => patch({ groupTiers: v.groupTiers.map((y, j) => (j === i ? { ...y, price: x } : y)) })} />
                </label>
                <Button variant="ghost" size="icon" aria-label={t.common.delete} onClick={() => patch({ groupTiers: v.groupTiers.filter((_, j) => j !== i) })}>
                  <X />
                </Button>
              </div>
            ))}
            {v.groupTiers.length < 5 && (
              <Button variant="outline" size="sm" className="self-start" onClick={() => patch({ groupTiers: [...v.groupTiers, { minQuantity: '', price: '' }] })}>
                <Plus />
                {t.superstore.addTier}
              </Button>
            )}
          </div>
          <div className="flex flex-col gap-2 sm:col-span-2">
            <span className="text-sm font-medium">{t.superstore.photos}</span>
            <div className="flex flex-wrap gap-2">
              {v.images.map((img) => (
                <div key={img.key} className="relative">
                  <img src={img.url} alt="" className="size-20 rounded-lg object-cover" />
                  <button type="button" aria-label={t.common.delete} className="absolute -top-2 -right-2 rounded-full bg-background p-0.5 shadow" onClick={() => patch({ images: v.images.filter((x) => x.key !== img.key) })}>
                    <X className="size-4" />
                  </button>
                </div>
              ))}
              <label className="flex size-20 cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border border-dashed text-xs text-muted-foreground hover:bg-muted">
                {uploading ? <LoaderCircle className="size-5 animate-spin" /> : <ImagePlus className="size-5" />}
                {t.superstore.addPhoto}
                <input type="file" accept="image/*" className="hidden" onChange={(e) => void addPhoto(e.target.files?.[0])} />
              </label>
            </div>
          </div>
          <div className="sm:col-span-2">
            <Field id="ss-desc" label={t.superstore.description}>
              <Textarea id="ss-desc" rows={3} value={v.description} onChange={(e) => patch({ description: e.target.value })} />
            </Field>
          </div>
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>
            {t.common.cancel}
          </Button>
          <Button disabled={busy || !v.name.trim() || !v.categoryId || !v.unitId || !Number(v.price)} onClick={() => void save()}>
            {busy && <LoaderCircle className="animate-spin" />}
            {t.common.save}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

interface Basket {
  id: string
  name: string
  nameEn: string | null
  description: string | null
  imageKey: string | null
  imageUrl: string | null
  isActive: boolean
  sortOrder: number
  items: { productId: string; quantity: number; name: string; price: number; available: boolean }[]
  total: number
}

/** Ready-made baskets customers add in one tap, and the weekly baskets customers keep. */
export function SuperstoreBasketsPage() {
  const { t, locale } = useI18n()
  const queryClient = useQueryClient()
  const baskets = useQuery({ queryKey: ['admin', 'superstore', 'baskets'], queryFn: () => api<Basket[]>('/admin/superstore/baskets') })
  const weekly = useQuery({
    queryKey: ['admin', 'superstore', 'weekly'],
    queryFn: () => api<{ items: { id: string; customer: { id: string; name: string; phone: string | null }; weekday: number; slot: string; isActive: boolean; itemCount: number; createdAt: string }[] }>('/admin/superstore/subscriptions'),
  })
  const [editing, setEditing] = useState<Basket | 'new' | null>(null)

  async function remove(id: string) {
    try {
      await send('DELETE', `/admin/superstore/baskets/${id}`)
      await queryClient.invalidateQueries({ queryKey: ['admin', 'superstore', 'baskets'] })
    } catch {
      toast.error(t.common.saveError)
    }
  }

  return (
    <>
      <TopBar title={t.nav.ssBaskets} />
      <PageBody>
        <PageIntro
          title={t.superstore.basketsTitle}
          description={t.superstore.basketsDescription}
          actions={
            <Button onClick={() => setEditing('new')}>
              <Plus />
              {t.superstore.addBasket}
            </Button>
          }
        />
        {baskets.isPending ? (
          <LoadingState />
        ) : baskets.isError ? (
          <ErrorState onRetry={() => void baskets.refetch()} />
        ) : baskets.data.length === 0 ? (
          <EmptyState icon={ShoppingBasket} title={t.superstore.addBasket} />
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {baskets.data.map((b) => (
              <Card key={b.id} className="gap-2 overflow-hidden pt-0">
                {b.imageUrl ? <img src={b.imageUrl} alt="" className="aspect-[2/1] w-full object-cover" /> : <div className="flex aspect-[2/1] items-center justify-center bg-muted"><ShoppingBasket className="size-8 text-muted-foreground" /></div>}
                <CardContent className="flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold">{b.name}</span>
                    {!b.isActive && <FlagBadge tone="muted">{t.superstore.hidden}</FlagBadge>}
                  </div>
                  <p className="text-sm text-muted-foreground">{b.items.map((i) => `${i.name} ×${i.quantity}`).join(', ')}</p>
                  <div className="flex items-center justify-between">
                    <span className="font-medium tabular-nums">{formatMoney(b.total, locale)}</span>
                    <span className="flex gap-1">
                      <Button variant="ghost" size="sm" onClick={() => setEditing(b)}>
                        <Pencil />
                        {t.common.edit}
                      </Button>
                      <Button variant="ghost" size="icon" aria-label={t.common.delete} onClick={() => void remove(b.id)}>
                        <Trash2 />
                      </Button>
                    </span>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        )}

        <PageIntro title={t.superstore.weeklyTitle} description={t.superstore.weeklyDescription} />
        {weekly.data && weekly.data.items.length > 0 ? (
          <Card className="py-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-4">{t.superstore.customer}</TableHead>
                  <TableHead>{t.superstore.weekday}</TableHead>
                  <TableHead>{t.superstore.slot}</TableHead>
                  <TableHead>{t.superstore.items}</TableHead>
                  <TableHead className="pr-4" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {weekly.data.items.map((s) => (
                  <TableRow key={s.id}>
                    <TableCell className="pl-4">{s.customer.name}</TableCell>
                    <TableCell>{t.superstore.weekdays[s.weekday]}</TableCell>
                    <TableCell className="tabular-nums">{s.slot}</TableCell>
                    <TableCell className="tabular-nums">{s.itemCount}</TableCell>
                    <TableCell className="pr-4 text-right text-xs text-muted-foreground">
                      {!s.isActive && `${t.common.inactive} · `}
                      {formatDate(s.createdAt, locale)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>
        ) : (
          weekly.data && <p className="text-sm text-muted-foreground">—</p>
        )}
      </PageBody>
      {editing && <BasketDialog value={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </>
  )
}

function BasketDialog({ value, onClose }: { value: Basket | null; onClose: () => void }) {
  const { t, locale } = useI18n()
  const queryClient = useQueryClient()
  const [v, setV] = useState({
    name: value?.name ?? '',
    nameEn: value?.nameEn ?? '',
    description: value?.description ?? '',
    imageKey: value?.imageKey ?? null,
    imageUrl: value?.imageUrl ?? null,
    isActive: value?.isActive ?? true,
    sortOrder: String(value?.sortOrder ?? 0),
    items: value?.items.map((i) => ({ productId: i.productId, name: i.name, quantity: String(i.quantity) })) ?? [],
  })
  const [search, setSearch] = useState('')
  const [busy, setBusy] = useState(false)
  const found = useQuery({
    queryKey: ['admin', 'superstore', 'products', 'pick', search],
    enabled: search.trim().length > 0,
    queryFn: () => api<ProductList>(`/admin/superstore/products?status=published&pageSize=8&q=${encodeURIComponent(search.trim())}`),
  })

  async function photo(file?: File) {
    if (!file) return
    try {
      const res = await upload<{ key: string; url: string }>('/admin/superstore/baskets/images', file)
      setV((x) => ({ ...x, imageKey: res.key, imageUrl: res.url }))
    } catch {
      toast.error(t.common.saveError)
    }
  }

  async function save() {
    setBusy(true)
    try {
      const body = {
        name: v.name,
        nameEn: v.nameEn || null,
        description: v.description || null,
        imageKey: v.imageKey,
        isActive: v.isActive,
        sortOrder: Number(v.sortOrder || 0),
        items: v.items.map((i) => ({ productId: i.productId, quantity: Math.max(1, Number(i.quantity) || 1) })),
      }
      await send(value ? 'PUT' : 'POST', value ? `/admin/superstore/baskets/${value.id}` : '/admin/superstore/baskets', body)
      await queryClient.invalidateQueries({ queryKey: ['admin', 'superstore', 'baskets'] })
      toast.success(t.common.saved)
      onClose()
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : t.common.saveError)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{value ? t.superstore.editBasket : t.superstore.addBasket}</DialogTitle>
        </DialogHeader>
        <div className="flex flex-col gap-4">
          <Field id="b-name" label={t.superstore.name} required>
            <Input id="b-name" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} />
          </Field>
          <Field id="b-name-en" label={t.superstore.nameEn}>
            <Input id="b-name-en" value={v.nameEn} onChange={(e) => setV({ ...v, nameEn: e.target.value })} />
          </Field>
          <Field id="b-desc" label={t.superstore.description}>
            <Textarea id="b-desc" rows={2} value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} />
          </Field>
          <div className="flex items-center gap-3">
            {v.imageUrl ? <img src={v.imageUrl} alt="" className="h-16 w-32 rounded-lg object-cover" /> : <span className="h-16 w-32 rounded-lg bg-muted" />}
            <label className="cursor-pointer text-sm text-primary hover:underline">
              {t.superstore.addPhoto}
              <input type="file" accept="image/*" className="hidden" onChange={(e) => void photo(e.target.files?.[0])} />
            </label>
          </div>
          <div className="flex flex-col gap-2">
            <span className="text-sm font-medium">{t.superstore.items}</span>
            {v.items.map((i, idx) => (
              <div key={i.productId} className="flex items-center gap-2">
                <span className="flex-1 text-sm">{i.name}</span>
                <Input inputMode="numeric" value={i.quantity} onChange={(e) => setV({ ...v, items: v.items.map((x, j) => (j === idx ? { ...x, quantity: e.target.value.replace(/\D/g, '') } : x)) })} className="h-8 w-20" aria-label={t.superstore.quantity} />
                <Button variant="ghost" size="icon" aria-label={t.common.delete} onClick={() => setV({ ...v, items: v.items.filter((_, j) => j !== idx) })}>
                  <X />
                </Button>
              </div>
            ))}
            <Input placeholder={`${t.superstore.addItem}…`} value={search} onChange={(e) => setSearch(e.target.value)} />
            {found.data && search.trim() && (
              <div className="flex flex-col rounded-lg border">
                {found.data.items
                  .filter((p) => !v.items.some((i) => i.productId === p.id))
                  .map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      className="flex items-center justify-between px-3 py-2 text-left text-sm hover:bg-muted"
                      onClick={() => {
                        setV({ ...v, items: [...v.items, { productId: p.id, name: p.name, quantity: '1' }] })
                        setSearch('')
                      }}
                    >
                      {p.name}
                      <span className="text-muted-foreground tabular-nums">{formatMoney(p.price, locale)}</span>
                    </button>
                  ))}
              </div>
            )}
          </div>
          <div className="flex items-center gap-4">
            <label className="flex items-center gap-2 text-sm">
              <Switch checked={v.isActive} onCheckedChange={(c) => setV({ ...v, isActive: c })} />
              {t.superstore.shown}
            </label>
            <label className="flex items-center gap-2 text-sm">
              {t.superstore.sortOrder}
              <Input inputMode="numeric" value={v.sortOrder} onChange={(e) => setV({ ...v, sortOrder: e.target.value.replace(/\D/g, '') })} className="h-8 w-20" />
            </label>
          </div>
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>
            {t.common.cancel}
          </Button>
          <Button disabled={busy || !v.name.trim() || !v.items.length} onClick={() => void save()}>
            {busy && <LoaderCircle className="animate-spin" />}
            {t.common.save}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
