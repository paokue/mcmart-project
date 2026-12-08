import type { BroadcastAudience, BroadcastChannel, BroadcastContent, BroadcastRepeat, BroadcastStatus, BroadcastType } from '@talad/shared'
import type { AdminPermission, Commission, DepositStatus, KycDocumentType, Locale, OrderStatus, PaymentMethod, PointTier, ProductStatus, ShopOrderTab } from '@talad/shared'

export type LocalizedText = Partial<Record<Locale, string>>
export type ShopStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'SUSPENDED'
export type PaymentStatus = 'PENDING' | 'PAID' | 'FAILED' | 'REFUNDED' | 'EXPIRED'
export type DisputeStatus = 'OPEN' | 'IN_REVIEW' | 'RESOLVED_REFUND' | 'RESOLVED_REJECTED'
export type PayoutStatus = 'SCHEDULED' | 'PROCESSING' | 'PAID' | 'FAILED'

export interface Paged<T> {
  items: T[]
  page: number
  pageSize: number
  total: number
  totalPages: number
}

/** Mirrors `AdminRoleView` (API `GET /admin/roles` adds `adminCount`). */
export interface AdminRoleInfo {
  id: string
  /** Built-in roles: SUPER_ADMIN, SUPPORT, FINANCE; null for roles admins made. */
  key: string | null
  name: string
  description: string | null
  permissions: AdminPermission[]
  isSuper: boolean
  adminCount?: number
}

/** Mirrors `AdminProfile`. */
export interface Admin {
  id: string
  email: string
  name: string
  role: AdminRoleInfo
  /** Own permissions replace the role's. */
  customPermissions: boolean
  permissions: AdminPermission[]
  /** What they can actually do (every permission for a Super Admin). */
  can: AdminPermission[]
  isActive: boolean
  /** Authenticator app (TOTP) is on. */
  twoFactor: boolean
  createdAt: string
}

export interface Alerts {
  pendingShops: number
  pendingProducts: number
  openDisputes: number
  lowStock: number
  payoutsDue: { count: number; net: number }
  unsettledOrders: number
  /** Transfers waiting for a check. */
  paymentsToCheck: number
  /** Paid orders cancelled, refund not yet sent. */
  refundsDue: number
  /** Shops' product commission requests waiting for a decision. */
  commissionRequests: number
  codTransfers: number
  /** MC Superstore: freshness claims to decide, redelivery fee slips to check. */
  superstoreClaims: number
  redeliverySlips: number
  /** Paid Superstore orders not opened yet. */
  superstoreNew: number
}

export type PaymentQueue = 'review' | 'rejected' | 'approved'
export type SlipStatus = 'PENDING' | 'APPROVED' | 'REJECTED'

/** A checkout's transfer to MC Mart and its slips (admin Payments). */
export interface PaymentReview {
  number: string
  createdAt: string
  total: number
  customer: { id: string; name: string; phone: string | null }
  shopOrders: { number: string; status: OrderStatus; total: number; shop: string; paymentDueAt: string | null; payment: { method: string; status: string } | null }[]
  slips: { id: string; status: SlipStatus; rejectReason: string | null; createdAt: string; reviewedAt: string | null }[]
  pending: number
  lastSlipAt: string | null
}

export interface PaymentQueuePage extends Paged<PaymentReview> {
  counts: Record<PaymentQueue, number>
}

export type RefundQueue = 'due' | 'done'

export interface RefundRow {
  number: string
  orderNumber: string
  shop: string
  customer: { id: string; name: string; phone: string | null }
  reason: string | null
  cancelledAt: string
  amount: number
  refundedAt: string | null
  reference: string | null
  /** MC Mart's refund slip can be opened (GET /admin/refunds/:number/slip). */
  hasSlip: boolean
  refundAccount: { id: string; bankCode: string; accountName: string; accountNumber: string; hasQr: boolean } | null
}

export interface PaymentAccount {
  bankCode: string | null
  accountName: string | null
  accountNumber: string | null
  hasQr: boolean
}

export interface TopRow {
  id: string
  name: string
  orders: number
  units: number
  revenue: number
  commission: number
}

export interface Dashboard {
  days: 7 | 30 | 90
  kpis: { gmv: number; orders: number; commission: number; activeShops: number; activeCustomers: number; newSignups: number; refundRate: number }
  previous: { gmv: number; orders: number }
  series: { date: string; orders: number; gmv: number }[]
  top: { shops: TopRow[]; categories: TopRow[]; products: TopRow[] }
  alerts: Alerts
}

export interface ShopRow {
  id: string
  slug: string
  name: string
  ownerName: string
  status: ShopStatus
  logoUrl: string | null
  commission: Commission | null
  ratingAvg: number
  createdAt: string
  updatedAt: string
  _count: { products: number; orders: number; kycDocuments: number }
}

export interface ShopDetail {
  id: string
  slug: string
  name: string
  status: ShopStatus
  rejectionReason: string | null
  description: string | null
  ownerName: string
  email: string | null
  phone: string
  address: string | null
  logoUrl: string | null
  coverUrl: string | null
  commission: Commission | null
  /** Platform default (percent), used when `commission` is null. */
  platformCommissionRate: number
  payment: { bankCode: string | null; accountName: string | null; accountNumber: string | null; hasQr: boolean }
  /** Cash on delivery, the shop's own choice, and when it accepted the COD terms. */
  cod: { enabled: boolean; termsAcceptedAt: string | null }
  ratingAvg: number
  ratingCount: number
  verifiedAt: string | null
  createdAt: string
  updatedAt: string
  owner: { id: string; name: string; phone: string | null; email: string | null; createdAt: string; isActive: boolean } | null
  documents: { id: string; type: KycDocumentType; createdAt: string; reviewedAt: string | null; ext?: string }[]
  productCounts: Partial<Record<ProductStatus, number>>
  orderCounts: Partial<Record<OrderStatus, number>>
  completedRevenue: number
  commissionEarned: number
}

export interface ProductRow {
  id: string
  name: string
  sku: string
  slug: string
  status: ProductStatus
  price: number
  stock: number
  hasVideo: boolean
  rejectionReason: string | null
  updatedAt: string
  imageUrl: string | null
  shop: { id: string; name: string; slug: string; status: ShopStatus }
  category: { name: LocalizedText }
}

export interface ProductDetail {
  id: string
  name: string
  slug: string
  sku: string
  description: string | null
  status: ProductStatus
  rejectionReason: string | null
  price: number
  compareAtPrice: number | null
  stock: number
  soldCount: number
  viewCount: number
  imageUrls: string[]
  videoUrl: string | null
  variants: { sku: string; label: string; price: number | null; stock: number }[]
  category: { name: LocalizedText; parent: { name: LocalizedText } | null }
  unit: { code: string; name: LocalizedText }
  shop: { id: string; name: string; slug: string; status: ShopStatus }
  publishedAt: string | null
  createdAt: string
  updatedAt: string
}

export interface CustomerRow {
  id: string
  name: string
  phone: string | null
  email: string | null
  isActive: boolean
  pointsBalance: number
  createdAt: string
  shop: { id: string; name: string; status: ShopStatus } | null
  orderCount: number
  videoCount: number
  totalSpent: number
}

export interface CustomerDetail extends Omit<CustomerRow, 'shop'> {
  locale: string
  phoneVerifiedAt: string | null
  shop: { id: string; name: string; slug: string; status: ShopStatus } | null
  linked: { google: boolean; apple: boolean }
  points: { id: string; type: string; points: number; note: string | null; expiresAt: string | null; createdAt: string }[]
  /** Where refunds are sent, default first. */
  bankAccounts: { id: string; bankCode: string; accountName: string; accountNumber: string; isDefault: boolean; hasQr: boolean }[]
  addressCount: number
  reviewCount: number
  activeSessions: number
  disputeCount: number
}

export interface OrderLine {
  name: string
  sku: string
  variant: string | null
  quantity: number
  unitPrice: number
  lineTotal: number
  imageUrl: string | null
}

export interface OrderRow {
  number: string
  status: OrderStatus
  createdAt: string
  total: number
  itemCount: number
  items: OrderLine[]
  customer: { id: string; name: string }
  shop: { id: string; name: string; slug: string; phone: string }
  /** When the shop first opened the order; null if it hasn't yet. */
  shopSeenAt: string | null
  /** When a Super Admin deleted it (test order); null for live orders. */
  deletedAt: string | null
  payment: { method: PaymentMethod; status: PaymentStatus; hasSlip: boolean } | null
  awaitingConfirmation: boolean
  /** While unpaid: slips being checked, rejected (waiting for new ones), or none yet. */
  paymentCheck: 'reviewing' | 'rejected' | 'approved' | null
}

export interface OrderList extends Paged<OrderRow> {
  counts: Record<ShopOrderTab | 'all', number>
  /** Open orders (not completed, cancelled or in a return) per payment method, for the tab badges. */
  open?: { transfer: number; cod: number }
}

export interface OrderDetail extends Omit<OrderRow, 'customer' | 'payment'> {
  deposit: { amount: number; status: DepositStatus; rejectReason: string | null; dueAt: string | null } | null
  collectOnDelivery: number
  /** Loyalty points the customer still holds from this order. */
  pointsEarned: number
  /** The whole checkout; a transfer is checked per checkout (Payments). */
  orderNumber: string
  subtotal: number
  discountTotal: number
  commissionAmount: number
  note: string | null
  customer: { id: string; name: string; phone: string | null }
  shippingAddress: { recipientName: string; phone: string; province: string; district: string; village: string; line: string } | null
  deliveryProvider: { id: string; name: string } | null
  trackingNumber: string | null
  autoConfirmAt: string | null
  cancelReason: string | null
  payment: { method: PaymentMethod; status: PaymentStatus; hasSlip: boolean; amount: number; paidAt: string | null } | null
  history: { status: OrderStatus; note: string | null; actor: 'SHOP' | 'CUSTOMER' | 'ADMIN' | null; at: string }[]
  dispute: { status: string; reason: string; createdAt: string } | null
}

export interface DisputeRow {
  id: string
  status: DisputeStatus
  raisedBy: 'SHOP' | 'CUSTOMER' | 'ADMIN'
  reason: string
  details: string | null
  /** Photos and clips sent with a return. */
  evidence: { index: number; kind: 'IMAGE' | 'VIDEO' }[]
  refundAmount: number | null
  resolution: string | null
  resolvedAt: string | null
  createdAt: string
  order: { number: string; status: OrderStatus; total: number; shop: { id: string; name: string }; customer: { id: string; name: string; phone: string | null }; paymentMethod: string | null; pointsEarned: number; deposit: { amount: number; status: string } | null }
}

export interface PayoutRow {
  id: string
  shop: { id: string; name: string; paymentBankCode: string | null; paymentAccountName: string | null; paymentAccountNumber: string | null }
  periodStart: string
  periodEnd: string
  gross: number
  commission: number
  refunds: number
  net: number
  status: PayoutStatus
  paidAt: string | null
  reference: string | null
  orderCount: number
  createdAt: string
}

/** API `GET /admin/payouts/:id`. */
export interface PayoutDetail {
  id: string
  shop: {
    id: string
    name: string
    phone: string
    paymentBankCode: string | null
    paymentAccountName: string | null
    paymentAccountNumber: string | null
    hasQr: boolean
  }
  periodStart: string
  periodEnd: string
  gross: number
  commission: number
  refunds: number
  net: number
  status: PayoutStatus
  paidAt: string | null
  reference: string | null
  /** MC Mart's transfer slip was uploaded (GET /admin/payouts/:id/slip). */
  hasSlip: boolean
  createdAt: string
  orders: {
    number: string
    /** Deleted by a Super Admin (a test order) after being paid out. */
    deleted: boolean
    placedAt: string
    completedAt: string
    subtotal: number
    discount: number
    platformDiscount: number
    total: number
    commission: number
    net: number
  }[]
}

export interface PayoutList extends Paged<PayoutRow> {
  totals: Partial<Record<PayoutStatus, { count: number; net: number }>>
  unsettled: { orders: number; net: number }
  /** Completed orders still in the return window, per shop, soonest first. */
  waiting: { shop: { id: string; name: string }; orders: number; net: number; payableFrom: string }[]
}

export interface Category {
  id: string
  parentId: string | null
  slug: string
  name: LocalizedText
  iconUrl: string | null
  imageUrl: string | null
  sortOrder: number
  isActive: boolean
  commission: Commission | null
  productCount: number
  childCount: number
}

export interface Unit {
  id: string
  code: string
  name: LocalizedText
  productCount: number
}

export interface Courier {
  id: string
  code: string
  name: string
  logoUrl: string | null
  mode: 'manual' | 'api'
  isActive: boolean
  orderCount: number
  zones: { id: string; name: string; provinces: string[]; baseFee: number; perKgFee: number }[]
}

export interface Banner {
  id: string
  title: LocalizedText
  imageUrl: string
  linkTarget: string | null
  sortOrder: number
  startsAt: string
  endsAt: string
  isActive: boolean
  live: boolean
}

export type CouponState = 'ACTIVE' | 'SCHEDULED' | 'EXPIRED' | 'USED_UP' | 'INACTIVE'

export interface Coupon {
  id: string
  code: string
  type: 'PERCENTAGE' | 'FIXED_AMOUNT'
  value: number
  minOrderAmount: number | null
  maxDiscount: number | null
  usageLimit: number | null
  perCustomer: number | null
  usedCount: number
  startsAt: string
  endsAt: string
  isActive: boolean
  state: CouponState
  /** Codes made together (single-use batch); null for a single code. */
  batchId: string | null
}

export interface CmsPage {
  slug: string
  content: Partial<Record<Locale, { title: string; body: string }>>
  updatedAt: string
}

export interface Settings {
  productModeration: 'pre' | 'post'
  defaultCommissionRate: number
  paymentMethods: string[]
  points: {
    earnTiers: PointTier[]
    /** The older "1 point per this many kip" rule, still in use until ranges are saved. */
    legacyEarnPer: number | null
    redeemValue: number
    expiryDays: number
  }
  readOnly: { currency: string; timezone: string; locales: string[]; taxRate: number }
}

/** An admin notification (services/api broadcasts): who, channels, schedule and the last send. */
export interface Broadcast {
  id: string
  audience: BroadcastAudience
  target: { name: string; phone: string | null } | null
  type: BroadcastType
  channels: BroadcastChannel[]
  content: BroadcastContent
  link: string | null
  repeat: BroadcastRepeat
  weekdays: number[]
  startAt: string
  endAt: string | null
  status: BroadcastStatus
  nextRunAt: string | null
  lastRunAt: string | null
  runs: number
  lastResult: { recipients: number; inApp: number; pushSent: number; pushFailed: number; smsSent: number; smsFailed: number; error?: string } | null
  createdBy: string | null
  createdAt: string
}

export interface AuditEntry {
  id: string
  action: string
  entityType: string
  entityId: string
  changes: Record<string, unknown> | null
  ipAddress: string | null
  createdAt: string
  admin: { id: string; name: string; email: string } | null
}

export type CommissionRequestStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED'
export type CommissionSource = 'PRODUCT' | 'CATEGORY' | 'SHOP' | 'DEFAULT'

export interface CommissionRequestRow {
  id: string
  requested: Commission
  reason: string | null
  status: CommissionRequestStatus
  reviewNote: string | null
  reviewedAt: string | null
  createdAt: string
  shop: { id: string; name: string }
  product: { id: string; name: string; sku: string; price: number; imageUrl: string | null; category: LocalizedText }
  /** What the product pays without its own rate. */
  standard: { commission: Commission; source: CommissionSource }
  /** Its own rate in force now (null once removed). */
  productCommission: Commission | null
}

export type CommissionRequestPage = Paged<CommissionRequestRow> & { counts: Record<CommissionRequestStatus, number> }

export type AdminVideoKind = 'customer' | 'shop'

/** Mirrors `AdminVideo` (API `admin/videos/:kind`). */
export interface AdminVideo {
  kind: AdminVideoKind
  id: string
  videoUrl: string
  posterUrl: string | null
  /** A customer's caption, or the product's name. */
  title: string
  owner: { id: string; name: string; contact: string | null }
  /** Shop videos: the product's status. */
  productStatus: ProductStatus | null
  views: number
  likes: number
  comments: number
  shares: number
  hidden: boolean
  hiddenReason: string | null
  hiddenAt: string | null
  createdAt: string
}

export interface AdminVideoComment {
  id: string
  body: string
  author: { id: string; name: string }
  byShop: boolean
  isReply: boolean
  deleted: boolean
  createdAt: string
}

export interface AdminVideoLike {
  customer: { id: string; name: string }
  createdAt: string
}

/** Market Chat training (GET /admin/assistant…). */
export interface AssistantOverview {
  answers: number
  words: number
  unanswered: number
  answered: number
}
export interface AssistantAnswer {
  id: string
  questions: string[]
  answerLo: string
  answerEn: string
  productWords: string | null
  isActive: boolean
  hits: number
  lastHitAt: string | null
  updatedAt: string
}
export interface AssistantWord {
  id: string
  word: string
  means: string[]
}
export interface AssistantMiss {
  id: string
  text: string
  lang: 'lo' | 'en'
  outcome: 'not_understood' | 'not_found' | 'related'
  count: number
  resolved: boolean
  firstAt: string
  lastAt: string
}
/** POST /admin/assistant/test: what Market Chat would answer, and how. */
export interface AssistantTestReply {
  reply: string
  products: { id: string; name: string; price: number; imageUrl: string | null }[]
  quality: 'exact' | 'related' | 'none'
  engine: 'ai' | 'basic'
  lang: 'lo' | 'en'
  via?: string
  miss?: AssistantMiss['outcome']
}
