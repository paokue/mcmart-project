import type { AdminPermission } from '@talad/shared'
import {
  Bot,
  Clapperboard,
  BadgePercent,
  BarChart3,
  Carrot,
  ShoppingBasket,
  ShoppingCart,
  SlidersHorizontal,
  Sprout,
  FileText,
  FolderTree,
  Ruler,
  Gavel,
  HandCoins,
  Image,
  Landmark,
  LayoutDashboard,
  Megaphone,
  Package,
  Percent,
  ReceiptText,
  ScrollText,
  Settings,
  ShieldCheck,
  Store,
  Truck,
  Undo2,
  Users,
  Wallet,
  type LucideIcon,
} from 'lucide-react'
import type { Dict } from '@/i18n/en'
import type { Alerts } from '@/lib/types'

export type NavKey = keyof Dict['nav']

export interface NavItem {
  to: string
  label: NavKey
  icon: LucideIcon
  /** The permission it needs (see auth/context `can`); omitted = Super Admin only. */
  area?: AdminPermission
  /** Sidebar badge from /admin/alerts. */
  badge?: (a: Alerts) => number
}

export const NAV_GROUPS: { label: NavKey; items: NavItem[] }[] = [
  {
    label: 'groupOverview',
    items: [
      { to: '/', label: 'dashboard', icon: LayoutDashboard, area: 'dashboard' },
      { to: '/reports', label: 'reports', icon: BarChart3, area: 'reports' },
    ],
  },
  {
    label: 'groupMarketplace',
    items: [
      { to: '/shops', label: 'shops', icon: Store, area: 'shops', badge: (a) => a.pendingShops },
      { to: '/products', label: 'products', icon: Package, area: 'products', badge: (a) => a.pendingProducts },
      { to: '/customers', label: 'customers', icon: Users, area: 'customers' },
      { to: '/videos', label: 'videos', icon: Clapperboard, area: 'videos' },
      // Orders waiting for a payment check (the same count as Payments).
      { to: '/orders', label: 'orders', icon: ReceiptText, area: 'orders', badge: (a) => a.paymentsToCheck },
      { to: '/disputes', label: 'disputes', icon: Gavel, area: 'disputes', badge: (a) => a.openDisputes },
    ],
  },
  {
    // MC Mart's own fresh-food shop: no Seller Center, run from here.
    label: 'groupSuperstore',
    items: [
      { to: '/superstore', label: 'ssToday', icon: ShoppingCart, area: 'superstore', badge: (a) => a.redeliverySlips + a.superstoreNew },
      { to: '/superstore/products', label: 'ssProducts', icon: Carrot, area: 'superstore' },
      { to: '/superstore/baskets', label: 'ssBaskets', icon: ShoppingBasket, area: 'superstore' },
      { to: '/superstore/claims', label: 'ssClaims', icon: Sprout, area: 'superstore', badge: (a) => a.superstoreClaims },
      { to: '/superstore/settings', label: 'ssSettings', icon: SlidersHorizontal, area: 'superstore' },
    ],
  },
  {
    label: 'groupMoney',
    items: [
      { to: '/payments', label: 'payments', icon: Landmark, area: 'payments', badge: (a) => a.paymentsToCheck },
      { to: '/refunds', label: 'refunds', icon: Undo2, area: 'payments', badge: (a) => a.refundsDue },
      { to: '/cod-transfers', label: 'codTransfers', icon: HandCoins, area: 'payments', badge: (a) => a.codTransfers },
      { to: '/payouts', label: 'payouts', icon: Wallet, area: 'payouts', badge: (a) => a.payoutsDue.count },
      { to: '/commissions', label: 'commissions', icon: Percent, area: 'shops.commission', badge: (a) => a.commissionRequests },
      { to: '/coupons', label: 'coupons', icon: BadgePercent, area: 'coupons' },
    ],
  },
  {
    label: 'groupContent',
    items: [
      { to: '/categories', label: 'categories', icon: FolderTree, area: 'catalog' },
      { to: '/units', label: 'units', icon: Ruler, area: 'catalog' },
      { to: '/banners', label: 'banners', icon: Image, area: 'banners' },
      { to: '/pages', label: 'pages', icon: FileText, area: 'pages' },
      { to: '/announcements', label: 'announcements', icon: Megaphone, area: 'announcements' },
      // Training Market Chat: answers, words, and the questions it couldn't answer.
      { to: '/market-chat', label: 'assistant', icon: Bot, area: 'assistant' },
    ],
  },
  {
    label: 'groupSystem',
    items: [
      { to: '/delivery', label: 'delivery', icon: Truck, area: 'delivery' },
      { to: '/settings', label: 'settings', icon: Settings, area: 'settings' },
      { to: '/admins', label: 'admins', icon: ShieldCheck },
      { to: '/audit', label: 'audit', icon: ScrollText, area: 'audit' },
    ],
  },
]

/** Query key for the sidebar badge counts; invalidate after a decision that changes them. */
export const ALERTS_KEY = ['admin', 'alerts'] as const
