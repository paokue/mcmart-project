import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { addLaoDays, formatMoney, groupPrice, laoDay, laoTime, laoWeekday, nextSuperstoreDay, parseGroupTiers, superstoreCutoff, type SuperstoreSettings } from '@talad/shared';
import type { Env } from '../../config/env.validation.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { dayOf, dbDate, refundAsPoints, SuperstoreCore } from './superstore-core.service.js';
import { SuperstoreService } from './superstore.service.js';

const EVERY = 5 * 60_000;
const REMINDED_KEY = 'superstore.remindedDay';

/**
 * Superstore's clock: after each cut-off, group prices are settled (everyone gets the lowest
 * price reached, the difference back as points); every afternoon, recent customers are reminded
 * to order for tomorrow; and the day before a weekly basket, its owner is reminded.
 */
@Injectable()
export class SuperstoreJobsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SuperstoreJobsService.name);
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly core: SuperstoreCore,
    private readonly store: SuperstoreService,
    private readonly notifications: NotificationsService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  onModuleInit() {
    if (this.config.get('NODE_ENV', { infer: true }) === 'test') return;
    this.timer = setInterval(() => void this.tick(), EVERY);
    this.timer.unref();
    void this.tick();
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  async tick(now = new Date()) {
    if (this.running) return;
    this.running = true;
    try {
      const settings = await this.core.settings();
      await this.settleGroupPrices(settings, now);
      await this.remindToOrder(settings, now);
      await this.remindWeekly(settings, now);
    } catch (e) {
      this.logger.error(`Superstore jobs failed: ${(e as Error).message}`);
    } finally {
      this.running = false;
    }
  }

  /** After the cut-off: each paid order pays the group price its day reached; the rest comes back as points. */
  async settleGroupPrices(settings: SuperstoreSettings, now: Date): Promise<number> {
    const due = await this.prisma.superstoreDelivery.findMany({
      where: { groupSettledAt: null, date: { lte: dbDate(addLaoDays(laoDay(now), 1)) }, shopOrder: { status: { notIn: ['PENDING', 'CANCELLED'] }, deletedAt: null } },
      select: { id: true, date: true },
    });
    const days = [...new Set(due.map((d) => dayOf(d.date)))].filter((day) => superstoreCutoff(settings, day) <= now);
    let refunded = 0;
    for (const day of days) {
      const totals = await this.store.dayTotals(day);
      const ids = due.filter((d) => dayOf(d.date) === day).map((d) => d.id);
      const deliveries = await this.prisma.superstoreDelivery.findMany({
        where: { id: { in: ids }, groupSettledAt: null },
        select: {
          id: true,
          shopOrder: {
            select: {
              number: true,
              order: { select: { id: true, customerId: true } },
              items: { select: { id: true, productId: true, unitPrice: true, quantity: true, product: { select: { groupTiers: true } } } },
            },
          },
        },
      });
      for (const d of deliveries) {
        await this.prisma.$transaction(async (tx) => {
          let kip = 0;
          for (const i of d.shopOrder.items) {
            const tiers = parseGroupTiers(i.product.groupTiers);
            if (!tiers.length) continue;
            const paid = i.unitPrice.toNumber();
            const back = Math.round((paid - groupPrice(tiers, paid, totals.get(i.productId) ?? 0)) * i.quantity);
            if (back <= 0) continue;
            kip += back;
            await tx.orderItem.update({ where: { id: i.id }, data: { refundAmount: { increment: back } } });
          }
          await tx.superstoreDelivery.update({ where: { id: d.id }, data: { groupSettledAt: now } });
          if (!kip) return;
          const points = await refundAsPoints(tx, { customerId: d.shopOrder.order.customerId, orderId: d.shopOrder.order.id, kip, note: `Superstore ${d.shopOrder.number}: group price` });
          await this.notifications.send(
            tx,
            d.shopOrder.order.customerId,
            'ORDER',
            {
              lo: { title: 'ລາຄາກຸ່ມຖືກລົງແລ້ວ 🎉', body: `ທຸກຄົນສັ່ງຫຼາຍ ລາຄາຈຶ່ງຖືກລົງ. ຄືນ ${formatMoney(kip, 'lo')} ເປັນ ${points} ຄະແນນ (${d.shopOrder.number}).` },
              en: { title: 'The group price dropped 🎉', body: `Everyone ordered more, so the price fell. ${formatMoney(kip, 'en')} back as ${points} points (${d.shopOrder.number}).` },
            },
            { link: `/account/orders/${d.shopOrder.number}` },
          );
          refunded++;
        });
      }
    }
    if (refunded) this.logger.log(`Superstore: group prices refunded on ${refunded} orders`);
    return refunded;
  }

  /** Once a day at `reminderTime`: recent customers without an order for the next day hear how long is left. */
  async remindToOrder(settings: SuperstoreSettings, now: Date): Promise<number> {
    if (!settings.enabled || !settings.reminderTime) return 0;
    const today = laoDay(now);
    if (now < laoTime(today, settings.reminderTime)) return 0;
    const next = nextSuperstoreDay(settings, now);
    // Only while orders for tomorrow are still open.
    if (!next || next.day !== addLaoDays(today, 1)) return 0;
    const done = await this.prisma.setting.findUnique({ where: { key: REMINDED_KEY } });
    if (done?.value === today) return 0;
    await this.prisma.setting.upsert({ where: { key: REMINDED_KEY }, create: { key: REMINDED_KEY, value: today }, update: { value: today } });
    const shop = await this.core.shop();
    const since = new Date(now.getTime() - 60 * 86_400_000);
    const customers = await this.prisma.customer.findMany({
      where: {
        isActive: true,
        promoNotifications: true,
        orders: { some: { createdAt: { gte: since }, shopOrders: { some: { shopId: shop.id, status: { not: 'CANCELLED' } } } } },
        NOT: { orders: { some: { shopOrders: { some: { shopId: shop.id, status: { not: 'CANCELLED' }, superstore: { date: dbDate(next.day) } } } } } },
      },
      select: { id: true },
      take: 5000,
    });
    const hours = Math.max(1, Math.round((next.cutoffAt.getTime() - now.getTime()) / 3_600_000));
    for (const c of customers) {
      await this.notifications.send(
        this.prisma,
        c.id,
        'PROMOTION',
        {
          lo: { title: '🥬 ສັ່ງມື້ນີ້ ຮັບສົດມື້ອື່ນ', body: `ເຫຼືອອີກ ${hours} ຊົ່ວໂມງ (ກ່ອນ ${settings.cutoff}) ເພື່ອສັ່ງ MC Superstore ສຳລັບມື້ອື່ນ.` },
          en: { title: '🥬 Order today, fresh tomorrow', body: `${hours} hour${hours === 1 ? '' : 's'} left (until ${settings.cutoff}) to order from MC Superstore for tomorrow.` },
        },
        { link: '/superstore' },
      );
    }
    return customers.length;
  }

  /** The day before a weekly basket's delivery day (before the cut-off): "your basket is ready, tap to order". */
  async remindWeekly(settings: SuperstoreSettings, now: Date): Promise<number> {
    // Not in the middle of the night.
    if (!settings.enabled || now < laoTime(laoDay(now), '08:00')) return 0;
    const next = nextSuperstoreDay(settings, now);
    if (!next) return 0;
    const subs = await this.prisma.superstoreSubscription.findMany({
      where: { isActive: true, weekday: laoWeekday(next.day), OR: [{ remindedFor: null }, { remindedFor: { lt: dbDate(next.day) } }] },
      select: { id: true, customerId: true },
      take: 2000,
    });
    for (const s of subs) {
      await this.prisma.$transaction(async (tx) => {
        await tx.superstoreSubscription.update({ where: { id: s.id }, data: { remindedFor: dbDate(next.day) } });
        await this.notifications.send(
          tx,
          s.customerId,
          'ORDER',
          {
            lo: { title: '🧺 ກະຕ່າປະຈຳອາທິດຂອງທ່ານ', body: `ກົດເພື່ອສັ່ງສຳລັບ ${next.day} (ກ່ອນ ${settings.cutoff} ມື້ນີ້).` },
            en: { title: '🧺 Your weekly basket', body: `Tap to order it for ${next.day} (before ${settings.cutoff}).` },
          },
          { link: `/superstore?weekly=${s.id}` },
        );
      });
    }
    return subs.length;
  }
}
