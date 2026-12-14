import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import {
  formatMoney,
  MC_MART_CONTACT,
  MEDIA_LIMITS,
  parseGroupTiers,
  parseSuperstoreItems,
  slugify,
  superstoreCutoff,
  superstoreStage,
  SUPERSTORE_RULES,
  SUPERSTORE_STOCK,
  type GroupTier,
  type SuperstoreItem,
  type SuperstoreSettings,
} from '@talad/shared';
import { randomInt, randomUUID } from 'node:crypto';
import type { AdminUser, OrderStatus, Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import { detectImage } from '../media/image-type.js';
import { MediaService } from '../media/media.service.js';
import { filePrefix, storageFolder } from '../media/storage-keys.js';
import { StorageService } from '../media/storage.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { moveOrder, returnPoints } from '../orders/order-transitions.js';
import { dayOf, dbDate, refundAsPoints, SuperstoreCore } from './superstore-core.service.js';
import type { SuperstoreResult } from './superstore.dto.js';
import { inCategory } from './superstore-categories.js';

export interface SuperstoreProductInput {
  name: string;
  description?: string | null;
  categoryId: string;
  unitId: string;
  price: number;
  compareAtPrice?: number | null;
  soldByWeight: boolean;
  keepCold: boolean;
  /** Points per unit, given when the customer confirms receipt. */
  rewardPoints?: number;
  groupTiers: GroupTier[];
  /** Storage keys from the image upload, in display order. */
  images: string[];
  published: boolean;
}

export interface PackLine {
  id: string;
  /** Weight / amount actually packed (weighed items). */
  packedQuantity?: number;
  /** Not found at the market. */
  soldOut?: boolean;
  /** What replaced it, when the customer accepts a similar item. */
  substituteName?: string;
}

/** Still being worked on: waiting for payment, bought, packed or on the way. */
const ACTIVE: OrderStatus[] = ['PENDING', 'CONFIRMED', 'PACKED', 'SHIPPED'];
/** Finished one way or another: shown under History. */
const FINISHED: OrderStatus[] = ['DELIVERED', 'COMPLETED', 'CANCELLED', 'RETURN_REQUESTED'];

/** Where the customer's money stands for an order. */
export type PaymentState = 'paid' | 'reviewing' | 'waiting';
const paymentState = (status: OrderStatus, latestSlip: string | undefined): PaymentState =>
  status !== 'PENDING' ? 'paid' : latestSlip === 'PENDING' ? 'reviewing' : 'waiting';

const REFUNDED: Prisma.ShopOrderWhereInput = { OR: [{ payments: { some: { status: 'REFUNDED' } } }, { claims: { some: { status: 'APPROVED' } } }] };
const RESULT_WHERE: Record<SuperstoreResult, Prisma.ShopOrderWhereInput> = {
  success: { status: { in: ['DELIVERED', 'COMPLETED', 'RETURN_REQUESTED'] }, NOT: REFUNDED },
  refunded: REFUNDED,
  // Paid, then cancelled by MC Mart: the money is owed back.
  cancelled: { status: 'CANCELLED', payments: { some: { status: 'PAID' } }, NOT: REFUNDED },
  // Never paid: the payment time ran out or the slip was rejected.
  failed: { status: 'CANCELLED', payments: { none: { status: { in: ['PAID', 'REFUNDED'] } } }, NOT: REFUNDED },
};
const AUTO_COMPLETE_MS = 3 * 86_400_000;

const orderInclude = {
  superstore: true,
  claims: { orderBy: { createdAt: 'desc' } },
  payments: { orderBy: { createdAt: 'desc' }, take: 1 },
  history: { orderBy: { createdAt: 'asc' } },
  items: {
    orderBy: { id: 'asc' },
    include: { product: { select: { soldByWeight: true, keepCold: true, unit: { select: { code: true, name: true } }, images: { orderBy: { sortOrder: 'asc' }, take: 1, select: { key: true } } } } },
  },
  order: { select: { id: true, number: true, note: true, shippingAddress: true, customer: { select: { id: true, name: true, phone: true } }, slips: { orderBy: { createdAt: 'desc' }, select: { status: true } } } },
} satisfies Prisma.ShopOrderInclude;
type OrderRow = Prisma.ShopOrderGetPayload<{ include: typeof orderInclude }>;

/** MC Superstore in the admin console: settings, products, the market run, packing and delivery. */
@Injectable()
export class AdminSuperstoreService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly core: SuperstoreCore,
    private readonly media: MediaService,
    private readonly storage: StorageService,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
  ) {}

  // ─── Settings ───────────────────────────────────────────────────────────

  async settings() {
    const [settings, shop] = await Promise.all([this.core.settings(), this.core.shop()]);
    return { settings, shop };
  }

  async saveSettings(admin: AdminUser, value: SuperstoreSettings, ip?: string) {
    const saved = await this.core.saveSettings(value);
    await this.audit.log({ adminId: admin.id, action: 'superstore.settings', entityType: 'Setting', entityId: 'superstore', changes: { ...saved }, ip });
    return { settings: saved, shop: await this.core.shop() };
  }

  // ─── Products ───────────────────────────────────────────────────────────

  async products(q: { q?: string; categoryId?: string; status?: 'published' | 'hidden'; page: number; pageSize: number }) {
    const shop = await this.core.shop();
    const term = q.q?.trim();
    const where: Prisma.ProductWhereInput = {
      shopId: shop.id,
      ...(q.categoryId && { AND: [inCategory(q.categoryId)] }),
      ...(q.status === 'published' ? { status: 'PUBLISHED' } : q.status === 'hidden' ? { status: { not: 'PUBLISHED' } } : {}),
      ...(term && { OR: [{ name: { contains: term, mode: 'insensitive' } }, { sku: { contains: term, mode: 'insensitive' } }] }),
    };
    const [rows, total] = await Promise.all([
      this.prisma.product.findMany({
        where,
        orderBy: [{ categoryId: 'asc' }, { name: 'asc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        include: { images: { orderBy: { sortOrder: 'asc' }, take: 1, select: { key: true } }, category: { select: { id: true, name: true } }, unit: { select: { id: true, code: true, name: true } } },
      }),
      this.prisma.product.count({ where }),
    ]);
    return {
      items: rows.map((p) => ({
        id: p.id,
        name: p.name,
        sku: p.sku,
        slug: p.slug,
        price: p.price.toNumber(),
        compareAtPrice: p.compareAtPrice?.toNumber() ?? null,
        stock: p.stock,
        published: p.status === 'PUBLISHED',
        soldByWeight: p.soldByWeight,
        keepCold: p.keepCold,
        rewardPoints: p.rewardPoints,
        groupTiers: parseGroupTiers(p.groupTiers),
        imageUrl: p.images[0] ? this.media.publicUrl(p.images[0].key) : null,
        category: p.category,
        unit: p.unit,
        soldCount: p.soldCount,
      })),
      page: q.page,
      pageSize: q.pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / q.pageSize)),
      shop,
    };
  }

  async product(id: string) {
    const shop = await this.core.shop();
    const p = await this.prisma.product.findFirst({ where: { id, shopId: shop.id }, include: { images: { orderBy: { sortOrder: 'asc' } } } });
    if (!p) throw new NotFoundException('Product not found');
    return {
      id: p.id,
      name: p.name,
      sku: p.sku,
      slug: p.slug,
      description: p.description,
      categoryId: p.categoryId,
      unitId: p.unitId,
      price: p.price.toNumber(),
      compareAtPrice: p.compareAtPrice?.toNumber() ?? null,
      stock: p.stock,
      soldByWeight: p.soldByWeight,
      keepCold: p.keepCold,
      rewardPoints: p.rewardPoints,
      groupTiers: parseGroupTiers(p.groupTiers),
      published: p.status === 'PUBLISHED',
      images: p.images.map((i) => ({ key: i.key, url: this.media.publicUrl(i.key) })),
    };
  }

  private async checkProduct(shopId: string, dto: SuperstoreProductInput) {
    const name = dto.name.trim();
    if (!name) throw new BadRequestException({ code: 'NAME_REQUIRED', message: 'Name the product' });
    const [category, unit] = await Promise.all([this.prisma.category.findUnique({ where: { id: dto.categoryId } }), this.prisma.unit.findUnique({ where: { id: dto.unitId } })]);
    if (!category) throw new BadRequestException({ code: 'CATEGORY_REQUIRED', message: 'Choose a category' });
    if (!unit) throw new BadRequestException({ code: 'UNIT_REQUIRED', message: 'Choose a unit' });
    if (!(dto.price > 0)) throw new BadRequestException({ code: 'PRICE_REQUIRED', message: 'Set a price' });
    const tiers = parseGroupTiers(dto.groupTiers).filter((t) => t.price < dto.price);
    if (dto.images.some((k) => !k.startsWith(storageFolder.shopProducts(shopId)))) throw new BadRequestException({ code: 'INVALID_IMAGE', message: 'Upload the photos again' });
    if (dto.published && !dto.images.length) throw new BadRequestException({ code: 'IMAGE_REQUIRED', message: 'Add a photo before publishing' });
    return { name: name.slice(0, 200), tiers };
  }

  private fields(dto: SuperstoreProductInput, name: string, tiers: GroupTier[]) {
    return {
      name,
      description: dto.description?.trim() || null,
      categoryId: dto.categoryId,
      unitId: dto.unitId,
      price: dto.price,
      compareAtPrice: dto.compareAtPrice && dto.compareAtPrice > dto.price ? dto.compareAtPrice : null,
      stock: SUPERSTORE_STOCK,
      soldByWeight: dto.soldByWeight,
      keepCold: dto.keepCold,
      rewardPoints: Math.max(0, Math.round(dto.rewardPoints ?? 0)),
      groupTiers: tiers.length ? (tiers as object[]) : undefined,
      status: dto.published ? ('PUBLISHED' as const) : ('DRAFT' as const),
    };
  }

  async createProduct(admin: AdminUser, dto: SuperstoreProductInput, ip?: string) {
    const shop = await this.core.shop();
    const { name, tiers } = await this.checkProduct(shop.id, dto);
    const sku = `SS-${Date.now().toString(36).toUpperCase()}${randomInt(10, 99)}`;
    const base = slugify(name, 50) || `item-${sku.toLowerCase()}`;
    const taken = new Set((await this.prisma.product.findMany({ where: { shopId: shop.id, slug: { startsWith: base } }, select: { slug: true } })).map((p) => p.slug));
    let slug = base;
    for (let n = 2; taken.has(slug); n++) slug = `${base}-${n}`;
    const p = await this.prisma.product.create({
      data: {
        ...this.fields(dto, name, tiers),
        shopId: shop.id,
        sku,
        slug,
        commissionRate: 0,
        publishedAt: dto.published ? new Date() : null,
        images: { create: dto.images.map((key, i) => ({ key, sortOrder: i })) },
      },
    });
    await this.audit.log({ adminId: admin.id, action: 'superstore.product.create', entityType: 'Product', entityId: p.id, changes: { name, price: dto.price }, ip });
    return this.product(p.id);
  }

  async updateProduct(admin: AdminUser, id: string, dto: SuperstoreProductInput, ip?: string) {
    const shop = await this.core.shop();
    const existing = await this.prisma.product.findFirst({ where: { id, shopId: shop.id }, include: { images: true } });
    if (!existing) throw new NotFoundException('Product not found');
    const { name, tiers } = await this.checkProduct(shop.id, dto);
    await this.prisma.$transaction(async (tx) => {
      await tx.product.update({
        where: { id },
        data: { ...this.fields(dto, name, tiers), ...(!tiers.length && { groupTiers: [] }), ...(dto.published && !existing.publishedAt && { publishedAt: new Date() }) },
      });
      // Photos: keep the ones still listed (and their search index), in the new order.
      const keep = new Map(existing.images.map((i) => [i.key, i]));
      await tx.productImage.deleteMany({ where: { productId: id, key: { notIn: dto.images } } });
      for (const [i, key] of dto.images.entries()) {
        const old = keep.get(key);
        if (old) await tx.productImage.update({ where: { id: old.id }, data: { sortOrder: i } });
        else await tx.productImage.create({ data: { productId: id, key, sortOrder: i } });
      }
    });
    await this.audit.log({ adminId: admin.id, action: 'superstore.product.update', entityType: 'Product', entityId: id, changes: { name, price: dto.price, published: dto.published }, ip });
    return this.product(id);
  }

  /** Morning prices: market prices change daily, so many are updated at once. */
  async setPrices(admin: AdminUser, rows: { id: string; price: number; rewardPoints?: number }[], ip?: string) {
    const shop = await this.core.shop();
    let updated = 0;
    await this.prisma.$transaction(async (tx) => {
      for (const r of rows) {
        if (!(r.price > 0)) continue;
        const { count } = await tx.product.updateMany({
          where: { id: r.id, shopId: shop.id },
          data: { price: r.price, stock: SUPERSTORE_STOCK, ...(r.rewardPoints !== undefined && { rewardPoints: Math.max(0, Math.round(r.rewardPoints)) }) },
        });
        updated += count;
      }
    });
    await this.audit.log({ adminId: admin.id, action: 'superstore.prices', entityType: 'Shop', entityId: shop.id, changes: { count: updated }, ip });
    return { updated };
  }

  /** Hide a product from the store, or show it again. */
  async setPublished(admin: AdminUser, id: string, published: boolean, ip?: string) {
    const shop = await this.core.shop();
    const existing = await this.prisma.product.findFirst({ where: { id, shopId: shop.id }, select: { publishedAt: true } });
    if (!existing) throw new NotFoundException('Product not found');
    await this.prisma.product.update({
      where: { id },
      data: { status: published ? 'PUBLISHED' : 'DRAFT', stock: SUPERSTORE_STOCK, ...(published && !existing.publishedAt && { publishedAt: new Date() }) },
    });
    await this.audit.log({ adminId: admin.id, action: published ? 'superstore.product.show' : 'superstore.product.hide', entityType: 'Product', entityId: id, ip });
    return { id, published };
  }

  async uploadProductImage(file: Express.Multer.File | undefined) {
    const shop = await this.core.shop();
    return this.storeImage(file, filePrefix(storageFolder.shopProducts(shop.id), 'image'));
  }

  private async storeImage(file: Express.Multer.File | undefined, prefix: string) {
    if (!file) throw new BadRequestException({ code: 'INVALID_IMAGE', message: 'No file uploaded' });
    if (file.size > MEDIA_LIMITS.maxImageBytes) throw new BadRequestException({ code: 'FILE_TOO_LARGE', message: 'File is too large' });
    const type = detectImage(file.buffer);
    if (!type) throw new BadRequestException({ code: 'INVALID_IMAGE', message: 'Unsupported image format' });
    const key = `${prefix}${randomUUID()}.${type.ext}`;
    await this.storage.put(key, file.buffer, type.type);
    return { key, url: this.media.publicUrl(key) };
  }

  // ─── Ready-made baskets ─────────────────────────────────────────────────

  async baskets() {
    const rows = await this.prisma.superstoreBasket.findMany({ orderBy: [{ sortOrder: 'asc' }, { createdAt: 'desc' }] });
    const ids = [...new Set(rows.flatMap((b) => parseSuperstoreItems(b.items).map((i) => i.productId)))];
    const products = new Map((await this.prisma.product.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, price: true, status: true } })).map((p) => [p.id, p]));
    return rows.map((b) => {
      const items = parseSuperstoreItems(b.items).map((i) => {
        const p = products.get(i.productId);
        return { productId: i.productId, quantity: i.quantity, name: p?.name ?? '—', price: p?.price.toNumber() ?? 0, available: p?.status === 'PUBLISHED' };
      });
      return {
        id: b.id,
        name: b.name,
        nameEn: b.nameEn,
        description: b.description,
        imageKey: b.imageKey,
        imageUrl: b.imageKey ? this.media.publicUrl(b.imageKey) : null,
        isActive: b.isActive,
        sortOrder: b.sortOrder,
        items,
        total: items.reduce((n, i) => n + i.price * i.quantity, 0),
      };
    });
  }

  async saveBasket(admin: AdminUser, id: string | null, dto: { name: string; nameEn?: string | null; description?: string | null; imageKey?: string | null; items: SuperstoreItem[]; isActive: boolean; sortOrder?: number }, ip?: string) {
    const name = dto.name.trim();
    if (!name) throw new BadRequestException({ code: 'NAME_REQUIRED', message: 'Name the basket' });
    const items = parseSuperstoreItems(dto.items);
    if (!items.length) throw new BadRequestException({ code: 'ITEMS_REQUIRED', message: 'Add products to the basket' });
    if (dto.imageKey && !dto.imageKey.startsWith(storageFolder.platformMedia())) throw new BadRequestException({ code: 'INVALID_IMAGE', message: 'Upload the photo again' });
    const data = { name: name.slice(0, 120), nameEn: dto.nameEn?.trim() || null, description: dto.description?.trim() || null, imageKey: dto.imageKey || null, items: items as object[], isActive: dto.isActive, sortOrder: dto.sortOrder ?? 0 };
    const row = id ? await this.prisma.superstoreBasket.update({ where: { id }, data }) : await this.prisma.superstoreBasket.create({ data });
    await this.audit.log({ adminId: admin.id, action: id ? 'superstore.basket.update' : 'superstore.basket.create', entityType: 'SuperstoreBasket', entityId: row.id, changes: { name }, ip });
    return this.baskets();
  }

  async deleteBasket(admin: AdminUser, id: string, ip?: string) {
    await this.prisma.superstoreBasket.deleteMany({ where: { id } });
    await this.audit.log({ adminId: admin.id, action: 'superstore.basket.delete', entityType: 'SuperstoreBasket', entityId: id, ip });
    return this.baskets();
  }

  uploadBasketImage(file: Express.Multer.File | undefined) {
    return this.storeImage(file, filePrefix(storageFolder.platformMedia(), 'image'));
  }

  // ─── The market run ─────────────────────────────────────────────────────

  /** Everything to buy at the market for one delivery day, added up over every order. */
  async buyingList(day: string) {
    const [settings, rows] = await Promise.all([
      this.core.settings(),
      this.prisma.orderItem.findMany({
        where: { shopOrder: { status: { in: ACTIVE }, deletedAt: null, superstore: { date: dbDate(day) } } },
        select: {
          productId: true,
          name: true,
          quantity: true,
          note: true,
          shopOrder: { select: { status: true, number: true, order: { select: { slips: { orderBy: { createdAt: 'desc' }, take: 1, select: { status: true } } } } } },
          product: { select: { soldByWeight: true, keepCold: true, price: true, stock: true, unit: { select: { code: true, name: true } }, category: { select: { id: true, name: true } }, images: { orderBy: { sortOrder: 'asc' }, take: 1, select: { key: true } } } },
        },
      }),
    ]);
    const byProduct = new Map<string, { productId: string; name: string; unit: { code: string; name: unknown }; category: { id: string; name: unknown }; soldByWeight: boolean; keepCold: boolean; imageUrl: string | null; paid: number; reviewing: number; waiting: number; orders: Set<string>; notes: string[]; price: number }>();
    const orders: Record<PaymentState, Set<string>> = { paid: new Set(), reviewing: new Set(), waiting: new Set() };
    for (const r of rows) {
      const state = paymentState(r.shopOrder.status, r.shopOrder.order.slips[0]?.status);
      const paid = state === 'paid';
      orders[state].add(r.shopOrder.number);
      const p = byProduct.get(r.productId) ?? {
        productId: r.productId,
        name: r.name,
        unit: r.product.unit,
        category: r.product.category,
        soldByWeight: r.product.soldByWeight,
        keepCold: r.product.keepCold,
        imageUrl: r.product.images[0] ? this.media.publicUrl(r.product.images[0].key) : null,
        paid: 0,
        reviewing: 0,
        waiting: 0,
        orders: new Set<string>(),
        notes: [],
        price: r.product.price.toNumber(),
      };
      p[state] += r.quantity;
      p.orders.add(r.shopOrder.number);
      if (r.note && paid) p.notes.push(`${r.shopOrder.number}: ${r.note}`);
      byProduct.set(r.productId, p);
    }
    const items = [...byProduct.values()]
      .map(({ orders, ...p }) => ({ ...p, orderCount: orders.size }))
      .sort((a, b) => Number(a.keepCold) - Number(b.keepCold) || JSON.stringify(a.category.name).localeCompare(JSON.stringify(b.category.name)) || a.name.localeCompare(b.name));
    return {
      day,
      cutoffAt: superstoreCutoff(settings, day),
      paidOrders: orders.paid.size,
      reviewingOrders: orders.reviewing.size,
      waitingOrders: orders.waiting.size,
      items,
      estimatedCost: items.reduce((n, i) => n + i.paid * i.price, 0),
    };
  }

  /** Orders to deliver on one day, by slot, with where to go and who to call. */
  async deliveries(day: string, slotId?: string) {
    const [settings, rows] = await Promise.all([
      this.core.settings(),
      this.prisma.shopOrder.findMany({
        where: { deletedAt: null, status: { in: ACTIVE }, superstore: { date: dbDate(day), ...(slotId && { slotId }) } },
        include: orderInclude,
        orderBy: { createdAt: 'asc' },
      }),
    ]);
    const now = new Date();
    const cutoffPassed = superstoreCutoff(settings, day) <= now;
    const items = rows
      .map((o) => this.summary(o, cutoffPassed))
      // Cold goods go out first; then by slot.
      .sort((a, b) => a.delivery.slot.localeCompare(b.delivery.slot) || Number(b.cold) - Number(a.cold) || a.district.localeCompare(b.district));
    const counts: Record<string, number> = {};
    for (const o of items) counts[o.stage] = (counts[o.stage] ?? 0) + 1;
    return {
      day,
      cutoffAt: superstoreCutoff(settings, day),
      slots: settings.slots.map((s) => ({ id: s.id, label: `${s.start}–${s.end}`, capacity: s.capacity, orders: items.filter((o) => o.delivery.slotId === s.id).length })),
      counts,
      items,
      revenue: items.filter((o) => o.stage !== 'paying').reduce((n, o) => n + o.total, 0),
    };
  }

  /** Finished orders on every day: delivered, cancelled, failed to pay or refunded. */
  async history(result: SuperstoreResult | undefined, q: string | undefined, page: number, pageSize: number) {
    const base: Prisma.ShopOrderWhereInput = {
      deletedAt: null,
      status: { in: FINISHED },
      superstore: { isNot: null },
      ...(q && { OR: [{ number: { contains: q, mode: 'insensitive' } }, { order: { customer: { OR: [{ name: { contains: q, mode: 'insensitive' } }, { phone: { contains: q } }] } } }] }),
    };
    const where: Prisma.ShopOrderWhereInput = result ? { AND: [base, RESULT_WHERE[result]] } : base;
    const keys = Object.keys(RESULT_WHERE) as SuperstoreResult[];
    const [rows, total, ...counts] = await Promise.all([
      this.prisma.shopOrder.findMany({ where, include: orderInclude, orderBy: { updatedAt: 'desc' }, skip: (page - 1) * pageSize, take: pageSize }),
      this.prisma.shopOrder.count({ where }),
      ...keys.map((k) => this.prisma.shopOrder.count({ where: { AND: [base, RESULT_WHERE[k]] } })),
    ]);
    return {
      items: rows.map((o) => ({ ...this.summary(o, true), result: this.result(o), finishedAt: o.updatedAt, cancelReason: o.cancelReason })),
      counts: Object.fromEntries(keys.map((k, i) => [k, counts[i]])) as Record<SuperstoreResult, number>,
      total,
      page,
      pageSize,
    };
  }

  private result(o: OrderRow): SuperstoreResult {
    const paid = o.payments[0]?.status;
    if (paid === 'REFUNDED' || o.claims.some((c) => c.status === 'APPROVED')) return 'refunded';
    if (o.status !== 'CANCELLED') return 'success';
    return paid === 'PAID' ? 'cancelled' : 'failed';
  }

  /**
   * Stickers to print and stick on each bag: MC Mart's contact, when and where it goes, and what is
   * in it. Paid orders only (unpaid ones aren't bought or packed); one order, or a day (and slot).
   */
  async labels(q: { day?: string; slotId?: string; number?: string }) {
    const settings = await this.core.settings();
    if (!q.number && !q.day) throw new BadRequestException({ code: 'DAY_REQUIRED', message: 'Choose a delivery day' });
    const rows = await this.prisma.shopOrder.findMany({
      where: {
        deletedAt: null,
        status: { in: ['CONFIRMED', 'PACKED', 'SHIPPED'] },
        ...(q.number
          ? { number: q.number, superstore: { isNot: null } }
          : { superstore: { date: dbDate(q.day!), ...(q.slotId && { slotId: q.slotId }) } }),
      },
      include: orderInclude,
      orderBy: { createdAt: 'asc' },
    });
    const labels = rows
      .map((o) => {
        const s = this.summary(o, true);
        return {
          ...s,
          orderNote: o.order.note,
          items: o.items.map((i) => ({
            name: i.name,
            quantity: i.quantity,
            packedQuantity: i.packedQuantity?.toNumber() ?? null,
            unit: i.product.unit,
            soldByWeight: i.product.soldByWeight,
            keepCold: i.product.keepCold,
            note: i.note,
            substituteName: i.substituteName,
            soldOut: i.packedQuantity?.isZero() ?? false,
          })),
        };
      })
      .sort((a, b) => a.delivery.slot.localeCompare(b.delivery.slot) || a.district.localeCompare(b.district));
    // Mark these as seen: they are being packed.
    const unseen = rows.filter((o) => o.shopSeenAt === null && o.status !== 'PENDING').map((o) => o.id);
    if (unseen.length) await this.prisma.shopOrder.updateMany({ where: { id: { in: unseen }, shopSeenAt: null }, data: { shopSeenAt: new Date() } });
    return {
      contact: { name: 'MC Mart', store: 'MC Superstore', phone: settings.phone ?? MC_MART_CONTACT.phone, whatsapp: MC_MART_CONTACT.phone },
      labels,
    };
  }

  private summary(o: OrderRow, cutoffPassed: boolean) {
    const d = o.superstore!;
    const address = o.order.shippingAddress as { recipientName?: string; phone?: string; village?: string | null; district?: string; line?: string; province?: string };
    const notHome = d.notHomeAt !== null && o.status === 'PACKED' && d.redeliveryPaidAt === null;
    return {
      number: o.number,
      status: o.status,
      stage: superstoreStage({ status: o.status, cutoffPassed, notHome }),
      /** Paid and not opened by anyone at MC Mart yet. */
      isNew: o.status === 'CONFIRMED' && o.shopSeenAt === null,
      payState: paymentState(o.status, o.order.slips[0]?.status),
      total: o.total.toNumber(),
      itemCount: o.items.length,
      cold: o.items.some((i) => i.product.keepCold),
      customer: o.order.customer,
      recipient: { name: address.recipientName ?? o.order.customer.name, phone: address.phone ?? o.order.customer.phone },
      address: [address.line, address.village, address.district].filter(Boolean).join(', '),
      district: d.district,
      delivery: {
        day: dayOf(d.date),
        slotId: d.slotId,
        slot: d.slotLabel,
        latitude: d.latitude.toNumber(),
        longitude: d.longitude.toNumber(),
        fee: d.fee.toNumber(),
        attempts: d.attempts,
        arrivingAt: d.arrivingAt,
        deliveredAt: d.deliveredAt,
        notHomeAt: d.notHomeAt,
        redeliveryFee: d.redeliveryFee?.toNumber() ?? null,
        redeliverySlipSent: d.redeliverySlipKey !== null,
        redeliveryPaidAt: d.redeliveryPaidAt,
        hasProof: d.proofKey !== null,
      },
      openClaims: o.claims.filter((c) => c.status === 'OPEN').length,
    };
  }

  private async find(number: string): Promise<OrderRow & { superstore: NonNullable<OrderRow['superstore']> }> {
    const shop = await this.core.shop();
    const o = await this.prisma.shopOrder.findFirst({ where: { number, shopId: shop.id }, include: orderInclude });
    if (!o?.superstore) throw new NotFoundException('Superstore order not found');
    return o as OrderRow & { superstore: NonNullable<OrderRow['superstore']> };
  }

  /** One order for packing and delivery: items with notes and choices, contact, history. */
  async order(number: string) {
    const [o, settings] = await Promise.all([this.find(number), this.core.settings()]);
    // Opening a paid order is MC Mart (the shop) seeing it: clears it from the "new" badge.
    if (o.shopSeenAt === null && o.status !== 'PENDING') {
      await this.prisma.shopOrder.updateMany({ where: { id: o.id, shopSeenAt: null }, data: { shopSeenAt: new Date() } });
    }
    const day = dayOf(o.superstore.date);
    return {
      ...this.summary(o, superstoreCutoff(settings, day) <= new Date()),
      orderNumber: o.order.number,
      note: o.order.note,
      subtotal: o.subtotal.toNumber(),
      /** Points the customer gets on confirming receipt (sold-out lines give none), and those already given. */
      rewardPoints: o.items.reduce((n, i) => n + (i.packedQuantity?.isZero() ? 0 : i.rewardPoints), 0),
      pointsEarned: o.pointsEarned,
      payment: o.payments[0] ? { status: o.payments[0].status, method: o.payments[0].method } : null,
      items: o.items.map((i) => ({
        id: i.id,
        name: i.name,
        quantity: i.quantity,
        unitPrice: i.unitPrice.toNumber(),
        lineTotal: i.lineTotal.toNumber(),
        unit: i.product.unit,
        soldByWeight: i.product.soldByWeight,
        keepCold: i.product.keepCold,
        imageUrl: i.product.images[0] ? this.media.publicUrl(i.product.images[0].key) : null,
        note: i.note,
        substitute: i.substitute,
        packedQuantity: i.packedQuantity?.toNumber() ?? null,
        rewardPoints: i.rewardPoints,
        substituteName: i.substituteName,
        refundAmount: i.refundAmount.toNumber(),
      })),
      claims: o.claims.map((c) => ({ id: c.id, itemIds: c.itemIds, reason: c.reason, photos: c.photoKeys.length, status: c.status, points: c.points, refundAmount: c.refundAmount?.toNumber() ?? null, decisionNote: c.decisionNote, createdAt: c.createdAt })),
      history: o.history.map((h) => ({ status: h.toStatus, actorType: h.actorType, note: h.note, createdAt: h.createdAt })),
      redeliveryFee: settings.redeliveryFee,
    };
  }

  private notify(tx: Prisma.TransactionClient, o: OrderRow, text: { lo: { title: string; body: string }; en: { title: string; body: string } }) {
    const image = o.items[0]?.product.images[0]?.key;
    return this.notifications.send(tx, o.order.customer.id, 'ORDER', text, { link: `/account/orders/${o.number}`, ...(image && { imageUrl: image }) });
  }

  /**
   * Packed: weighed items get their real weight, sold-out ones are replaced or refunded. Less
   * than ordered is given back as points; more is never charged.
   */
  async pack(admin: AdminUser, number: string, lines: PackLine[], ip?: string) {
    const o = await this.find(number);
    if (o.status !== 'CONFIRMED') throw new ConflictException({ code: 'INVALID_TRANSITION', message: 'Only paid orders waiting to be packed can be packed' });
    const byId = new Map(lines.map((l) => [l.id, l]));
    let refund = 0;
    const updates: { id: string; data: Prisma.OrderItemUpdateInput }[] = [];
    const notes: string[] = [];
    for (const i of o.items) {
      const l = byId.get(i.id);
      const unit = i.unitPrice.toNumber();
      let packed = i.quantity;
      let back = 0;
      let substituteName: string | null = null;
      if (l?.soldOut) {
        if (i.substitute && l.substituteName?.trim()) {
          substituteName = l.substituteName.trim().slice(0, 120);
          notes.push(`${i.name} → ${substituteName}`);
        } else {
          packed = 0;
          back = i.lineTotal.toNumber();
          notes.push(`${i.name}: sold out`);
        }
      } else if (i.product.soldByWeight && l?.packedQuantity !== undefined && l.packedQuantity >= 0 && l.packedQuantity < i.quantity) {
        packed = Math.round(l.packedQuantity * 1000) / 1000;
        back = Math.round(unit * (i.quantity - packed));
      }
      refund += back;
      updates.push({ id: i.id, data: { packedQuantity: packed, substituteName, ...(back > 0 && { refundAmount: { increment: back } }) } });
    }
    const points = await this.prisma.$transaction(async (tx) => {
      if (!(await moveOrder(tx, o.id, 'CONFIRMED', 'PACKED', {}, { actorType: 'ADMIN', actorId: admin.id, note: notes.join(' · ') || null }))) {
        throw new ConflictException({ code: 'INVALID_TRANSITION', message: 'This order just changed' });
      }
      for (const u of updates) await tx.orderItem.update({ where: { id: u.id }, data: u.data });
      const pts = await refundAsPoints(tx, { customerId: o.order.customer.id, orderId: o.order.id, kip: refund, note: `Superstore ${o.number}: weight / sold out` });
      await this.notify(tx, o, {
        lo: { title: `ແພັກຄຳສັ່ງຊື້ ${o.number} ແລ້ວ`, body: refund > 0 ? `ສ່ວນຕ່າງ ${formatMoney(refund, 'lo')} ຄືນເປັນ ${pts} ຄະແນນ.` : 'ສິນຄ້າສົດ ພ້ອມສົ່ງຕາມເວລາທີ່ທ່ານເລືອກ.' },
        en: { title: `Order ${o.number} is packed`, body: refund > 0 ? `${formatMoney(refund, 'en')} difference returned as ${pts} points.` : 'Fresh and ready to go out in your time slot.' },
      });
      return pts;
    });
    await this.audit.log({ adminId: admin.id, action: 'superstore.pack', entityType: 'ShopOrder', entityId: o.id, changes: { number, refund, points }, ip });
    return this.order(number);
  }

  async out(admin: AdminUser, number: string) {
    const [o, settings] = await Promise.all([this.find(number), this.core.settings()]);
    const d = o.superstore;
    if (o.status !== 'PACKED') throw new ConflictException({ code: 'INVALID_TRANSITION', message: 'Pack the order first' });
    if (d.notHomeAt && !d.redeliveryPaidAt) throw new ConflictException({ code: 'REDELIVERY_UNPAID', message: 'The redelivery fee has not been confirmed' });
    await this.prisma.$transaction(async (tx) => {
      await moveOrder(tx, o.id, 'PACKED', 'SHIPPED', { autoConfirmAt: new Date(Date.now() + AUTO_COMPLETE_MS) }, { actorType: 'ADMIN', actorId: admin.id, note: `Out for delivery ${d.slotLabel}` });
      await tx.superstoreDelivery.update({ where: { id: d.id }, data: { attempts: { increment: 1 }, arrivingAt: null } });
      await this.notify(tx, o, {
        lo: { title: `ກຳລັງສົ່ງ ${o.number}`, body: `ສິນຄ້າອອກຈາກຮ້ານແລ້ວ. ກະລຸນາລໍຖ້າຮັບ ${d.slotLabel}.${settings.phone ? ` ໂທ ${settings.phone}` : ''}` },
        en: { title: `${o.number} is on its way`, body: `Please be ready to receive it ${d.slotLabel}.${settings.phone ? ` Call ${settings.phone}` : ''}` },
      });
    });
    return this.order(number);
  }

  /** The driver is close: the customer gets a push with the number to call. */
  async arriving(admin: AdminUser, number: string, minutes: number) {
    const [o, settings] = await Promise.all([this.find(number), this.core.settings()]);
    if (o.status !== 'SHIPPED') throw new ConflictException({ code: 'INVALID_TRANSITION', message: 'The order is not out for delivery' });
    const m = Math.min(120, Math.max(1, Math.round(minutes)));
    await this.prisma.$transaction(async (tx) => {
      await tx.superstoreDelivery.update({ where: { id: o.superstore.id }, data: { arrivingAt: new Date() } });
      await tx.orderStatusHistory.create({ data: { shopOrderId: o.id, fromStatus: 'SHIPPED', toStatus: 'SHIPPED', actorType: 'ADMIN', actorId: admin.id, note: `Arriving in about ${m} min` } });
      await this.notify(tx, o, {
        lo: { title: `ຄົນສົ່ງຈະຮອດໃນ ${m} ນາທີ`, body: `ຄຳສັ່ງຊື້ ${o.number}. ກະລຸນາກຽມຮັບສິນຄ້າ.${settings.phone ? ` ໂທ ${settings.phone}` : ''}` },
        en: { title: `Driver arriving in about ${m} min`, body: `Order ${o.number}. Please be ready to receive it.${settings.phone ? ` Call ${settings.phone}` : ''}` },
      });
    });
    return this.order(number);
  }

  async delivered(admin: AdminUser, number: string, photo: Express.Multer.File | undefined) {
    const [o, settings] = await Promise.all([this.find(number), this.core.settings()]);
    if (o.status !== 'SHIPPED') throw new ConflictException({ code: 'INVALID_TRANSITION', message: 'The order is not out for delivery' });
    const proof = photo ? (await this.storeImage(photo, filePrefix(storageFolder.shopOrders(o.shopId), 'proof'))).key : null;
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      // It completes by itself once the freshness guarantee has run out.
      await moveOrder(tx, o.id, 'SHIPPED', 'DELIVERED', { autoConfirmAt: new Date(now.getTime() + settings.claimHours * 3_600_000) }, { actorType: 'ADMIN', actorId: admin.id, note: 'Delivered' });
      await tx.superstoreDelivery.update({ where: { id: o.superstore.id }, data: { deliveredAt: now, ...(proof && { proofKey: proof }) } });
      await this.notify(tx, o, {
        lo: { title: `ສົ່ງ ${o.number} ຮອດແລ້ວ`, body: `ຂອບໃຈທີ່ສັ່ງ MC Superstore! ຖ້າມີສິນຄ້າບໍ່ສົດ ແຈ້ງພ້ອມຮູບພາຍໃນ ${settings.claimHours} ຊົ່ວໂມງ.` },
        en: { title: `${o.number} delivered`, body: `Thanks for ordering from MC Superstore! If anything isn't fresh, report it with a photo within ${settings.claimHours} hours.` },
      });
    });
    return this.order(number);
  }

  /** Nobody was there: the order comes back, and the customer picks a new slot and pays the fee. */
  async notHome(admin: AdminUser, number: string) {
    const [o, settings] = await Promise.all([this.find(number), this.core.settings()]);
    if (o.status !== 'SHIPPED') throw new ConflictException({ code: 'INVALID_TRANSITION', message: 'The order is not out for delivery' });
    await this.prisma.$transaction(async (tx) => {
      await moveOrder(tx, o.id, 'SHIPPED', 'PACKED', { autoConfirmAt: null }, { actorType: 'ADMIN', actorId: admin.id, note: 'Customer not at home' });
      await tx.superstoreDelivery.update({
        where: { id: o.superstore.id },
        data: { notHomeAt: new Date(), redeliveryFee: settings.redeliveryFee, redeliverySlipKey: null, redeliveryPaidAt: null, arrivingAt: null },
      });
      await this.notify(tx, o, {
        lo: { title: `ບໍ່ມີຄົນຮັບ ${o.number}`, body: `ເລືອກເວລາສົ່ງໃໝ່ ແລະ ຈ່າຍຄ່າສົ່ງຄັ້ງທີສອງ ${formatMoney(settings.redeliveryFee, 'lo')}.` },
        en: { title: `Nobody was home for ${o.number}`, body: `Choose a new delivery time and pay the ${formatMoney(settings.redeliveryFee, 'en')} redelivery fee.` },
      });
    });
    return this.order(number);
  }

  /** The redelivery fee arrived (or MC Mart waives it); `approve: false` asks for a new slip. */
  async redeliveryPayment(admin: AdminUser, number: string, approve: boolean, ip?: string) {
    const o = await this.find(number);
    const d = o.superstore;
    if (!d.notHomeAt || d.redeliveryPaidAt || o.status !== 'PACKED') throw new ConflictException({ code: 'INVALID_TRANSITION', message: 'No redelivery fee is waiting' });
    await this.prisma.$transaction(async (tx) => {
      await tx.superstoreDelivery.update({ where: { id: d.id }, data: approve ? { redeliveryPaidAt: new Date() } : { redeliverySlipKey: null } });
      await tx.orderStatusHistory.create({ data: { shopOrderId: o.id, fromStatus: 'PACKED', toStatus: 'PACKED', actorType: 'ADMIN', actorId: admin.id, note: approve ? 'Redelivery fee confirmed' : 'Redelivery slip rejected' } });
      await this.notify(
        tx,
        o,
        approve
          ? { lo: { title: `ຢືນຢັນຄ່າສົ່ງແລ້ວ ${o.number}`, body: `ຈະສົ່ງໃໝ່ ${dayOf(d.date)} ${d.slotLabel}.` }, en: { title: `Redelivery confirmed for ${o.number}`, body: `We'll deliver on ${dayOf(d.date)}, ${d.slotLabel}.` } }
          : { lo: { title: `ກວດສະລິບບໍ່ຜ່ານ ${o.number}`, body: 'ກະລຸນາສົ່ງສະລິບຄ່າສົ່ງຄັ້ງທີສອງອີກຄັ້ງ.' }, en: { title: `Slip not accepted for ${o.number}`, body: 'Please send the redelivery fee slip again.' } },
      );
    });
    await this.audit.log({ adminId: admin.id, action: approve ? 'superstore.redelivery.approve' : 'superstore.redelivery.reject', entityType: 'ShopOrder', entityId: o.id, changes: { number }, ip });
    return this.order(number);
  }

  async redeliverySlip(number: string) {
    const o = await this.find(number);
    if (!o.superstore.redeliverySlipKey) throw new NotFoundException('No slip');
    return this.storage.get(o.superstore.redeliverySlipKey);
  }

  async proof(number: string) {
    const o = await this.find(number);
    if (!o.superstore.proofKey) throw new NotFoundException('No delivery photo');
    return this.storage.get(o.superstore.proofKey);
  }

  /** Cancelled by MC Mart (the customer called, nothing at the market…): paid ones go to Refunds. */
  async cancel(admin: AdminUser, number: string, rawReason: string, ip?: string) {
    const reason = rawReason.trim();
    if (!reason) throw new BadRequestException({ code: 'REASON_REQUIRED', message: 'Tell the customer why' });
    const o = await this.find(number);
    if (o.status !== 'CONFIRMED' && o.status !== 'PACKED') throw new ConflictException({ code: 'INVALID_TRANSITION', message: 'This order can no longer be cancelled here' });
    await this.prisma.$transaction(async (tx) => {
      if (!(await moveOrder(tx, o.id, o.status, 'CANCELLED', { cancelReason: reason }, { actorType: 'ADMIN', actorId: admin.id, note: reason }))) return;
      await returnPoints(tx, o.id);
      await this.notifications.notifyOrder(tx, { customerId: o.order.customer.id, number: o.number, shopName: 'MC Superstore' }, 'CANCELLED', reason);
      await this.notifications.toAdmins(
        tx,
        'REFUND',
        { lo: { title: `ຕ້ອງຄືນເງິນ ${o.number}`, body: `${formatMoney(o.total.toNumber(), 'lo')} · ${reason}` }, en: { title: `Refund due ${o.number}`, body: `${formatMoney(o.total.toNumber(), 'en')} · ${reason}` } },
        { link: '/refunds' },
      );
    });
    await this.audit.log({ adminId: admin.id, action: 'superstore.cancel', entityType: 'ShopOrder', entityId: o.id, changes: { number, reason }, ip });
    return this.order(number);
  }

  // ─── Freshness claims ───────────────────────────────────────────────────

  async claims(status: 'OPEN' | 'APPROVED' | 'REJECTED' | undefined, page: number, pageSize: number) {
    const where: Prisma.SuperstoreClaimWhereInput = status ? { status } : {};
    const [rows, total, open] = await Promise.all([
      this.prisma.superstoreClaim.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: { shopOrder: { select: { number: true, items: { select: { id: true, name: true, lineTotal: true, quantity: true } }, order: { select: { customer: { select: { id: true, name: true, phone: true } } } } } } },
      }),
      this.prisma.superstoreClaim.count({ where }),
      this.prisma.superstoreClaim.count({ where: { status: 'OPEN' } }),
    ]);
    return {
      items: rows.map((c) => ({
        id: c.id,
        number: c.shopOrder.number,
        customer: c.shopOrder.order.customer,
        items: c.shopOrder.items.filter((i) => c.itemIds.includes(i.id)).map((i) => ({ id: i.id, name: i.name, quantity: i.quantity, lineTotal: i.lineTotal.toNumber() })),
        reason: c.reason,
        photos: c.photoKeys.length,
        status: c.status,
        refundAmount: c.refundAmount?.toNumber() ?? null,
        points: c.points,
        decisionNote: c.decisionNote,
        createdAt: c.createdAt,
        decidedAt: c.decidedAt,
      })),
      page,
      pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
      open,
    };
  }

  async claimPhoto(id: string, index: number) {
    const c = await this.prisma.superstoreClaim.findUnique({ where: { id }, select: { photoKeys: true } });
    const key = c?.photoKeys[index];
    if (!key) throw new NotFoundException('Photo not found');
    return this.storage.get(key);
  }

  /** Approve (refund `amount` kip as points) or reject a freshness claim. */
  async decideClaim(admin: AdminUser, id: string, dto: { approve: boolean; amount?: number; note?: string | null }, ip?: string) {
    const c = await this.prisma.superstoreClaim.findUnique({
      where: { id },
      include: { shopOrder: { select: { number: true, order: { select: { id: true, customerId: true } }, items: { select: { id: true, lineTotal: true } } } } },
    });
    if (!c) throw new NotFoundException('Claim not found');
    if (c.status !== 'OPEN') throw new ConflictException({ code: 'ALREADY_DECIDED', message: 'This claim was already decided' });
    const max = c.shopOrder.items.filter((i) => c.itemIds.includes(i.id)).reduce((n, i) => n + i.lineTotal.toNumber(), 0);
    const amount = dto.approve ? Math.min(max, Math.max(0, Math.round(dto.amount ?? max))) : 0;
    if (dto.approve && amount <= 0) throw new BadRequestException({ code: 'AMOUNT_REQUIRED', message: 'Enter the amount to refund' });
    const note = dto.note?.trim() || null;
    if (!dto.approve && !note) throw new BadRequestException({ code: 'REASON_REQUIRED', message: 'Tell the customer why' });
    await this.prisma.$transaction(async (tx) => {
      const points = dto.approve ? await refundAsPoints(tx, { customerId: c.customerId, orderId: c.shopOrder.order.id, kip: amount, note: `Superstore ${c.shopOrder.number}: freshness guarantee` }) : null;
      await tx.superstoreClaim.update({ where: { id }, data: { status: dto.approve ? 'APPROVED' : 'REJECTED', refundAmount: dto.approve ? amount : null, points, decidedById: admin.id, decidedAt: new Date(), decisionNote: note } });
      await this.notifications.send(
        tx,
        c.customerId,
        'ORDER',
        dto.approve
          ? { lo: { title: `ຄືນ ${points} ຄະແນນແລ້ວ`, body: `ສິນຄ້າບໍ່ສົດໃນ ${c.shopOrder.number}: ຄືນ ${formatMoney(amount, 'lo')} ເປັນຄະແນນ.` }, en: { title: `${points} points returned`, body: `For the item that wasn't fresh in ${c.shopOrder.number}: ${formatMoney(amount, 'en')} back as points.` } }
          : { lo: { title: `ແຈ້ງສິນຄ້າບໍ່ສົດ ${c.shopOrder.number}`, body: note ?? '' }, en: { title: `Freshness report for ${c.shopOrder.number}`, body: note ?? '' } },
        { link: `/account/orders/${c.shopOrder.number}` },
      );
    });
    await this.audit.log({ adminId: admin.id, action: dto.approve ? 'superstore.claim.approve' : 'superstore.claim.reject', entityType: 'SuperstoreClaim', entityId: id, changes: { amount }, ip });
    return this.claims('OPEN', 1, 20);
  }

  // ─── Weekly baskets (read-only) ─────────────────────────────────────────

  async subscriptions(page: number, pageSize: number) {
    const [rows, total, settings] = await Promise.all([
      this.prisma.superstoreSubscription.findMany({ orderBy: { createdAt: 'desc' }, skip: (page - 1) * pageSize, take: pageSize, include: { customer: { select: { id: true, name: true, phone: true } } } }),
      this.prisma.superstoreSubscription.count(),
      this.core.settings(),
    ]);
    return {
      items: rows.map((s) => {
        const slot = settings.slots.find((x) => x.id === s.slotId);
        return { id: s.id, customer: s.customer, weekday: s.weekday, slot: slot ? `${slot.start}–${slot.end}` : s.slotId, isActive: s.isActive, itemCount: parseSuperstoreItems(s.items, SUPERSTORE_RULES.subscriptionMaxItems).length, createdAt: s.createdAt };
      }),
      page,
      pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    };
  }
}
