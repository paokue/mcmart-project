import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { bulkUnitPrice, commissionOf, MAX_CART_QUANTITY, tierFor, type Commission, type DepositType, type GuaranteeUnit, type PriceTier } from '@talad/shared';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { MediaService } from '../media/media.service.js';
import { readPriceTiers } from '../catalog/products/price-tiers.js';
import { flashPrice, FlashSalePricingService, type FlashDiscount } from '../promotions/flash-sale-pricing.service.js';

const MAX_LINES = 100;

type CommissionColumns = { commissionRate: Prisma.Decimal | null; commissionFixed: Prisma.Decimal | null };

/** The first level (most specific first) that sets a commission (§2.3). */
export function resolveCommission(levels: CommissionColumns[]): Commission | null {
  // Product → its category → the parent category → the shop.
  for (const l of levels) {
    const c = commissionOf(l.commissionRate?.toNumber(), l.commissionFixed?.toNumber());
    if (c) return c;
  }
  return null;
}

const lineInclude = {
  product: {
    select: {
      id: true,
      slug: true,
      name: true,
      sku: true,
      price: true,
      compareAtPrice: true,
      priceTiers: true,
      guaranteeDuration: true,
      guaranteeUnit: true,
      guaranteeTerms: true,
      depositType: true,
      depositValue: true,
      stock: true,
      status: true,
      images: { orderBy: { sortOrder: 'asc' }, take: 1, select: { key: true } },
      commissionRate: true,
      commissionFixed: true,
      category: { select: { commissionRate: true, commissionFixed: true, parent: { select: { commissionRate: true, commissionFixed: true } } } },
      shop: {
        select: {
          id: true,
          slug: true,
          name: true,
          status: true,
          ownerId: true,
          isSuperstore: true,
          commissionRate: true,
          commissionFixed: true,
          paymentWindowHrs: true,
        },
      },
      _count: { select: { variants: true } },
    },
  },
  variant: { select: { id: true, sku: true, attributes: true, price: true, stock: true } },
} satisfies Prisma.CartItemInclude;

type CartRow = Prisma.CartItemGetPayload<{ include: typeof lineInclude }>;

export interface CartLine {
  id: string;
  productId: string;
  productSlug: string;
  variantId: string | null;
  name: string;
  variantLabel: string | null;
  sku: string;
  imageUrl: string | null;
  unitPrice: number;
  /** Before a running flash sale (equal to `unitPrice` otherwise); already the bulk price. */
  regularPrice: number;
  /** One unit's price, before bulk pricing and flash sales. */
  basePrice: number;
  /** The bulk price reached: units of the product in this cart (all options together) and the tier. */
  bulk: { quantity: number; minQuantity: number } | null;
  /** The next bulk price, to tell the buyer how many more to add; null at the top or without tiers. */
  nextBulk: { minQuantity: number; unitPrice: number; more: number } | null;
  compareAtPrice: number | null;
  quantity: number;
  stock: number;
  /** False when the product was unpublished, the shop suspended, it sold out, the shop blocked this buyer — or it is the buyer's own. */
  available: boolean;
  /** The buyer owns this product's shop (shops can't buy from themselves). */
  ownShop: boolean;
  lineTotal: number;
  /** `superstore`: MC Superstore, checked out on its own (minimum order, delivery slot). */
  shop: { id: string; slug: string; name: string; superstore: boolean };
  /** Checkout-only details, not sent to clients. */
  /** `commission`: the product's own (approved), else its category's, else the shop's; null = platform default. */
  internal: {
    /** What `priceLines` needs: the product's own price, its bulk tiers and any flash sale. */
    pricing: { productPrice: number; compareAtPrice: number | null; tiers: PriceTier[]; flashPercent: number | null };
    commission: Commission | null;
    paymentWindowHrs: number;
    /** The period the shop entered. */
    guarantee: { duration: number; unit: GuaranteeUnit; terms: string | null } | null;
    deposit: { type: DepositType; value: number } | null;
  };
}

export interface CartShopGroup {
  shop: { id: string; slug: string; name: string; superstore: boolean };
  items: Omit<CartLine, 'internal' | 'shop'>[];
  subtotal: number;
}

/** Multi-shop cart (§4.4). Lines are stored per product/variant; prices are always current. */
@Injectable()
export class CartService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly media: MediaService,
    private readonly flash: FlashSalePricingService,
  ) {}

  /** Cart lines for the customer (optionally only `ids`), newest first. */
  async lines(customerId: string, ids?: string[]): Promise<CartLine[]> {
    const rows = await this.prisma.cartItem.findMany({
      where: { customerId, ...(ids && { id: { in: ids } }) },
      include: lineInclude,
      orderBy: { createdAt: 'desc' },
    });
    // Running flash sales set the price; shops can block abusive buyers (§3.5).
    const [discounts, blocks] = await Promise.all([
      this.flash.discounts(rows.map((r) => r.productId)),
      this.prisma.shopCustomerNote.findMany({
        where: { customerId, blacklisted: true, shopId: { in: [...new Set(rows.map((r) => r.product.shop.id))] } },
        select: { shopId: true },
      }),
    ]);
    const blocked = new Set(blocks.map((b) => b.shopId));
    return priceLines(rows.map((r) => this.toLine(r, customerId, discounts.get(r.productId), blocked.has(r.product.shop.id))));
  }

  /**
   * Lines for items that aren't in the cart — an order card in a chat — priced and checked
   * exactly like cart lines. Ids are `chat-0`, `chat-1`… (the items' positions).
   */
  async virtualLines(customerId: string, items: VirtualItem[]): Promise<CartLine[]> {
    const products = new Map(
      (await this.prisma.product.findMany({ where: { id: { in: items.map((i) => i.productId) } }, select: lineInclude.product.select })).map((p) => [p.id, p]),
    );
    const variantIds = items.flatMap((i) => (i.variantId ? [i.variantId] : []));
    const variants = new Map(
      (await this.prisma.productVariant.findMany({ where: { id: { in: variantIds } }, select: { ...lineInclude.variant.select, productId: true } })).map((v) => [v.id, v]),
    );
    const shopIds = [...new Set([...products.values()].map((p) => p.shop.id))];
    const [discounts, blocks] = await Promise.all([
      this.flash.discounts([...products.keys()]),
      this.prisma.shopCustomerNote.findMany({ where: { customerId, blacklisted: true, shopId: { in: shopIds } }, select: { shopId: true } }),
    ]);
    const blocked = new Set(blocks.map((b) => b.shopId));
    return priceLines(items.flatMap((item, i) => {
      const product = products.get(item.productId);
      if (!product) return [];
      const v = item.variantId ? variants.get(item.variantId) : undefined;
      const variant = v && v.productId === product.id ? { id: v.id, sku: v.sku, attributes: v.attributes, price: v.price, stock: v.stock } : null;
      const row = { id: `chat-${i}`, customerId, productId: product.id, variantId: variant?.id ?? null, quantity: item.quantity, product, variant } as unknown as CartRow;
      return [this.toLine(row, customerId, discounts.get(product.id), blocked.has(product.shop.id))];
    }));
  }

  /** The cart by shop; `count` is the badge number, the same as count(): lines, not units. */
  async view(customerId: string) {
    const lines = await this.lines(customerId);
    return { shops: groupByShop(lines), count: lines.filter((l) => !l.shop.superstore).length };
  }

  /**
   * Header badge: distinct items in the cart (each product/variant once), not units. MC
   * Superstore's items aren't counted: they have their own basket on the Superstore page.
   */
  async count(customerId: string) {
    return { count: await this.prisma.cartItem.count({ where: { customerId, product: { shop: { isSuperstore: false } } } }) };
  }

  async add(customerId: string, productId: string, variantId: string | undefined, quantity: number) {
    const product = await this.prisma.product.findFirst({
      where: { id: productId, status: 'PUBLISHED', shop: { status: 'APPROVED' } },
      select: { stock: true, shop: { select: { id: true, ownerId: true } }, variants: { select: { id: true, stock: true } } },
    });
    if (!product) throw new NotFoundException({ code: 'PRODUCT_UNAVAILABLE', message: 'Product not available' });
    // Shop owners shop as customers too, but never from their own shop (fake sales/ratings).
    if (product.shop.ownerId === customerId) {
      throw new ForbiddenException({ code: 'OWN_PRODUCT', message: "You can't buy from your own shop" });
    }
    const note = await this.prisma.shopCustomerNote.findUnique({
      where: { shopId_customerId: { shopId: product.shop.id, customerId } },
      select: { blacklisted: true },
    });
    if (note?.blacklisted) {
      throw new ForbiddenException({ code: 'SHOP_BLOCKED', message: 'This shop is not accepting orders from your account' });
    }

    let stock = product.stock;
    if (product.variants.length) {
      const variant = product.variants.find((v) => v.id === variantId);
      if (!variant) throw new BadRequestException({ code: 'OPTION_REQUIRED', message: 'Choose an option' });
      stock = variant.stock;
    } else if (variantId) {
      throw new BadRequestException({ code: 'OPTION_REQUIRED', message: 'Unknown option' });
    }
    if (stock < 1) throw new ConflictException({ code: 'OUT_OF_STOCK', message: 'Out of stock' });

    const limit = Math.min(stock, MAX_CART_QUANTITY);
    // Look up manually: a NULL variantId never collides in the unique index.
    const existing = await this.prisma.cartItem.findFirst({
      where: { customerId, productId, variantId: variantId ?? null },
    });
    const item = existing
      ? await this.prisma.cartItem.update({
          where: { id: existing.id },
          data: { quantity: Math.min(existing.quantity + quantity, limit) },
        })
      : await this.createLine(customerId, productId, variantId, Math.min(quantity, limit));

    return { itemId: item.id, ...(await this.count(customerId)) };
  }

  async setQuantity(customerId: string, id: string, quantity: number) {
    const line = (await this.lines(customerId, [id]))[0];
    if (!line) throw new NotFoundException('Cart item not found');
    if (quantity === 0) return this.remove(customerId, id);
    await this.prisma.cartItem.update({
      where: { id },
      data: { quantity: Math.max(1, Math.min(quantity, line.stock, MAX_CART_QUANTITY)) },
    });
    return this.count(customerId);
  }

  async remove(customerId: string, id: string) {
    await this.prisma.cartItem.deleteMany({ where: { id, customerId } });
    return this.count(customerId);
  }

  private async createLine(customerId: string, productId: string, variantId: string | undefined, quantity: number) {
    const lines = await this.prisma.cartItem.count({ where: { customerId } });
    if (lines >= MAX_LINES) throw new BadRequestException({ code: 'CART_FULL', message: 'Cart is full' });
    return this.prisma.cartItem.create({ data: { customerId, productId, variantId: variantId ?? null, quantity } });
  }

  /** One line at its single-unit price; `priceLines` then applies bulk prices across the lines. */
  private toLine(r: CartRow, customerId: string, flash?: FlashDiscount, blocked = false): CartLine {
    const { product, variant } = r;
    const regular = (variant?.price ?? product.price).toNumber();
    const unitPrice = flash ? flashPrice(regular, flash.percent) : regular;
    const stock = variant ? variant.stock : product.stock;
    const attributes = variant?.attributes as Record<string, string> | undefined;
    const needsVariant = product._count.variants > 0 && !variant;
    const ownShop = product.shop.ownerId === customerId;
    return {
      id: r.id,
      productId: product.id,
      productSlug: product.slug,
      variantId: variant?.id ?? null,
      name: product.name,
      variantLabel: attributes ? Object.values(attributes).join(' / ') : null,
      sku: variant?.sku ?? product.sku,
      imageUrl: product.images[0] ? this.media.publicUrl(product.images[0].key) : null,
      unitPrice,
      regularPrice: regular,
      basePrice: regular,
      bulk: null,
      nextBulk: null,
      compareAtPrice: flash ? Math.max(product.compareAtPrice?.toNumber() ?? 0, regular) : (product.compareAtPrice?.toNumber() ?? null),
      quantity: r.quantity,
      stock,
      available:
        product.status === 'PUBLISHED' &&
        product.shop.status === 'APPROVED' &&
        stock > 0 &&
        !needsVariant &&
        !ownShop &&
        !blocked,
      ownShop,
      lineTotal: unitPrice * r.quantity,
      shop: { id: product.shop.id, slug: product.shop.slug, name: product.shop.name, superstore: product.shop.isSuperstore },
      internal: {
        pricing: {
          productPrice: product.price.toNumber(),
          compareAtPrice: product.compareAtPrice?.toNumber() ?? null,
          tiers: readPriceTiers(product.priceTiers),
          flashPercent: flash?.percent ?? null,
        },
        commission: resolveCommission([product, product.category, ...(product.category.parent ? [product.category.parent] : []), product.shop]),
        paymentWindowHrs: product.shop.paymentWindowHrs,
        guarantee: product.guaranteeDuration && product.guaranteeUnit ? { duration: product.guaranteeDuration, unit: product.guaranteeUnit, terms: product.guaranteeTerms } : null,
        deposit: product.depositType && product.depositValue ? { type: product.depositType, value: product.depositValue.toNumber() } : null,
      },
    };
  }
}

/**
 * Bulk prices (§3.3): every option of a product counts towards its tiers, so 5 red and 5 blue
 * shirts reach the "from 10" price. Only lines that can be bought count. A running flash sale
 * then takes its percent off the bulk price.
 */
export function priceLines(lines: CartLine[]): CartLine[] {
  const units = new Map<string, number>();
  for (const l of lines) if (l.available) units.set(l.productId, (units.get(l.productId) ?? 0) + l.quantity);
  return lines.map((l) => {
    const { productPrice, compareAtPrice, tiers, flashPercent } = l.internal.pricing;
    if (!tiers.length) return l;
    const quantity = units.get(l.productId) ?? l.quantity;
    const tier = tierFor(tiers, quantity);
    const sale = (price: number) => (flashPercent === null ? price : flashPrice(price, flashPercent));
    const regular = bulkUnitPrice(productPrice, l.basePrice, tiers, quantity);
    const unitPrice = sale(regular);
    const next = tiers.find((t) => t.minQuantity > quantity);
    return {
      ...l,
      unitPrice,
      regularPrice: regular,
      compareAtPrice: flashPercent === null ? compareAtPrice : Math.max(compareAtPrice ?? 0, regular),
      bulk: tier ? { quantity, minQuantity: tier.minQuantity } : null,
      nextBulk: next
        ? { minQuantity: next.minQuantity, unitPrice: sale(bulkUnitPrice(productPrice, l.basePrice, tiers, next.minQuantity)), more: next.minQuantity - quantity }
        : null,
      lineTotal: unitPrice * l.quantity,
    };
  });
}

/** An item outside the cart (an order card in a chat). */
export interface VirtualItem {
  productId: string;
  variantId: string | null;
  quantity: number;
}

/** Groups lines by shop (in first-seen order) and totals the available ones. */
export function groupByShop(lines: CartLine[]): CartShopGroup[] {
  const groups = new Map<string, CartShopGroup>();
  for (const { internal: _internal, shop, ...item } of lines) {
    const group = groups.get(shop.id) ?? { shop, items: [], subtotal: 0 };
    group.items.push(item);
    if (item.available) group.subtotal += item.lineTotal;
    groups.set(shop.id, group);
  }
  return [...groups.values()];
}
