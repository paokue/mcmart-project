/** Product listing status (scope §2.5). */
export const PRODUCT_STATUSES = [
  'DRAFT',
  'PENDING',
  'PUBLISHED',
  'REJECTED',
] as const;
export type ProductStatus = (typeof PRODUCT_STATUSES)[number];

/** Shop onboarding status (scope §2.3). */
export const SHOP_STATUSES = [
  'PENDING',
  'APPROVED',
  'REJECTED',
  'SUSPENDED',
] as const;
export type ShopStatus = (typeof SHOP_STATUSES)[number];

/** Upload limits enforced by both clients and the API. */
export const MEDIA_LIMITS = {
  maxImagesPerProduct: 10,
  maxImageBytes: 5 * 1024 * 1024,
  /** A minute of 1080p phone video is typically 60–150 MB. */
  maxVideoBytes: 200 * 1024 * 1024,
  /** 3 minutes. Longer videos are cut to this, not refused (browsers cut them; the API cuts the app's). */
  maxVideoSeconds: 180,
  /**
   * Clients re-encode bigger videos (and cut longer ones to `maxVideoSeconds`) to about this
   * size before uploading, well under Cloudflare's 100 MB request limit and quick on phones.
   */
  videoTargetBytes: 50 * 1024 * 1024,
  imageMimeTypes: ['image/jpeg', 'image/png', 'image/webp'],
  videoMimeTypes: ['video/mp4', 'video/quicktime', 'video/webm', 'video/x-m4v'],
} as const;

/** Customers' own feed videos (no product). */
export const FEED_POST_RULES = {
  captionMax: 300,
  /** Posts per customer per 24 hours. */
  perDay: 10,
} as const;

/** Seller-side product rules, checked by both the Seller Center and the API (§3.3). */
export const PRODUCT_RULES = {
  nameMax: 200,
  descriptionMax: 5000,
  skuPattern: /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/,
  maxVariants: 50,
  /** Options a product's variants differ by (e.g. colour and size). */
  maxOptions: 2,
  maxOptionValues: 30,
  maxPrice: 1_000_000_000,
  maxStock: 1_000_000,
} as const;

/** Shop coupon rules (§3.4). Codes are stored upper-case. */
export const COUPON_RULES = {
  codePattern: /^[A-Z0-9]{3,20}$/,
  maxPercent: 90,
  /** Codes generated at once (one per customer, e.g. printed vouchers). */
  batchMax: 500,
  /** Optional letters in front of generated codes, e.g. "SALE" → SALE7K2P9Q. */
  prefixPattern: /^[A-Z0-9]{0,8}$/,
  /** Random characters after the prefix. */
  randomLength: 8,
} as const;

/** What a seller asks for when saving: keep as draft, or put it on sale (moderation may hold it as PENDING). */
export const PRODUCT_SAVE_INTENTS = ['draft', 'publish'] as const;
export type ProductSaveIntent = (typeof PRODUCT_SAVE_INTENTS)[number];

/**
 * Shop registration documents (§3.1, §2.3), in the order the form shows them. `ID_SELFIE`: a
 * clear photo of the owner holding that ID card or passport. (Older applications may still have
 * a `TAX_CERTIFICATE`; it is no longer asked for.)
 */
export const KYC_DOCUMENT_TYPES = ['NATIONAL_ID', 'ID_SELFIE', 'BUSINESS_LICENSE', 'OTHER'] as const;
export type KycDocumentType = (typeof KYC_DOCUMENT_TYPES)[number];
/** Every application needs these. */
export const REQUIRED_KYC_DOCUMENTS: readonly KycDocumentType[] = ['NATIONAL_ID', 'ID_SELFIE'];

export const SHOP_RULES = {
  nameMin: 2,
  nameMax: 80,
  /** Storefront address: mcmart.app/s/<slug>. */
  slugPattern: /^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/,
  descriptionMax: 1000,
  addressMax: 300,
  kycMaxBytes: 5 * 1024 * 1024,
  kycMimeTypes: ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'],
  maxKycDocuments: 6,
} as const;

/** "Bolaven Coffee & Co." → "bolaven-coffee-co"; Lao-only names give "" (ask the seller). */
export function slugify(text: string, max = 40): string {
  return text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, max)
    .replace(/-+$/, '');
}

/** Flash sales (§3.4): a percentage off chosen products for a short window. */
export const FLASH_SALE_RULES = {
  minPercent: 5,
  maxPercent: 90,
  maxItems: 50,
  maxDays: 14,
  nameMax: 60,
} as const;

/** Shop profile (§3.2). */
export const SHOP_PROFILE_RULES = {
  imageMaxBytes: 5 * 1024 * 1024,
  /** Order deadline policy (§3.6), in hours. */
  paymentWindowHrs: { min: 1, max: 72 },
  autoConfirmHrs: { min: 24, max: 336 },
} as const;

export const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
export type Weekday = (typeof WEEKDAYS)[number];
/** Opening hours per day ("08:00"–"18:00"); a missing day is closed. */
export type BusinessHours = Partial<Record<Weekday, { open: string; close: string }>>;

export const SOCIAL_LINKS = ['facebook', 'tiktok', 'whatsapp', 'line', 'instagram', 'website'] as const;
export type SocialLink = (typeof SOCIAL_LINKS)[number];

/** Product brands (filters: category → brand). */
export const BRAND_RULES = { nameMax: 60 } as const;

/** What makes two brand names the same brand: "  SAMSUNG " and "Samsung" → "samsung". */
export function brandKey(name: string): string {
  return name.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
}

/** A brand name as stored: trimmed, single spaces, at most BRAND_RULES.nameMax. */
export function cleanBrandName(name: string): string {
  return name.normalize('NFKC').trim().replace(/\s+/g, ' ').slice(0, BRAND_RULES.nameMax).trim();
}
