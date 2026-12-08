import { Injectable } from '@nestjs/common';
import { parseSuperstoreSettings, SUPERSTORE_DEFAULTS, type SuperstoreSettings } from '@talad/shared';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { pointRules } from '../orders/order-transitions.js';

export const SETTINGS_KEY = 'superstore';
/** Kept until a real number is set in the Superstore settings (shops need a unique phone). */
const PLACEHOLDER_PHONE = '+8569999999999';

export type Db = PrismaService | Prisma.TransactionClient;

/** The Superstore shop row and its settings: shared by the customer, admin and job services. */
@Injectable()
export class SuperstoreCore {
  private shopId: string | null = null;

  constructor(private readonly prisma: PrismaService) {}

  async settings(db: Db = this.prisma): Promise<SuperstoreSettings> {
    const row = await db.setting.findUnique({ where: { key: SETTINGS_KEY } });
    return row ? parseSuperstoreSettings(row.value) : SUPERSTORE_DEFAULTS;
  }

  async saveSettings(value: SuperstoreSettings): Promise<SuperstoreSettings> {
    const clean = parseSuperstoreSettings(value);
    await this.prisma.setting.upsert({ where: { key: SETTINGS_KEY }, create: { key: SETTINGS_KEY, value: clean as object }, update: { value: clean as object } });
    if (clean.phone) {
      const shop = await this.shop();
      const taken = await this.prisma.shop.findFirst({ where: { phone: clean.phone, id: { not: shop.id } }, select: { id: true } });
      if (!taken) await this.prisma.shop.update({ where: { id: shop.id }, data: { phone: clean.phone } });
    }
    return clean;
  }

  /**
   * MC Superstore's shop: made the first time it's needed. It has no owner (no Seller Center);
   * MC Mart runs it from the admin console, so it's approved and never takes cash on delivery.
   */
  async shop(): Promise<{ id: string; slug: string; name: string }> {
    const select = { id: true, slug: true, name: true } as const;
    if (this.shopId) {
      const cached = await this.prisma.shop.findUnique({ where: { id: this.shopId }, select });
      if (cached) return cached;
    }
    const found =
      (await this.prisma.shop.findFirst({ where: { isSuperstore: true }, select })) ??
      (await this.prisma.shop.create({
        data: {
          slug: 'mc-superstore',
          name: 'MC Superstore',
          ownerName: 'MC Mart',
          phone: PLACEHOLDER_PHONE,
          status: 'APPROVED',
          isSuperstore: true,
          verifiedAt: new Date(),
          description: 'ຜັກ, ຊີ້ນ, ອາຫານແຊ່ແຂງ, ເຂົ້າ, ເຄື່ອງປຸງ ແລະ ເຄື່ອງໃຊ້ໃນເຮືອນ. ສັ່ງມື້ນີ້ ຮັບສົດມື້ອື່ນ.',
          commissionRate: 0,
        },
        select,
      }));
    this.shopId = found.id;
    return found;
  }

}

/**
 * Gives kip back to a customer as loyalty points (less weight than ordered, a sold-out item, a
 * group price reached, a bad item): one point per `redeemValue` kip, rounded up in their favour.
 */
export async function refundAsPoints(
  tx: Prisma.TransactionClient,
  r: { customerId: string; orderId: string; kip: number; note: string },
): Promise<number> {
  if (r.kip <= 0) return 0;
  const rules = await pointRules(tx);
  const value = rules.redeemValue && rules.redeemValue > 0 ? rules.redeemValue : 1;
  const points = Math.ceil(r.kip / value);
  await tx.pointTransaction.create({
    data: {
      customerId: r.customerId,
      type: 'ADJUST',
      points,
      orderId: r.orderId,
      note: r.note,
      expiresAt: rules.expiryDays ? new Date(Date.now() + rules.expiryDays * 86_400_000) : null,
    },
  });
  await tx.customer.update({ where: { id: r.customerId }, data: { pointsBalance: { increment: points } } });
  return points;
}

/** A `@db.Date` column value for "YYYY-MM-DD". */
export const dbDate = (day: string) => new Date(`${day}T00:00:00Z`);
export const dayOf = (d: Date) => d.toISOString().slice(0, 10);
