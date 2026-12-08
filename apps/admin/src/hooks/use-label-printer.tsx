import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { toast } from 'sonner'
import { LabelSheet, type Labels } from '@/components/superstore-labels'
import { useI18n } from '@/i18n/context'
import { api } from '@/lib/api'
import { ALERTS_KEY } from '@/nav'

/**
 * Prints MC Superstore stickers (one per order) on their own, sized 100 × 150 mm.
 * `print('day=2026-12-07')`, `print('day=…&slotId=…')` or `print('number=TL…')`.
 */
export function useLabelPrinter() {
  const { t } = useI18n()
  const queryClient = useQueryClient()
  const [data, setData] = useState<Labels | null>(null)
  const [busy, setBusy] = useState(false)

  async function print(query: string) {
    setBusy(true)
    try {
      const res = await api<Labels>(`/admin/superstore/labels?${query}`)
      if (!res.labels.length) toast.info(t.superstore.labelNone)
      else setData(res)
      // Printing marks the orders as seen.
      void queryClient.invalidateQueries({ queryKey: ALERTS_KEY })
      void queryClient.invalidateQueries({ queryKey: ['admin', 'superstore', 'deliveries'] })
    } catch {
      toast.error(t.common.loadError)
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    if (!data) return
    document.body.classList.add('printing-labels')
    const done = () => {
      document.body.classList.remove('printing-labels')
      setData(null)
    }
    window.addEventListener('afterprint', done, { once: true })
    // Wait for the logo so it is on the sticker.
    const images = [...document.querySelectorAll<HTMLImageElement>('.label-sheet img')]
    void Promise.all(images.map((i) => i.decode().catch(() => undefined))).then(() => window.print())
    return () => window.removeEventListener('afterprint', done)
  }, [data])

  return { print, busy, sheet: data ? createPortal(<LabelSheet data={data} />, document.body) : null }
}

