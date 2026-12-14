import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import {
  CUSTOMER_LIMITS,
  formatMoney,
  geoPoint,
  groupPrice,
  MAX_PAYMENT_SLIPS,
  nextGroupTier,
  nextSuperstoreDay,
  parseGroupTiers,
  parseSuperstoreItems,
  slotLabel,
  superstoreCutoff,
  superstoreDays,
  superstoreDeliveryFee,
  superstoreServiceArea,
  pinInServiceArea,
  superstoreStage,
  SUPERSTORE_RULES,
  type SuperstoreItem,
  type SuperstoreSettings,
} from '@talad/shared';
import { randomInt, randomUUID } from 'node:crypto';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { CartService } from '../cart/cart.service.js';
import { detectImage } from '../media/image-type.js';
import { MediaService } from '../media/media.service.js';
import { filePrefix } from '../media/storage-keys.js';
import { StorageService } from '../media/storage.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { slipPrefix, tellAdminsToCheck } from '../orders/payment-slips.service.js';
import { PlatformAccountService } from '../orders/platform-account.service.js';
import { dayOf, dbDate, SuperstoreCore } from './superstore-core.service.js';
import { categoryTree, inCategory } from './superstore-categories.js';

/** Photos a customer sends with a freshness claim (served to admins only). */
export const claimPrefix = (customerId: string) => filePrefix(`c-${customerId}/superstore/`, 'claim');

const yymmdd = (d: Date) => d.toISOString().slice(2, 10).replaceAll('-', '');
const orderNumber = (d: Date) => `TL${yymmdd(d)}${String(randomInt(0, 10_000_000)).padStart(7, '0')}`;

export interface SuperstoreSelection {
  addressId?: string;
  day?: string;
  slotId?: string;
}

export interface SuperstorePlaceInput extends SuperstoreSelection {
  addressId: string;
  day: string;
  slotId: string;
  /** "Use my current location": where to bring it, instead of the address's pin. */
  latitude?: number;
  longitude?: number;
  expectedTotal: number;
  slipKeys: string[];
  note?: string;
  /** The customer ticked the delivery rules (fresh tomorrow, be home, weighed items, online only). */
  acceptTerms: boolean;
}

const productSelect = {
  id: true,
  slug: true,
  name: true,
  price: true,
  compareAtPrice: true,
  stock: true,
  soldByWeight: true,
  keepCold: true,
  rewardPoints: true,
  groupTiers: true,
  categoryId: true,
  unit: { select: { code: true, name: true } },
  images: { orderBy: { sortOrder: 'asc' }, take: 1, select: { key: true } },
} satisfies Prisma.ProductSelect;

/** MC Superstore for customers: the store, its own checkout and what happens after (§ Superstore). */
@Injectable()
export class SuperstoreService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly core: SuperstoreCore,
    private readonly cart: CartService,
    private readonly media: MediaService,
    private readonly storage: StorageService,
    private readonly notifications: NotificationsService,
    private readonly account: PlatformAccountService,
  ) {}

  // ─── The store ──────────────────────────────────────────────────────────

  /** The store page: rules, the countdown, categories, ready-made baskets and group deals. */
  async store(now = new Date()) {
    const [settings, shop] = await Promise.all([this.core.settings(), this.core.shop()]);
    const next = nextSuperstoreDay(settings, now);
    const [categories, baskets, deals] = await Promise.all([this.categories(shop.id), this.baskets(), this.products({ deals: true, pageSize: 10 }, now)]);
    return {
      shop,
      enabled: settings.enabled,
      rules: this.publicRules(settings),
      /** The next delivery day open to orders and when it closes (the countdown). */
      next,
      categories,
      baskets,
      /** Products whose price drops as everyone orders more. */
      groupDeals: deals.items,
    };
  }

  private publicRules(s: SuperstoreSettings) {
    return {
      minOrder: s.minOrder,
      cutoff: s.cutoff,
      freeDeliveryOver: s.freeDeliveryOver,
      redeliveryFee: s.redeliveryFee,
      claimHours: s.claimHours,
      phone: s.phone,
      slots: s.slots.map((x) => ({ id: x.id, label: slotLabel(x) })),
      areas: s.areas.map((a) => ({ province: a.province, districts: a.districts, fee: a.fee })),
      /** Provinces Superstore is limited to; null = everywhere. */
      serviceArea: superstoreServiceArea(s),
    };
  }

  /** Main categories with products, each with its subcategories (Food → Meat, Fruit…). */
  private async categories(shopId: string) {
    const counts = await this.prisma.product.groupBy({ by: ['categoryId'], where: { shopId, status: 'PUBLISHED' }, _count: { _all: true } });
    if (!counts.length) return [];
    const select = { id: true, parentId: true, slug: true, name: true, iconUrl: true, imageUrl: true, sortOrder: true } as const;
    const used = await this.prisma.category.findMany({ where: { id: { in: counts.map((c) => c.categoryId) } }, select });
    const parentIds = [...new Set(used.map((c) => c.parentId).filter((id): id is string => !!id && !used.some((u) => u.id === id)))];
    const parents = parentIds.length ? await this.prisma.category.findMany({ where: { id: { in: parentIds } }, select }) : [];
    return categoryTree([...parents, ...used], new Map(counts.map((c) => [c.categoryId, c._count._all])));
  }

  /** Superstore's products, with weighed / cold flags and how close each group price is. */
  async products(q: { categoryId?: string; q?: string; page?: number; pageSize?: number; deals?: boolean }, now = new Date()) {
    const shop = await this.core.shop();
    const page = Math.max(1, q.page ?? 1);
    const pageSize = Math.min(60, Math.max(1, q.pageSize ?? 30));
    const term = q.q?.trim();
    const where: Prisma.ProductWhereInput = {
      shopId: shop.id,
      status: 'PUBLISHED',
      ...(q.categoryId && inCategory(q.categoryId)),
      ...(term && { name: { contains: term, mode: 'insensitive' } }),
      ...(q.deals && { NOT: [{ groupTiers: { equals: Prisma.AnyNull } }] }),
    };
    const [rows, total] = await Promise.all([
      this.prisma.product.findMany({ where, select: productSelect, orderBy: [{ isPinned: 'desc' }, { soldCount: 'desc' }, { name: 'asc' }], skip: (page - 1) * pageSize, take: pageSize }),
      this.prisma.product.count({ where }),
    ]);
    const settings = await this.core.settings();
    const next = nextSuperstoreDay(settings, now);
    const totals = next ? await this.dayTotals(next.day, rows.filter((r) => parseGroupTiers(r.groupTiers).length).map((r) => r.id), false) : new Map<string, number>();
    const items = rows.map((r) => this.productView(r, totals.get(r.id) ?? 0)).filter((p) => !q.deals || p.group);
    return { items, page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) };
  }

  private productView(r: Prisma.ProductGetPayload<{ select: typeof productSelect }>, ordered: number) {
    const price = r.price.toNumber();
    const tiers = parseGroupTiers(r.groupTiers);
    return {
      id: r.id,
      slug: r.slug,
      name: r.name,
      price,
      compareAtPrice: r.compareAtPrice?.toNumber() ?? null,
      inStock: r.stock > 0,
      unit: { code: r.unit.code, name: r.unit.name as Record<string, string> },
      imageUrl: r.images[0] ? this.media.publicUrl(r.images[0].key) : null,
      categoryId: r.categoryId,
      soldByWeight: r.soldByWeight,
      keepCold: r.keepCold,
      /** Points per unit, given when the customer confirms receipt. */
      rewardPoints: r.rewardPoints,
      /** Everyone's orders for the next delivery day so far, the price reached and the next level. */
      group: tiers.length ? { tiers, ordered, price: groupPrice(tiers, price, ordered), next: nextGroupTier(tiers, price, ordered) } : null,
    };
  }

  /** Units of each product ordered for `day` (paid orders only when `paidOnly`). */
  async dayTotals(day: string, productIds?: string[], paidOnly = true, db: PrismaService | Prisma.TransactionClient = this.prisma): Promise<Map<string, number>> {
    if (productIds && !productIds.length) return new Map();
    const rows = await db.$queryRaw<{ productId: string; qty: number }[]>`
      SELECT oi."productId", SUM(oi.quantity)::int AS qty
      FROM "OrderItem" oi
      JOIN "ShopOrder" so ON so.id = oi."shopOrderId"
      JOIN "SuperstoreDelivery" d ON d."shopOrderId" = so.id
      WHERE d.date = ${dbDate(day)}::date AND so.status <> 'CANCELLED' AND so."deletedAt" IS NULL
        ${paidOnly ? Prisma.sql`AND so.status <> 'PENDING'` : Prisma.empty}
        ${productIds ? Prisma.sql`AND oi."productId" IN (${Prisma.join(productIds)})` : Prisma.empty}
      GROUP BY 1`;
    return new Map(rows.map((r) => [r.productId, r.qty]));
  }

  private async baskets() {
    const rows = await this.prisma.superstoreBasket.findMany({ where: { isActive: true }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'desc' }] });
    if (!rows.length) return [];
    const ids = [...new Set(rows.flatMap((b) => parseSuperstoreItems(b.items).map((i) => i.productId)))];
    const products = new Map((await this.prisma.product.findMany({ where: { id: { in: ids }, status: 'PUBLISHED' }, select: { id: true, name: true, price: true, stock: true } })).map((p) => [p.id, p]));
    return rows.flatMap((b) => {
      const items = parseSuperstoreItems(b.items).flatMap((i) => {
        const p = products.get(i.productId);
        return p ? [{ productId: p.id, name: p.name, quantity: i.quantity, price: p.price.toNumber(), inStock: p.stock >= i.quantity }] : [];
      });
      if (!items.length) return [];
      return [
        {
          id: b.id,
          name: b.name,
          nameEn: b.nameEn,
          description: b.description,
          imageUrl: b.imageKey ? this.media.publicUrl(b.imageKey) : null,
          items,
          total: items.reduce((n, i) => n + i.price * i.quantity, 0),
        },
      ];
    });
  }

  // ─── Cart and checkout ──────────────────────────────────────────────────

  /** The Superstore lines of the customer's cart, with their notes and sold-out choices. */
  async cartLines(customerId: string) {
    const shop = await this.core.shop();
    const lines = (await this.cart.lines(customerId)).filter((l) => l.shop.id === shop.id);
    if (!lines.length) return [];
    const [extra, notes] = await Promise.all([
      this.prisma.product.findMany({ where: { id: { in: lines.map((l) => l.productId) } }, select: { id: true, soldByWeight: true, keepCold: true, rewardPoints: true, unit: { select: { code: true, name: true } } } }),
      this.prisma.cartItem.findMany({ where: { id: { in: lines.map((l) => l.id) } }, select: { id: true, note: true, substitute: true } }),
    ]);
    const byProduct = new Map(extra.map((p) => [p.id, p]));
    const byLine = new Map(notes.map((n) => [n.id, n]));
    return lines.map((l) => ({ line: l, product: byProduct.get(l.productId)!, note: byLine.get(l.id)?.note ?? null, substitute: byLine.get(l.id)?.substitute ?? true }));
  }

  async updateLine(customerId: string, itemId: string, dto: { note?: string | null; substitute?: boolean }) {
    const note = dto.note === undefined ? undefined : dto.note?.trim().slice(0, SUPERSTORE_RULES.noteMax) || null;
    const { count } = await this.prisma.cartItem.updateMany({ where: { id: itemId, customerId }, data: { ...(note !== undefined && { note }), ...(dto.substitute !== undefined && { substitute: dto.substitute }) } });
    if (!count) throw new NotFoundException('Cart item not found');
    return { ok: true };
  }

  /** Slots still open on each day the customer can choose. */
  private async days(settings: SuperstoreSettings, now: Date) {
    const days = superstoreDays(settings, now);
    if (!days.length) return [];
    const used = await this.prisma.superstoreDelivery.groupBy({
      by: ['date', 'slotId'],
      where: { date: { in: days.map(dbDate) }, shopOrder: { status: { not: 'CANCELLED' }, deletedAt: null } },
      _count: { _all: true },
    });
    const usedOf = (day: string, slotId: string) => used.find((u) => dayOf(u.date) === day && u.slotId === slotId)?._count._all ?? 0;
    return days.map((day) => ({
      day,
      cutoffAt: superstoreCutoff(settings, day),
      slots: settings.slots.map((s) => {
        const left = s.capacity > 0 ? Math.max(0, s.capacity - usedOf(day, s.id)) : null;
        return { id: s.id, label: slotLabel(s), left, full: left === 0 };
      }),
    }));
  }

  async quote(customerId: string, sel: SuperstoreSelection, now = new Date()) {
    const [settings, rows, transfer] = await Promise.all([this.core.settings(), this.cartLines(customerId), this.account.available()]);
    const address = await this.prisma.address.findFirst({
      where: sel.addressId ? { id: sel.addressId, customerId } : { customerId },
      orderBy: { isDefault: 'desc' },
      select: { id: true, recipientName: true, phone: true, province: true, district: true, village: true, line: true, latitude: true, longitude: true },
    });
    const issues: { itemId: string; code: 'UNAVAILABLE' | 'QUANTITY_EXCEEDS_STOCK' }[] = rows.flatMap(({ line: l }): { itemId: string; code: 'UNAVAILABLE' | 'QUANTITY_EXCEEDS_STOCK' }[] =>
      !l.available ? [{ itemId: l.id, code: 'UNAVAILABLE' }] : l.quantity > l.stock ? [{ itemId: l.id, code: 'QUANTITY_EXCEEDS_STOCK' }] : [],
    );
    const subtotal = rows.reduce((n, r) => n + r.line.lineTotal, 0);
    const deliveryFee = address ? superstoreDeliveryFee(settings, address, subtotal) : null;
    const days = await this.days(settings, now);
    const day = days.find((d) => d.day === sel.day) ?? days[0] ?? null;
    const slot = day?.slots.find((s) => s.id === sel.slotId && !s.full) ?? day?.slots.find((s) => !s.full) ?? null;
    return {
      enabled: settings.enabled,
      lines: rows.map(({ line: l, product: p, note, substitute }) => ({
        id: l.id,
        productId: l.productId,
        productSlug: l.productSlug,
        name: l.name,
        imageUrl: l.imageUrl,
        unit: { code: p.unit.code, name: p.unit.name as Record<string, string> },
        unitPrice: l.unitPrice,
        quantity: l.quantity,
        lineTotal: l.lineTotal,
        stock: l.stock,
        available: l.available,
        soldByWeight: p.soldByWeight,
        keepCold: p.keepCold,
        rewardPoints: p.rewardPoints * l.quantity,
        note,
        substitute,
      })),
      subtotal,
      /** Points the order gives once the customer confirms they received it. */
      rewardPoints: rows.reduce((n, r) => n + (r.line.available ? r.product.rewardPoints * r.line.quantity : 0), 0),
      minOrder: settings.minOrder,
      /** How much more to add before the order can be placed. */
      short: Math.max(0, settings.minOrder - subtotal),
      address: address && {
        ...address,
        latitude: address.latitude?.toNumber() ?? null,
        longitude: address.longitude?.toNumber() ?? null,
      },
      /** Superstore doesn't deliver to the address's area. */
      outsideArea: address !== null && deliveryFee === null,
      /** Provinces Superstore is limited to; null = everywhere. */
      serviceArea: superstoreServiceArea(settings),
      /** The delivery pin must be within `radiusKm` of `center` (checked on the client for a live location too). */
      pinLimit: settings.radiusKm === null ? null : { center: settings.center, radiusKm: settings.radiusKm },
      deliveryFee,
      freeDeliveryOver: settings.freeDeliveryOver,
      /** How much more for free delivery (null when it's already free or never is). */
      freeDeliveryShort: settings.freeDeliveryOver !== null && deliveryFee ? Math.max(0, settings.freeDeliveryOver - subtotal) : null,
      total: subtotal + (deliveryFee ?? 0),
      days,
      selected: day && slot ? { day: day.day, slotId: slot.id } : null,
      redeliveryFee: settings.redeliveryFee,
      cutoff: settings.cutoff,
      transfer,
      transferAvailable: transfer !== null,
      issues,
    };
  }

  async place(customerId: string, input: SuperstorePlaceInput, now = new Date()) {
    const settings = await this.core.settings();
    if (!settings.enabled) throw new ConflictException({ code: 'SUPERSTORE_CLOSED', message: 'MC Superstore is not taking orders right now' });
    if (!input.acceptTerms) throw new BadRequestException({ code: 'TERMS_REQUIRED', message: 'Accept the delivery rules' });
    const quote = await this.quote(customerId, input, now);
    if (!quote.lines.length) throw new BadRequestException({ code: 'NOTHING_SELECTED', message: 'Your Superstore basket is empty' });
    if (quote.issues.length) throw new ConflictException({ code: 'CART_CHANGED', message: 'Some items are no longer available', issues: quote.issues });
    if (quote.short > 0) throw new BadRequestException({ code: 'MIN_ORDER', message: `The minimum order is ${formatMoney(settings.minOrder, 'en')}`, minOrder: settings.minOrder });
    if (!quote.address || quote.address.id !== input.addressId) throw new BadRequestException({ code: 'ADDRESS_REQUIRED', message: 'Choose a delivery address' });
    if (quote.outsideArea || quote.deliveryFee === null) throw new BadRequestException({ code: 'OUTSIDE_AREA', message: "MC Superstore doesn't deliver to this area yet" });
    const pin = geoPoint(input.latitude, input.longitude) ?? geoPoint(quote.address.latitude, quote.address.longitude);
    if (!pin) throw new BadRequestException({ code: 'PIN_REQUIRED', message: 'Pin the delivery location on the map' });
    if (!pinInServiceArea(settings, pin)) throw new BadRequestException({ code: 'PIN_OUTSIDE_AREA', message: `The delivery pin is more than ${settings.radiusKm} km from the delivery area`, radiusKm: settings.radiusKm });
    const day = quote.days.find((d) => d.day === input.day);
    const slot = day?.slots.find((s) => s.id === input.slotId);
    if (!day || !slot) throw new BadRequestException({ code: 'SLOT_UNAVAILABLE', message: 'Choose another delivery day or time' });
    if (slot.full) throw new ConflictException({ code: 'SLOT_FULL', message: 'This delivery time is full, choose another' });
    if (quote.total !== input.expectedTotal) throw new ConflictException({ code: 'PRICE_CHANGED', message: 'Prices changed, please review your order' });
    if (!quote.transferAvailable) throw new BadRequestException({ code: 'TRANSFER_UNAVAILABLE', message: 'Transfers are not available right now' });
    const keys = input.slipKeys ?? [];
    if (!keys.length || keys.length > MAX_PAYMENT_SLIPS || new Set(keys).size !== keys.length || !keys.every((k) => k.startsWith(slipPrefix(customerId)))) {
      throw new BadRequestException({ code: 'SLIP_REQUIRED', message: `Attach 1 to ${MAX_PAYMENT_SLIPS} payment slips` });
    }

    const shop = await this.core.shop();
    const rows = await this.cartLines(customerId);
    const lines = rows.map((r) => r.line);
    const a = quote.address;
    const fee = quote.deliveryFee;
    const note = input.note?.trim().slice(0, 500) || null;
    const chosen = settings.slots.find((s) => s.id === slot.id)!;

    for (let attempt = 0; ; attempt++) {
      try {
        const placed = await this.prisma.$transaction(async (tx) => {
          // The slot may have filled while the customer paid.
          if (chosen.capacity > 0) {
            const used = await tx.superstoreDelivery.count({ where: { date: dbDate(day.day), slotId: slot.id, shopOrder: { status: { not: 'CANCELLED' }, deletedAt: null } } });
            if (used >= chosen.capacity) throw new ConflictException({ code: 'SLOT_FULL', message: 'This delivery time is full, choose another' });
          }
          const number = orderNumber(now);
          const order = await tx.order.create({
            data: {
              number: `O${number}`,
              customerId,
              shippingAddress: { recipientName: a.recipientName, phone: a.phone, province: a.province, district: a.district, village: a.village, line: a.line },
              subtotal: quote.subtotal,
              shippingTotal: fee,
              grandTotal: quote.total,
              note,
            },
          });
          await tx.paymentSlip.createMany({ data: keys.map((key) => ({ orderId: order.id, key, createdAt: now })) });
          await tx.shopOrder.create({
            data: {
              number,
              order: { connect: { id: order.id } },
              shop: { connect: { id: shop.id } },
              status: 'PENDING',
              paymentDueAt: new Date(now.getTime() + settings.paymentMinutes * 60_000),
              subtotal: quote.subtotal,
              pointsBase: quote.subtotal,
              // MC Mart's own shop: no commission, never paid out.
              commissionAmount: 0,
              shippingFee: fee,
              total: quote.total,
              items: {
                create: rows.map(({ line: l, product: p, note: n, substitute }) => ({
                  productId: l.productId,
                  variantId: l.variantId,
                  name: l.name,
                  sku: l.sku,
                  unitPrice: l.unitPrice,
                  regularPrice: l.regularPrice,
                  quantity: l.quantity,
                  lineTotal: l.lineTotal,
                  commissionAmount: 0,
                  note: n,
                  substitute,
                  rewardPoints: p.rewardPoints * l.quantity,
                })),
              },
              payments: { create: { order: { connect: { id: order.id } }, method: 'BANK_TRANSFER', status: 'PENDING', amount: quote.total } },
              history: { create: { toStatus: 'PENDING', actorType: 'CUSTOMER', actorId: customerId, note: 'Payment slip submitted', createdAt: now } },
              superstore: {
                create: {
                  date: dbDate(day.day),
                  slotId: slot.id,
                  slotLabel: slot.label,
                  province: a.province,
                  district: a.district,
                  latitude: pin.latitude,
                  longitude: pin.longitude,
                  fee,
                },
              },
            },
          });
          await tellAdminsToCheck(this.notifications, tx, { number: order.number, total: quote.total });
          await tx.cartItem.deleteMany({ where: { customerId, id: { in: lines.map((l) => l.id) } } });
          return { orderNumber: order.number, shopOrders: [number], total: quote.total, paymentMethod: 'BANK_TRANSFER' as const, day: day.day, slot: slot.label };
        });
        return placed;
      } catch (e) {
        const collision = e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';
        if (!collision || attempt >= 3) throw e;
      }
    }
  }

  // ─── After ordering ─────────────────────────────────────────────────────

  private async owned(customerId: string, number: string) {
    const shop = await this.core.shop();
    const so = await this.prisma.shopOrder.findFirst({
      where: { number, shopId: shop.id, order: { customerId } },
      include: {
        superstore: true,
        claims: { orderBy: { createdAt: 'desc' } },
        items: { orderBy: { id: 'asc' }, include: { product: { select: { soldByWeight: true, keepCold: true, unit: { select: { code: true, name: true } } } } } },
        order: { select: { id: true, customerId: true } },
      },
    });
    if (!so?.superstore) throw new NotFoundException('Order not found');
    return so as typeof so & { superstore: NonNullable<typeof so.superstore> };
  }

  /** The Superstore part of an order: delivery day and slot, stage, packing results, claims. */
  async order(customerId: string, number: string, now = new Date()) {
    const [so, settings] = await Promise.all([this.owned(customerId, number), this.core.settings()]);
    const d = so.superstore;
    const day = dayOf(d.date);
    const delivered = d.deliveredAt;
    const claimUntil = delivered ? new Date(delivered.getTime() + settings.claimHours * 3_600_000) : null;
    const notHome = d.notHomeAt !== null && d.redeliveryPaidAt === null && so.status === 'PACKED';
    return {
      number: so.number,
      status: so.status,
      stage: superstoreStage({ status: so.status, cutoffPassed: superstoreCutoff(settings, day) <= now, notHome: d.notHomeAt !== null && so.status === 'PACKED' && d.redeliveryPaidAt === null }),
      delivery: {
        day,
        slotId: d.slotId,
        slot: d.slotLabel,
        cutoffAt: superstoreCutoff(settings, day),
        fee: d.fee.toNumber(),
        latitude: d.latitude.toNumber(),
        longitude: d.longitude.toNumber(),
        arrivingAt: d.arrivingAt,
        deliveredAt: d.deliveredAt,
        hasProof: d.proofKey !== null,
        attempts: d.attempts,
        notHomeAt: d.notHomeAt,
        /** Nobody was home: pick a new slot and pay this. */
        redelivery: d.notHomeAt
          ? { fee: d.redeliveryFee?.toNumber() ?? settings.redeliveryFee, slipSent: d.redeliverySlipKey !== null, paidAt: d.redeliveryPaidAt, needed: notHome && d.redeliverySlipKey === null }
          : null,
      },
      items: so.items.map((i) => ({
        id: i.id,
        name: i.name,
        quantity: i.quantity,
        unit: { code: i.product.unit.code, name: i.product.unit.name as Record<string, string> },
        soldByWeight: i.product.soldByWeight,
        keepCold: i.product.keepCold,
        note: i.note,
        substitute: i.substitute,
        packedQuantity: i.packedQuantity?.toNumber() ?? null,
        substituteName: i.substituteName,
        refundAmount: i.refundAmount.toNumber(),
        rewardPoints: i.rewardPoints,
      })),
      /** Points for confirming receipt (sold-out lines give none), and those already given. */
      rewardPoints: so.items.reduce((n, i) => n + (i.packedQuantity?.isZero() ? 0 : i.rewardPoints), 0),
      pointsEarned: so.pointsEarned,
      refundTotal: so.items.reduce((n, i) => n + i.refundAmount.toNumber(), 0),
      claims: so.claims.map((c) => ({ id: c.id, itemIds: c.itemIds, reason: c.reason, status: c.status, points: c.points, decisionNote: c.decisionNote, createdAt: c.createdAt })),
      /** Freshness guarantee: open until this time after delivery. */
      claimUntil: claimUntil && claimUntil > now && !so.claims.some((c) => c.status === 'OPEN') ? claimUntil : null,
      redeliveryFee: settings.redeliveryFee,
      phone: settings.phone,
      /** Days and slots to choose from when nobody was home. */
      days: notHome ? await this.days(settings, now) : [],
    };
  }

  /** Nobody was home: the customer chooses a new day and slot and sends the redelivery fee. */
  async redeliver(customerId: string, number: string, dto: { day: string; slotId: string; slipKey: string }, now = new Date()) {
    const [so, settings] = await Promise.all([this.owned(customerId, number), this.core.settings()]);
    const d = so.superstore;
    if (so.status !== 'PACKED' || !d.notHomeAt || d.redeliveryPaidAt || d.redeliverySlipKey) {
      throw new ConflictException({ code: 'INVALID_TRANSITION', message: 'This order is not waiting for a new delivery time' });
    }
    if (!dto.slipKey.startsWith(slipPrefix(customerId))) throw new BadRequestException({ code: 'SLIP_REQUIRED', message: 'Attach the payment slip' });
    const day = (await this.days(settings, now)).find((x) => x.day === dto.day);
    const slot = day?.slots.find((s) => s.id === dto.slotId && !s.full);
    if (!day || !slot) throw new BadRequestException({ code: 'SLOT_UNAVAILABLE', message: 'Choose another delivery day or time' });
    await this.prisma.$transaction(async (tx) => {
      await tx.superstoreDelivery.update({ where: { id: d.id }, data: { date: dbDate(day.day), slotId: slot.id, slotLabel: slot.label, redeliverySlipKey: dto.slipKey, arrivingAt: null } });
      await tx.orderStatusHistory.create({ data: { shopOrderId: so.id, fromStatus: 'PACKED', toStatus: 'PACKED', actorType: 'CUSTOMER', actorId: customerId, note: `New delivery ${day.day} ${slot.label} · redelivery fee sent` } });
      await this.notifications.toAdmins(
        tx,
        'PAYMENT',
        {
          lo: { title: `ຄ່າສົ່ງຄັ້ງທີສອງ ${so.number}`, body: `${formatMoney(d.redeliveryFee?.toNumber() ?? settings.redeliveryFee, 'lo')} · ສົ່ງ ${day.day} ${slot.label}. ກວດສະລິບ.` },
          en: { title: `Redelivery fee ${so.number}`, body: `${formatMoney(d.redeliveryFee?.toNumber() ?? settings.redeliveryFee, 'en')} · deliver ${day.day} ${slot.label}. Check the slip.` },
        },
        { link: `/superstore/orders/${so.number}` },
      );
    });
    return this.order(customerId, number, now);
  }

  /** The photo taken at the door. */
  async proof(customerId: string, number: string) {
    const so = await this.owned(customerId, number);
    if (!so.superstore.proofKey) throw new NotFoundException('No delivery photo');
    return this.storage.get(so.superstore.proofKey);
  }

  /** A photo for a freshness claim, uploaded before the claim is sent. */
  async uploadClaimPhoto(customerId: string, file: Express.Multer.File | undefined) {
    if (!file) throw new BadRequestException({ code: 'INVALID_IMAGE', message: 'No file uploaded' });
    if (file.size > CUSTOMER_LIMITS.qrMaxBytes * 3) throw new BadRequestException({ code: 'FILE_TOO_LARGE', message: 'Image must be 6 MB or smaller' });
    const kind = detectImage(file.buffer);
    if (!kind) throw new BadRequestException({ code: 'INVALID_IMAGE', message: 'Upload a PNG, JPG or WebP image' });
    const key = `${claimPrefix(customerId)}${randomUUID()}.${kind.ext}`;
    await this.storage.put(key, file.buffer, kind.type);
    return { key };
  }

  /** Freshness guarantee: report bad items with photos, within `claimHours` of delivery. */
  async claim(customerId: string, number: string, dto: { itemIds: string[]; reason: string; photoKeys: string[] }, now = new Date()) {
    const view = await this.order(customerId, number, now);
    if (!view.claimUntil) throw new ConflictException({ code: 'CLAIM_CLOSED', message: 'This order can no longer be reported' });
    const itemIds = [...new Set(dto.itemIds)].filter((id) => view.items.some((i) => i.id === id));
    if (!itemIds.length) throw new BadRequestException({ code: 'ITEMS_REQUIRED', message: 'Choose the items' });
    const reason = dto.reason.trim().slice(0, SUPERSTORE_RULES.claimReasonMax);
    if (!reason) throw new BadRequestException({ code: 'REASON_REQUIRED', message: 'Tell us what was wrong' });
    const photos = [...new Set(dto.photoKeys)];
    if (!photos.length || photos.length > SUPERSTORE_RULES.claimMaxPhotos || !photos.every((k) => k.startsWith(claimPrefix(customerId)))) {
      throw new BadRequestException({ code: 'PHOTO_REQUIRED', message: `Add 1 to ${SUPERSTORE_RULES.claimMaxPhotos} photos` });
    }
    const so = await this.owned(customerId, number);
    await this.prisma.$transaction(async (tx) => {
      await tx.superstoreClaim.create({ data: { shopOrderId: so.id, customerId, itemIds, reason, photoKeys: photos } });
      await this.notifications.toAdmins(
        tx,
        'REFUND',
        { lo: { title: `ສິນຄ້າບໍ່ສົດ ${so.number}`, body: reason.slice(0, 120) }, en: { title: `Freshness claim ${so.number}`, body: reason.slice(0, 120) } },
        { link: '/superstore/claims' },
      );
    });
    return this.order(customerId, number, now);
  }

  // ─── Quick ways to fill the basket ──────────────────────────────────────

  /** Adds items to the cart; unavailable ones are skipped and counted. */
  async addItems(customerId: string, items: SuperstoreItem[]) {
    const shop = await this.core.shop();
    const products = await this.prisma.product.findMany({ where: { id: { in: items.map((i) => i.productId) }, shopId: shop.id, status: 'PUBLISHED', stock: { gt: 0 } }, select: { id: true } });
    const ok = new Set(products.map((p) => p.id));
    let added = 0;
    for (const i of items) {
      if (!ok.has(i.productId)) continue;
      try {
        await this.cart.add(customerId, i.productId, undefined, i.quantity);
        added++;
      } catch {
        // Sold out or blocked since: skip it.
      }
    }
    return { added, skipped: items.length - added };
  }

  /** "Buy again": the items of the customer's last Superstore order (or the one given). */
  async buyAgain(customerId: string, number?: string) {
    const shop = await this.core.shop();
    const so = await this.prisma.shopOrder.findFirst({
      where: { shopId: shop.id, order: { customerId }, status: { not: 'PENDING' }, ...(number && { number }) },
      orderBy: { createdAt: 'desc' },
      select: { items: { select: { productId: true, quantity: true } } },
    });
    if (!so) throw new NotFoundException({ code: 'NO_PREVIOUS_ORDER', message: 'No earlier Superstore order' });
    return this.addItems(customerId, so.items);
  }

  async addBasket(customerId: string, basketId: string) {
    const b = await this.prisma.superstoreBasket.findFirst({ where: { id: basketId, isActive: true } });
    if (!b) throw new NotFoundException('Basket not found');
    return this.addItems(customerId, parseSuperstoreItems(b.items));
  }

  // ─── Weekly baskets ─────────────────────────────────────────────────────

  async subscriptions(customerId: string) {
    const rows = await this.prisma.superstoreSubscription.findMany({ where: { customerId }, orderBy: { createdAt: 'desc' } });
    const ids = [...new Set(rows.flatMap((s) => parseSuperstoreItems(s.items, SUPERSTORE_RULES.subscriptionMaxItems).map((i) => i.productId)))];
    const products = new Map((await this.prisma.product.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, price: true, status: true } })).map((p) => [p.id, p]));
    const settings = await this.core.settings();
    return rows.map((s) => {
      const items = parseSuperstoreItems(s.items, SUPERSTORE_RULES.subscriptionMaxItems).flatMap((i) => {
        const p = products.get(i.productId);
        return p ? [{ productId: p.id, name: p.name, quantity: i.quantity, price: p.price.toNumber(), available: p.status === 'PUBLISHED' }] : [];
      });
      const slot = settings.slots.find((x) => x.id === s.slotId);
      return { id: s.id, weekday: s.weekday, slotId: s.slotId, slot: slot ? slotLabel(slot) : null, isActive: s.isActive, items, total: items.reduce((n, i) => n + i.price * i.quantity, 0), createdAt: s.createdAt };
    });
  }

  /** Saves the current Superstore basket as a weekly one. */
  async subscribe(customerId: string, dto: { weekday: number; slotId: string }) {
    const settings = await this.core.settings();
    if (!settings.slots.some((s) => s.id === dto.slotId)) throw new BadRequestException({ code: 'SLOT_UNAVAILABLE', message: 'Choose a delivery time' });
    const lines = await this.cartLines(customerId);
    if (!lines.length) throw new BadRequestException({ code: 'NOTHING_SELECTED', message: 'Add items to your Superstore basket first' });
    if ((await this.prisma.superstoreSubscription.count({ where: { customerId } })) >= 5) throw new ConflictException({ code: 'TOO_MANY', message: 'You can keep up to 5 weekly baskets' });
    const items = lines.slice(0, SUPERSTORE_RULES.subscriptionMaxItems).map((l) => ({ productId: l.line.productId, quantity: l.line.quantity }));
    await this.prisma.superstoreSubscription.create({ data: { customerId, weekday: dto.weekday, slotId: dto.slotId, items } });
    return this.subscriptions(customerId);
  }

  async updateSubscription(customerId: string, id: string, dto: { weekday?: number; slotId?: string; isActive?: boolean }) {
    if (dto.slotId) {
      const settings = await this.core.settings();
      if (!settings.slots.some((s) => s.id === dto.slotId)) throw new BadRequestException({ code: 'SLOT_UNAVAILABLE', message: 'Choose a delivery time' });
    }
    const { count } = await this.prisma.superstoreSubscription.updateMany({
      where: { id, customerId },
      data: { ...(dto.weekday !== undefined && { weekday: dto.weekday }), ...(dto.slotId && { slotId: dto.slotId }), ...(dto.isActive !== undefined && { isActive: dto.isActive }), remindedFor: null },
    });
    if (!count) throw new NotFoundException('Weekly basket not found');
    return this.subscriptions(customerId);
  }

  async unsubscribe(customerId: string, id: string) {
    await this.prisma.superstoreSubscription.deleteMany({ where: { id, customerId } });
    return this.subscriptions(customerId);
  }

  /** Puts a weekly basket into the cart, ready to check out. */
  async fillFromSubscription(customerId: string, id: string) {
    const s = await this.prisma.superstoreSubscription.findFirst({ where: { id, customerId } });
    if (!s) throw new NotFoundException('Weekly basket not found');
    const result = await this.addItems(customerId, parseSuperstoreItems(s.items, SUPERSTORE_RULES.subscriptionMaxItems));
    return { ...result, slotId: s.slotId, weekday: s.weekday };
  }
}

