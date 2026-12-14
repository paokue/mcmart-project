import { SUPERSTORE_TEXT, type GroupTier, type SuperstoreStage, type SuperstoreText } from '@talad/shared';

import { useI18n } from './i18n';
import type { TransferAccount } from './orders';

/**
 * MC Superstore in the app: MC Mart's own fresh-food shop. Its own checkout (online payment only,
 * a minimum order, a delivery day and time slot); orders are bought at the market after the
 * cut-off and delivered the next day.
 */

type L10n = Record<string, string>;

export interface SuperstoreProduct {
  id: string;
  slug: string;
  name: string;
  price: number;
  compareAtPrice: number | null;
  inStock: boolean;
  unit: { code: string; name: L10n };
  imageUrl: string | null;
  categoryId: string;
  soldByWeight: boolean;
  keepCold: boolean;
  rewardPoints: number;
  group: { tiers: GroupTier[]; ordered: number; price: number; next: (GroupTier & { more: number }) | null } | null;
}

export interface SuperstoreCategory {
  id: string;
  slug: string;
  name: L10n;
  iconUrl: string | null;
  productCount: number;
  children: { id: string; slug: string; name: L10n; iconUrl: string | null; productCount: number }[];
}

/** The main category a chosen category id belongs to (itself, or its parent). */
export function mainCategory(categories: SuperstoreCategory[], id: string | null): SuperstoreCategory | null {
  if (!id) return null;
  return categories.find((c) => c.id === id || c.children.some((ch) => ch.id === id)) ?? null;
}

export interface SuperstoreHome {
  shop: { id: string; slug: string; name: string };
  enabled: boolean;
  rules: { minOrder: number; cutoff: string; freeDeliveryOver: number | null; redeliveryFee: number; claimHours: number; phone: string | null; slots: { id: string; label: string }[]; serviceArea: string[] | null };
  next: { day: string; cutoffAt: string } | null;
  /** Main categories (Food, Clothes…), each with its subcategories (Meat, Fruit…). */
  categories: SuperstoreCategory[];
  baskets: { id: string; name: string; nameEn: string | null; description: string | null; imageUrl: string | null; items: { productId: string; name: string; quantity: number; price: number }[]; total: number }[];
  groupDeals: SuperstoreProduct[];
}

export interface SuperstoreQuote {
  enabled: boolean;
  lines: {
    id: string;
    productId: string;
    productSlug: string;
    name: string;
    imageUrl: string | null;
    unit: { code: string; name: L10n };
    unitPrice: number;
    quantity: number;
    lineTotal: number;
    stock: number;
    available: boolean;
    soldByWeight: boolean;
    keepCold: boolean;
    rewardPoints: number;
    note: string | null;
    substitute: boolean;
  }[];
  subtotal: number;
  rewardPoints: number;
  minOrder: number;
  short: number;
  address: { id: string; recipientName: string; phone: string; province: string; district: string; village: string | null; line: string; latitude: number | null; longitude: number | null } | null;
  outsideArea: boolean;
  serviceArea: string[] | null;
  pinLimit: { center: { latitude: number; longitude: number }; radiusKm: number } | null;
  deliveryFee: number | null;
  freeDeliveryOver: number | null;
  freeDeliveryShort: number | null;
  total: number;
  days: SuperstoreDay[];
  selected: { day: string; slotId: string } | null;
  redeliveryFee: number;
  cutoff: string;
  transfer: TransferAccount | null;
  transferAvailable: boolean;
  issues: { itemId: string; code: string }[];
}

export interface SuperstoreDay {
  day: string;
  cutoffAt: string;
  slots: { id: string; label: string; left: number | null; full: boolean }[];
}

export interface SuperstoreOrder {
  number: string;
  status: string;
  stage: SuperstoreStage;
  delivery: {
    day: string;
    slotId: string;
    slot: string;
    cutoffAt: string;
    fee: number;
    latitude: number;
    longitude: number;
    arrivingAt: string | null;
    deliveredAt: string | null;
    hasProof: boolean;
    attempts: number;
    notHomeAt: string | null;
    redelivery: { fee: number; slipSent: boolean; paidAt: string | null; needed: boolean } | null;
  };
  items: { id: string; name: string; quantity: number; unit: { code: string; name: L10n }; soldByWeight: boolean; keepCold: boolean; note: string | null; substitute: boolean; packedQuantity: number | null; substituteName: string | null; refundAmount: number }[];
  rewardPoints: number;
  pointsEarned: number;
  refundTotal: number;
  claims: { id: string; itemIds: string[]; reason: string; status: 'OPEN' | 'APPROVED' | 'REJECTED'; points: number | null; decisionNote: string | null; createdAt: string }[];
  claimUntil: string | null;
  redeliveryFee: number;
  phone: string | null;
  days: SuperstoreDay[];
}

export interface WeeklyBasket {
  id: string;
  weekday: number;
  slotId: string;
  slot: string | null;
  isActive: boolean;
  items: { productId: string; name: string; quantity: number; price: number; available: boolean }[];
  total: number;
}

export const SUPERSTORE_KEY = ['superstore'] as const;

const STRINGS = SUPERSTORE_TEXT;
export type SuperstoreStrings = SuperstoreText;

/** Superstore's words in the app's language. */
export function useSuperstoreI18n() {
  const { locale } = useI18n();
  return { ss: STRINGS[locale], locale };
}

export const superstoreError = (ss: SuperstoreStrings, code: string | undefined) => (code && ss.errors[code]) || ss.error;

/** "3h 20m" / "20m" until `at`. */
export function timeLeft(at: string | Date, now = Date.now()): string {
  const ms = Math.max(0, new Date(at).getTime() - now);
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

/** "Mon 8 Dec" / "ວັນຈັນ 8/12" for a "YYYY-MM-DD" day. */
export function dayLabel(ss: SuperstoreStrings, day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  return `${ss.weekdays[d.getUTCDay()]} ${d.getUTCDate()}/${d.getUTCMonth() + 1}`;
}
