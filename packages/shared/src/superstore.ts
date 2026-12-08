import { LAO_PROVINCES, PROVINCE_CODES, type ProvinceCode } from './address.js';
import { distanceKm } from './delivery.js';

/**
 * MC Superstore: MC Mart's own fresh-food shop. Customers order during the day; after the
 * cut-off MC Mart buys everything at the market at once (cheaper in bulk), packs each order and
 * delivers it the next day in the time slot the customer chose. Online payment only, with a
 * minimum order. Run from the admin console.
 */

/** A delivery time slot, e.g. 08:00–10:00 for up to 30 orders. */
export interface SuperstoreSlot {
  id: string;
  /** "HH:MM", Vientiane time. */
  start: string;
  end: string;
  /** Orders the slot takes per day; 0 = no limit. */
  capacity: number;
}

/** Where Superstore delivers and for how much (like a shop's urgent delivery zones). */
export interface SuperstoreArea {
  province: ProvinceCode;
  /** District names; empty = the whole province. */
  districts: string[];
  /** Kip per order (0 = free). */
  fee: number;
}

/** `Setting.superstore`, edited in the admin console. */
export interface SuperstoreSettings {
  /** Customers can order (the store still shows when off, with a notice). */
  enabled: boolean;
  /** The smallest order, in kip (goods only, before delivery). */
  minOrder: number;
  /** "HH:MM" the day before delivery: later orders go to the next open day. */
  cutoff: string;
  /** How many days ahead customers can choose (1 = only the next open day). */
  leadDays: number;
  slots: SuperstoreSlot[];
  areas: SuperstoreArea[];
  /** Kip for an address no area covers; null = Superstore delivers only inside `areas`. */
  otherFee: number | null;
  /** Where MC Mart delivers from: the delivery pin must be within `radiusKm` of it. */
  center: { latitude: number; longitude: number };
  /** Furthest a delivery pin may be from `center`; null = no distance check. */
  radiusKm: number | null;
  /** Delivery is free from this order amount; null = never free. */
  freeDeliveryOver: number | null;
  /** Paid when nobody was there to receive it and it's delivered again. */
  redeliveryFee: number;
  /** How long a rejected payment can be sent again before the order cancels. */
  paymentMinutes: number;
  /** "YYYY-MM-DD" days with no delivery (market closed, holidays). */
  closedDates: string[];
  /** Hours after delivery a bad item can still be reported (freshness guarantee). */
  claimHours: number;
  /** "HH:MM": the daily "order for tomorrow" reminder. Empty = none. */
  reminderTime: string;
  /** Called by customers about deliveries (the driver's or the store's phone, +856…). */
  phone: string | null;
}

export const SUPERSTORE_DEFAULTS: SuperstoreSettings = {
  enabled: true,
  minOrder: 200_000,
  cutoff: '23:00',
  // A week ahead: Monday to Sunday.
  leadDays: 7,
  slots: [
    { id: 's09', start: '09:00', end: '11:00', capacity: 30 },
    { id: 's11', start: '11:00', end: '13:00', capacity: 30 },
    { id: 's13', start: '13:00', end: '15:00', capacity: 30 },
    { id: 's15', start: '15:00', end: '17:00', capacity: 30 },
    { id: 's17', start: '17:00', end: '20:00', capacity: 30 },
  ],
  // Vientiane Capital only.
  areas: [{ province: 'VT', districts: [], fee: 15_000 }],
  otherFee: null,
  // Central Vientiane; 60 km reaches every district of the capital (Sangthong, Pak Ngum).
  center: { latitude: 17.9667, longitude: 102.6 },
  radiusKm: 60,
  freeDeliveryOver: 500_000,
  redeliveryFee: 20_000,
  paymentMinutes: 30,
  closedDates: [],
  claimHours: 24,
  reminderTime: '16:00',
  phone: null,
};

/**
 * Superstore has no stock: MC Mart buys at the market whatever customers order.
 * Products carry this number so the shared cart and quote checks never run out.
 */
export const SUPERSTORE_STOCK = 1_000_000;

export const SUPERSTORE_RULES = {
  maxSlots: 12,
  maxAreas: 20,
  maxDistricts: 30,
  maxLeadDays: 14,
  maxClosedDates: 60,
  maxFee: 1_000_000,
  maxOrderAmount: 100_000_000,
  noteMax: 200,
  /** Group price levels per product. */
  maxGroupTiers: 5,
  basketMaxItems: 40,
  subscriptionMaxItems: 60,
  claimMaxPhotos: 4,
  claimReasonMax: 500,
} as const;

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const num = (v: unknown, min: number, max: number, fallback: number) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : fallback;

/** Stored settings over the defaults, with anything malformed dropped. */
export function parseSuperstoreSettings(value: unknown): SuperstoreSettings {
  const v = (value && typeof value === 'object' ? value : {}) as Partial<Record<keyof SuperstoreSettings, unknown>>;
  const d = SUPERSTORE_DEFAULTS;
  const slots = Array.isArray(v.slots)
    ? v.slots
        .filter((s): s is SuperstoreSlot => !!s && typeof s.id === 'string' && TIME.test(s.start) && TIME.test(s.end) && s.start < s.end)
        .slice(0, SUPERSTORE_RULES.maxSlots)
        .map((s) => ({ id: s.id.slice(0, 40), start: s.start, end: s.end, capacity: num(s.capacity, 0, 10_000, 0) }))
        .sort((a, b) => a.start.localeCompare(b.start))
    : d.slots;
  const areas = Array.isArray(v.areas)
    ? v.areas
        .filter((a): a is SuperstoreArea => !!a && (PROVINCE_CODES as string[]).includes(a.province))
        .slice(0, SUPERSTORE_RULES.maxAreas)
        .map((a) => ({
          province: a.province,
          districts: (Array.isArray(a.districts) ? a.districts : []).filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim().slice(0, 60)).slice(0, SUPERSTORE_RULES.maxDistricts),
          fee: num(a.fee, 0, SUPERSTORE_RULES.maxFee, 0),
        }))
    : d.areas;
  return {
    enabled: typeof v.enabled === 'boolean' ? v.enabled : d.enabled,
    minOrder: num(v.minOrder, 0, SUPERSTORE_RULES.maxOrderAmount, d.minOrder),
    cutoff: typeof v.cutoff === 'string' && TIME.test(v.cutoff) ? v.cutoff : d.cutoff,
    leadDays: num(v.leadDays, 1, SUPERSTORE_RULES.maxLeadDays, d.leadDays),
    slots: slots.length ? slots : d.slots,
    areas,
    otherFee: v.otherFee === null ? null : typeof v.otherFee === 'number' ? num(v.otherFee, 0, SUPERSTORE_RULES.maxFee, 0) : d.otherFee,
    center: parseCenter(v.center) ?? d.center,
    radiusKm: v.radiusKm === null ? null : typeof v.radiusKm === 'number' ? num(v.radiusKm, 1, 1000, d.radiusKm ?? 60) : d.radiusKm,
    freeDeliveryOver: v.freeDeliveryOver === null ? null : typeof v.freeDeliveryOver === 'number' ? num(v.freeDeliveryOver, 0, SUPERSTORE_RULES.maxOrderAmount, 0) : d.freeDeliveryOver,
    redeliveryFee: num(v.redeliveryFee, 0, SUPERSTORE_RULES.maxFee, d.redeliveryFee),
    paymentMinutes: num(v.paymentMinutes, 5, 24 * 60, d.paymentMinutes),
    closedDates: Array.isArray(v.closedDates) ? [...new Set(v.closedDates.filter((x): x is string => typeof x === 'string' && DAY.test(x)))].sort().slice(-SUPERSTORE_RULES.maxClosedDates) : d.closedDates,
    claimHours: num(v.claimHours, 1, 24 * 7, d.claimHours),
    reminderTime: v.reminderTime === '' ? '' : typeof v.reminderTime === 'string' && TIME.test(v.reminderTime) ? v.reminderTime : d.reminderTime,
    phone: typeof v.phone === 'string' && v.phone.trim() ? v.phone.trim().slice(0, 20) : null,
  };
}

function parseCenter(v: unknown): SuperstoreSettings['center'] | null {
  if (!v || typeof v !== 'object') return null;
  const { latitude, longitude } = v as Record<string, unknown>;
  if (typeof latitude !== 'number' || typeof longitude !== 'number' || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
  return { latitude: Math.round(latitude * 1e6) / 1e6, longitude: Math.round(longitude * 1e6) / 1e6 };
}

// ─── Where Superstore delivers ──────────────────────────────────────────────

/** Whether a delivery pin is close enough to deliver to. */
export function pinInServiceArea(settings: Pick<SuperstoreSettings, 'center' | 'radiusKm'>, pin: { latitude: number; longitude: number }): boolean {
  return settings.radiusKm === null || distanceKm(settings.center, pin) <= settings.radiusKm;
}

/** The provinces Superstore is limited to, or null when it delivers everywhere (an other-areas fee is set). */
export function superstoreServiceArea(settings: Pick<SuperstoreSettings, 'areas' | 'otherFee'>): ProvinceCode[] | null {
  return settings.otherFee === null ? [...new Set(settings.areas.map((a) => a.province))] : null;
}

/** "Vientiane Capital" / "ນະຄອນຫຼວງວຽງຈັນ, ..." for the provinces. */
export function provinceNames(codes: readonly string[], locale: string): string {
  return codes.map((c) => LAO_PROVINCES[c as ProvinceCode]?.[locale === 'lo' ? 'lo' : 'en'] ?? c).join(', ');
}

// ─── Days and the cut-off (Vientiane is UTC+7 all year) ─────────────────────

const LAO_OFFSET_MS = 7 * 3_600_000;

/** "YYYY-MM-DD" in Vientiane for an instant. */
export function laoDay(at: Date = new Date()): string {
  return new Date(at.getTime() + LAO_OFFSET_MS).toISOString().slice(0, 10);
}

/** `day` moved by `n` days. */
export function addLaoDays(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}

/** The instant of "HH:MM" on `day`, Vientiane time. */
export function laoTime(day: string, hhmm: string): Date {
  return new Date(`${day}T${hhmm}:00+07:00`);
}

/** 0 = Sunday … 6 = Saturday. */
export function laoWeekday(day: string): number {
  return new Date(`${day}T00:00:00Z`).getUTCDay();
}

/** When orders for delivery on `day` close: the cut-off time the day before. */
export function superstoreCutoff(settings: Pick<SuperstoreSettings, 'cutoff'>, day: string): Date {
  return laoTime(addLaoDays(day, -1), settings.cutoff);
}

/**
 * Days a customer can choose now: from the first day whose cut-off hasn't passed, skipping
 * closed days, `leadDays` of them.
 */
export function superstoreDays(settings: Pick<SuperstoreSettings, 'cutoff' | 'leadDays' | 'closedDates'>, now: Date = new Date()): string[] {
  const closed = new Set(settings.closedDates);
  const days: string[] = [];
  for (let day = addLaoDays(laoDay(now), 1), guard = 0; days.length < settings.leadDays && guard < 60; day = addLaoDays(day, 1), guard++) {
    if (closed.has(day) || superstoreCutoff(settings, day) <= now) continue;
    days.push(day);
  }
  return days;
}

/** The next delivery day open to orders and when it closes (for the countdown). */
export function nextSuperstoreDay(settings: Pick<SuperstoreSettings, 'cutoff' | 'closedDates'>, now: Date = new Date()): { day: string; cutoffAt: Date } | null {
  const [day] = superstoreDays({ ...settings, leadDays: 1 }, now);
  return day ? { day, cutoffAt: superstoreCutoff(settings, day) } : null;
}

export const slotLabel = (s: Pick<SuperstoreSlot, 'start' | 'end'>) => `${s.start}–${s.end}`;

// ─── Delivery fee ───────────────────────────────────────────────────────────

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');

/** The area covering the address (a named district wins over a whole province), or null. */
export function superstoreArea(settings: Pick<SuperstoreSettings, 'areas'>, address: { province: string; district: string }): SuperstoreArea | null {
  const inProvince = settings.areas.filter((a) => a.province === address.province);
  const district = norm(address.district);
  return inProvince.find((a) => a.districts.some((d) => norm(d) === district)) ?? inProvince.find((a) => a.districts.length === 0) ?? null;
}

/**
 * Delivery fee for an order of `subtotal` to the address: its area's fee, else `otherFee`; null
 * when Superstore doesn't deliver there.
 */
export function superstoreDeliveryFee(
  settings: Pick<SuperstoreSettings, 'areas' | 'freeDeliveryOver'> & { otherFee?: number | null },
  address: { province: string; district: string },
  subtotal: number,
): number | null {
  const fee = superstoreArea(settings, address)?.fee ?? settings.otherFee ?? null;
  if (fee === null) return null;
  if (settings.freeDeliveryOver !== null && subtotal >= settings.freeDeliveryOver) return 0;
  return fee;
}

// ─── Group prices: the more everyone orders, the cheaper ───────────────────

/** Everyone ordering for the same day reaches `minQuantity` together: then each unit costs `price`. */
export interface GroupTier {
  minQuantity: number;
  price: number;
}

/** Stored tiers, valid ones only, cheapest last (ascending quantity). */
export function parseGroupTiers(value: unknown): GroupTier[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((t): t is GroupTier => !!t && Number.isInteger(t.minQuantity) && t.minQuantity > 1 && typeof t.price === 'number' && t.price > 0)
    .sort((a, b) => a.minQuantity - b.minQuantity)
    .slice(0, SUPERSTORE_RULES.maxGroupTiers);
}

/** The unit price everyone pays once `total` units are ordered for the day. */
export function groupPrice(tiers: GroupTier[], basePrice: number, total: number): number {
  let price = basePrice;
  for (const t of tiers) if (total >= t.minQuantity && t.price < price) price = t.price;
  return price;
}

/** The next cheaper level still to reach, and how many more units it needs. */
export function nextGroupTier(tiers: GroupTier[], basePrice: number, total: number): (GroupTier & { more: number }) | null {
  const current = groupPrice(tiers, basePrice, total);
  const next = tiers.find((t) => t.minQuantity > total && t.price < current);
  return next ? { ...next, more: next.minQuantity - total } : null;
}

// ─── Items lists (baskets, weekly baskets) ──────────────────────────────────

export interface SuperstoreItem {
  productId: string;
  quantity: number;
}

export function parseSuperstoreItems(value: unknown, max: number = SUPERSTORE_RULES.basketMaxItems): SuperstoreItem[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  return value
    .filter((i): i is SuperstoreItem => !!i && typeof i.productId === 'string' && Number.isInteger(i.quantity) && i.quantity > 0)
    .filter((i) => !seen.has(i.productId) && !!seen.add(i.productId))
    .slice(0, max)
    .map((i) => ({ productId: i.productId, quantity: Math.min(i.quantity, 999) }));
}

// ─── Where an order is, in the customer's words ─────────────────────────────

export const SUPERSTORE_STAGES = ['paying', 'paid', 'buying', 'packed', 'onTheWay', 'notHome', 'delivered', 'completed', 'cancelled'] as const;
export type SuperstoreStage = (typeof SUPERSTORE_STAGES)[number];

/**
 * paid → buying (after the cut-off MC Mart is at the market) → packed → on the way →
 * delivered; or not home (pick a new slot, pay the redelivery fee).
 */
export function superstoreStage(o: {
  status: string;
  cutoffPassed: boolean;
  notHome: boolean;
}): SuperstoreStage {
  switch (o.status) {
    case 'PENDING':
      return 'paying';
    case 'CONFIRMED':
      return o.cutoffPassed ? 'buying' : 'paid';
    case 'PACKED':
      return o.notHome ? 'notHome' : 'packed';
    case 'SHIPPED':
      return 'onTheWay';
    case 'DELIVERED':
      return 'delivered';
    case 'COMPLETED':
      return 'completed';
    default:
      return 'cancelled';
  }
}
