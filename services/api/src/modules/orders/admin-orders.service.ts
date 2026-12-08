import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { NOT_COLLECTED_REASON, RETURN_RULES, SHOP_PROFILE_RULES, sellerLink } from '@talad/shared';
import { randomUUID } from 'node:crypto';
import type { AdminUser, DisputeStatus, PayoutStatus, Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import { detectImage } from '../media/image-type.js';
import { filePrefix, storageFolder } from '../media/storage-keys.js';
import { StorageService } from '../media/storage.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { evidenceKind } from './order-returns.service.js';
import { addSold, markCodPaid, moveOrder, removeSold, restoreStock, returnPoints, revokeEarnedPoints, settleableOrders } from './order-transitions.js';
import { shopNet } from './checkout-pricing.js';
import { settleDeposit } from './order-deposits.service.js';
import { paymentOf } from './payment-slips.service.js';

export type DisputeDecision = 'review' | 'refund' | 'reject';
export type PayoutAction = 'paid' | 'failed';

const num = (d: Prisma.Decimal | null | undefined) => d?.toNumber() ?? 0;
const pages = (total: number, pageSize: number) => Math.max(1, Math.ceil(total / pageSize));

/** Disputes & refunds (§2.10) and shop payouts (§2.3) for the admin console. */
@Injectable()
export class AdminOrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly storage: StorageService,
  ) {}

  // ─── Disputes ──────────────────────────────────────────────────────────────

  async disputes(filter: { status?: DisputeStatus; page: number; pageSize: number }) {
    const where: Prisma.DisputeWhereInput = filter.status ? { status: filter.status } : {};
    const [rows, total, byStatus] = await Promise.all([
      this.prisma.dispute.findMany({
        where,
        orderBy: [{ createdAt: filter.status === 'OPEN' ? 'asc' : 'desc' }],
        skip: (filter.page - 1) * filter.pageSize,
        take: filter.pageSize,
        include: {
          shopOrder: {
            select: {
              number: true,
              status: true,
              total: true,
              depositAmount: true,
              depositStatus: true,
              pointsEarned: true,
              shop: { select: { id: true, name: true } },
              order: { select: { customer: { select: { id: true, name: true, phone: true } } } },
              payments: { orderBy: { createdAt: 'desc' }, take: 1, select: { method: true } },
            },
          },
        },
      }),
      this.prisma.dispute.count({ where }),
      this.prisma.dispute.groupBy({ by: ['status'], _count: { _all: true } }),
    ]);
    return {
      items: rows.map((d) => ({
        id: d.id,
        status: d.status,
        raisedBy: d.raisedBy,
        reason: d.reason,
        details: d.details,
        evidence: d.evidenceKeys.map((key, index) => ({ index, kind: evidenceKind(key) })),
        refundAmount: d.refundAmount?.toNumber() ?? null,
        resolution: d.resolution,
        resolvedAt: d.resolvedAt,
        createdAt: d.createdAt,
        order: {
          number: d.shopOrder.number,
          status: d.shopOrder.status,
          total: num(d.shopOrder.total),
          shop: d.shopOrder.shop,
          customer: d.shopOrder.order.customer,
          paymentMethod: d.shopOrder.payments[0]?.method ?? null,
          pointsEarned: d.shopOrder.pointsEarned,
          deposit: d.shopOrder.depositStatus && { amount: num(d.shopOrder.depositAmount), status: d.shopOrder.depositStatus },
        },
      })),
      page: filter.page,
      pageSize: filter.pageSize,
      total,
      totalPages: pages(total, filter.pageSize),
      counts: Object.fromEntries(byStatus.map((g) => [g.status, g._count._all])),
    };
  }

  /**
   * review → in review; refund → order cancelled and refunded (stock back), so no commission;
   * reject → the return is closed and the order completes (and counts for commission).
   */
  async decideDispute(admin: AdminUser, id: string, decision: DisputeDecision, resolution: string | null, ip?: string) {
    const dispute = await this.prisma.dispute.findUnique({
      where: { id },
      include: {
        shopOrder: {
          include: {
            payments: { orderBy: { createdAt: 'desc' }, take: 1 },
            shop: { select: { name: true, ownerId: true } },
            order: { select: { customerId: true, shopOrders: { select: { id: true } }, payments: { where: { shopOrderId: null }, take: 1 } } },
            items: { take: 1, select: { product: { select: { images: { orderBy: { sortOrder: 'asc' }, take: 1, select: { key: true } } } } } },
          },
        },
      },
    });
    if (!dispute) throw new NotFoundException('Dispute not found');
    const open = dispute.status === 'OPEN' || dispute.status === 'IN_REVIEW';
    if (!open || (decision === 'review' && dispute.status !== 'OPEN')) {
      throw new ConflictException({ code: 'INVALID_TRANSITION', message: 'This dispute is already handled' });
    }
    if (decision !== 'review' && !resolution) {
      throw new BadRequestException({ code: 'REASON_REQUIRED', message: 'Write the resolution for both sides' });
    }
    const so = dispute.shopOrder;
    const target = { customerId: so.order.customerId, number: so.number, shopName: so.shop.name, imageKey: so.items[0]?.product.images[0]?.key };
    const actor = { actorType: 'ADMIN' as const, actorId: admin.id };
    // Completed before the return was asked for: sold count and points were already applied.
    const wasCompleted = (await this.prisma.orderStatusHistory.count({ where: { shopOrderId: so.id, toStatus: 'COMPLETED' } })) > 0;
    // A shop's "never collected": no cash changed hands, whatever an automatic completion recorded.
    const neverPaid = dispute.reason === NOT_COLLECTED_REASON;

    await this.prisma.$transaction(async (tx) => {
      if (decision === 'review') {
        await tx.dispute.update({ where: { id }, data: { status: 'IN_REVIEW' } });
      } else if (decision === 'refund') {
        await tx.dispute.update({
          where: { id },
          data: { status: 'RESOLVED_REFUND', resolution, refundAmount: so.total, resolvedById: admin.id, resolvedAt: new Date() },
        });
        if (so.status !== 'CANCELLED' && (await moveOrder(tx, so.id, so.status, 'CANCELLED', { cancelReason: resolution }, { ...actor, note: resolution }))) {
          await restoreStock(tx, so.id);
          await returnPoints(tx, so.id);
          // Not collected: the shop keeps the deposit. Any other return gives it back.
          await settleDeposit(tx, this.notifications, so.id, neverPaid ? 'KEPT' : 'RETURN_DUE');
          if (wasCompleted) {
            await removeSold(tx, so.id);
            const points = await revokeEarnedPoints(tx, so.id);
            if (points) await this.tellPointsRemoved(tx, so.order.customerId, so.number, points);
          }
        }
        // A paid transfer joins Refunds (MC Mart sends the money and marks it done there).
        const payment = paymentOf(so);
        if (payment && !(payment.method !== 'COD' && payment.status === 'PAID')) {
          await tx.payment.update({ where: { id: payment.id }, data: { status: neverPaid || payment.status === 'PENDING' ? 'FAILED' : 'REFUNDED' } });
        }
        await this.notifications.notifyOrder(tx, target, 'CANCELLED', resolution);
      } else {
        await tx.dispute.update({
          where: { id },
          data: { status: 'RESOLVED_REJECTED', resolution, resolvedById: admin.id, resolvedAt: new Date() },
        });
        if (so.status === 'RETURN_REQUESTED' && (await moveOrder(tx, so.id, 'RETURN_REQUESTED', 'COMPLETED', {}, { ...actor, note: resolution })) && !wasCompleted) {
          // The customer asked to return it rather than confirming it: no loyalty points.
          await markCodPaid(tx, so.id);
          await addSold(tx, so.id);
        }
        await this.notifications.notifyOrder(tx, target, 'COMPLETED', resolution);
      }
      if (decision !== 'review' && so.shop.ownerId) {
        const refunded = decision === 'refund';
        await this.notifications.send(tx, so.shop.ownerId, 'SYSTEM', {
          lo: { title: refunded ? 'MC Mart ອະນຸມັດການຄືນເງິນ' : 'MC Mart ປະຕິເສດການຄືນສິນຄ້າ', body: `${so.number}: ${resolution}` },
          en: { title: refunded ? 'MC Mart approved a refund' : 'MC Mart rejected a return', body: `${so.number}: ${resolution}` },
        }, { link: sellerLink(`/orders/${so.number}`) });
      }
      await this.audit.log({ adminId: admin.id, action: `dispute.${decision}`, entityType: 'Dispute', entityId: id, changes: { order: so.number, resolution }, ip }, tx);
    });
    const updated = await this.prisma.dispute.findUniqueOrThrow({ where: { id }, select: { id: true, status: true, resolution: true } });
    return updated;
  }

  /**
   * Takes back an order's points by hand, for a return settled outside the app (after the window,
   * or through support). The order itself doesn't change.
   */
  /**
   * Super Admin: delete an order made by mistake or for testing. It is only hidden (soft delete):
   * it leaves the admin console, reports and future payouts, but stays in the database. Any
   * order can be hidden; a payout it was already in keeps listing it, as that money was sent.
   */
  async deleteOrder(admin: AdminUser, number: string, ip?: string): Promise<{ deleted: true }> {
    const so = await this.prisma.shopOrder.findFirst({ where: { number, deletedAt: null }, select: { id: true, status: true, total: true } });
    if (!so) throw new NotFoundException('Order not found');
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`UPDATE "ShopOrder" SET "deletedAt" = now() WHERE id = ${so.id}`;
      await this.audit.log(
        { adminId: admin.id, action: 'order.delete', entityType: 'ShopOrder', entityId: so.id, changes: { number, status: so.status, total: num(so.total) }, ip },
        tx,
      );
    });
    return { deleted: true };
  }

  /** Super Admin: undo a delete. The order is back in the console, its reports and payouts. */
  async restoreOrder(admin: AdminUser, number: string, ip?: string): Promise<{ restored: true }> {
    const so = await this.prisma.shopOrder.findFirst({ where: { number, deletedAt: { not: null } }, select: { id: true } });
    if (!so) throw new NotFoundException('Deleted order not found');
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`UPDATE "ShopOrder" SET "deletedAt" = NULL WHERE id = ${so.id}`;
      await this.audit.log({ adminId: admin.id, action: 'order.restore', entityType: 'ShopOrder', entityId: so.id, changes: { number }, ip }, tx);
    });
    return { restored: true };
  }

  async revokeOrderPoints(admin: AdminUser, number: string, reason: string | null, ip?: string) {
    if (!reason) throw new BadRequestException({ code: 'REASON_REQUIRED', message: 'Say why the points are removed' });
    const so = await this.prisma.shopOrder.findFirst({ where: { number }, select: { id: true, number: true, order: { select: { customerId: true } } } });
    if (!so) throw new NotFoundException('Order not found');
    const points = await this.prisma.$transaction(async (tx) => {
      const removed = await revokeEarnedPoints(tx, so.id, `Points taken back: ${reason}`);
      if (!removed) throw new ConflictException({ code: 'NO_POINTS', message: 'This order has no points to remove' });
      await this.tellPointsRemoved(tx, so.order.customerId, so.number, removed, reason);
      await this.audit.log({ adminId: admin.id, action: 'points.revoke', entityType: 'ShopOrder', entityId: so.id, changes: { order: so.number, points: removed, reason }, ip }, tx);
      return removed;
    });
    return { points };
  }

  private tellPointsRemoved(tx: Prisma.TransactionClient, customerId: string, number: string, points: number, reason?: string) {
    return this.notifications.send(
      tx,
      customerId,
      'ORDER',
      {
        lo: { title: `ລົບຄະແນນ ${points} ຄະແນນ`, body: `ຄະແນນທີ່ໄດ້ຈາກຄຳສັ່ງຊື້ ${number} ຖືກລົບ ເພາະມີການຄືນສິນຄ້າ.${reason ? ` ${reason}` : ''}` },
        en: { title: `${points} points removed`, body: `The points from order ${number} were removed because it was returned.${reason ? ` ${reason}` : ''}` },
      },
      { link: `/account/points` },
    );
  }

  /** A photo or clip sent with a return. */
  async disputeEvidence(id: string, index: number) {
    const dispute = await this.prisma.dispute.findUnique({ where: { id }, select: { evidenceKeys: true } });
    const key = dispute?.evidenceKeys[index];
    if (!key) throw new NotFoundException('File not found');
    return this.storage.get(key);
  }

  // ─── Payouts ───────────────────────────────────────────────────────────────

  async payouts(filter: { status?: PayoutStatus; shopId?: string; q?: string; page: number; pageSize: number }) {
    const q = filter.q?.trim();
    const where: Prisma.PayoutWhereInput = {
      ...(filter.status && { status: filter.status }),
      ...(filter.shopId && { shopId: filter.shopId }),
      ...(q && { shop: { name: { contains: q, mode: 'insensitive' } } }),
    };
    const now = new Date();
    const [rows, total, byStatus, unsettled, waiting] = await Promise.all([
      this.prisma.payout.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }],
        skip: (filter.page - 1) * filter.pageSize,
        take: filter.pageSize,
        include: {
          shop: { select: { id: true, name: true, paymentBankCode: true, paymentAccountName: true, paymentAccountNumber: true } },
          _count: { select: { orders: true } },
        },
      }),
      this.prisma.payout.count({ where }),
      this.prisma.payout.groupBy({ by: ['status'], _count: { _all: true }, _sum: { netAmount: true } }),
      // The same orders a payout run would settle now (COD money is the shop's already).
      this.prisma.shopOrder.aggregate({
        where: settleableOrders(now),
        _count: { _all: true },
        _sum: { total: true, commissionAmount: true, platformDiscount: true },
      }),
      this.waitingForReturnWindow(now),
    ]);
    return {
      items: rows.map((p) => ({
        id: p.id,
        shop: p.shop,
        periodStart: p.periodStart,
        periodEnd: p.periodEnd,
        gross: num(p.grossAmount),
        commission: num(p.commissionAmount),
        refunds: num(p.refundAmount),
        net: num(p.netAmount),
        status: p.status,
        paidAt: p.paidAt,
        reference: p.reference,
        orderCount: p._count.orders,
        createdAt: p.createdAt,
      })),
      page: filter.page,
      pageSize: filter.pageSize,
      total,
      totalPages: pages(total, filter.pageSize),
      totals: Object.fromEntries(byStatus.map((g) => [g.status, { count: g._count._all, net: num(g._sum.netAmount) }])),
      /** Completed orders not yet in any payout: what "Generate" would settle. */
      unsettled: {
        orders: unsettled._count._all,
        net: shopNet({ total: num(unsettled._sum.total), platformDiscount: num(unsettled._sum.platformDiscount), commission: num(unsettled._sum.commissionAmount) }),
      },
      /** Completed orders still in the return window, per shop: they join a payout from `payableFrom`. */
      waiting,
    };
  }

  /**
   * Completed (non-COD) orders not paid out yet that are still inside the return window, grouped
   * by shop, soonest first: what the next payout runs will settle, and from when.
   */
  private async waitingForReturnWindow(now: Date) {
    const windowMs = RETURN_RULES.windowDays * 86_400_000;
    const cutoff = new Date(now.getTime() - windowMs);
    const orders = await this.prisma.shopOrder.findMany({
      where: {
        status: 'COMPLETED',
        payoutId: null,
        deletedAt: null,
        shop: { isSuperstore: false },
        payments: { none: { method: 'COD' } },
        history: { none: { toStatus: 'COMPLETED', createdAt: { lte: cutoff } } },
      },
      select: {
        total: true,
        platformDiscount: true,
        commissionAmount: true,
        shop: { select: { id: true, name: true } },
        history: { where: { toStatus: 'COMPLETED' }, orderBy: { createdAt: 'desc' }, take: 1, select: { createdAt: true } },
      },
      take: 500,
    });
    const byShop = new Map<string, { shop: { id: string; name: string }; orders: number; net: number; payableFrom: Date }>();
    for (const o of orders) {
      const completedAt = o.history[0]?.createdAt ?? now;
      const payableFrom = new Date(completedAt.getTime() + windowMs);
      const net = shopNet({ total: num(o.total), platformDiscount: num(o.platformDiscount), commission: num(o.commissionAmount) });
      const row = byShop.get(o.shop.id);
      if (row) {
        row.orders += 1;
        row.net += net;
        if (payableFrom < row.payableFrom) row.payableFrom = payableFrom;
      } else byShop.set(o.shop.id, { shop: o.shop, orders: 1, net, payableFrom });
    }
    return [...byShop.values()].sort((a, b) => a.payableFrom.getTime() - b.payableFrom.getTime());
  }

  /**
   * One payout per shop for its completed orders not yet paid out, so each shop gets a single
   * transfer however many orders it had. A shop that already has one waiting (scheduled, not
   * sent) gets the new orders added to it instead of a second payout. Cash on delivery is left
   * out: the shop already has that money and transfers the commission itself monthly.
   */
  async generatePayouts(admin: AdminUser, ip?: string): Promise<{ created: number; updated: number }> {
    const cutoff = new Date();
    const orders = await this.prisma.shopOrder.findMany({
      where: settleableOrders(cutoff),
      select: { id: true, shopId: true, total: true, platformDiscount: true, commissionAmount: true, createdAt: true },
    });
    const byShop = new Map<string, typeof orders>();
    for (const o of orders) byShop.set(o.shopId, [...(byShop.get(o.shopId) ?? []), o]);

    let created = 0;
    let updated = 0;
    for (const [shopId, list] of byShop) {
      // What customers paid plus platform coupons MC Mart pays back (shopNet = gross − commission).
      const gross = list.reduce((s, o) => s + num(o.total) + num(o.platformDiscount), 0);
      const commission = list.reduce((s, o) => s + num(o.commissionAmount), 0);
      const merged = await this.prisma.$transaction(async (tx) => {
        const periodStart = new Date(Math.min(...list.map((o) => o.createdAt.getTime())));
        const open = await tx.payout.findFirst({ where: { shopId, status: 'SCHEDULED' }, orderBy: { createdAt: 'desc' } });
        const payout = open
          ? await tx.payout.update({
              where: { id: open.id },
              data: {
                periodStart: periodStart < open.periodStart ? periodStart : open.periodStart,
                periodEnd: cutoff,
                grossAmount: { increment: gross },
                commissionAmount: { increment: commission },
                netAmount: { increment: gross - commission },
              },
            })
          : await tx.payout.create({
              data: { shopId, periodStart, periodEnd: cutoff, grossAmount: gross, commissionAmount: commission, netAmount: gross - commission, status: 'SCHEDULED' },
            });
        // Only orders still unclaimed (a concurrent run can't settle them twice).
        const claimed = await tx.shopOrder.updateMany({ where: { id: { in: list.map((o) => o.id) }, payoutId: null }, data: { payoutId: payout.id } });
        if (claimed.count !== list.length) throw new ConflictException({ code: 'PAYOUTS_CHANGED', message: 'Another payout run just settled some of these orders' });
        await this.audit.log(
          { adminId: admin.id, action: open ? 'payout.add' : 'payout.create', entityType: 'Payout', entityId: payout.id, changes: { shopId, orders: list.length, net: gross - commission }, ip },
          tx,
        );
        return open !== null;
      });
      if (merged) updated++;
      else created++;
    }
    return { created, updated };
  }

  /** One payout with where to send it (bank account, QR) and the orders it settles. */
  async payoutDetail(id: string) {
    const p = await this.prisma.payout.findUnique({
      where: { id },
      include: {
        shop: {
          select: { id: true, name: true, phone: true, paymentBankCode: true, paymentAccountName: true, paymentAccountNumber: true, paymentQrKey: true },
        },
        orders: {
          orderBy: { createdAt: 'asc' },
          select: { number: true, createdAt: true, updatedAt: true, subtotal: true, discountTotal: true, platformDiscount: true, total: true, commissionAmount: true, deletedAt: true },
        },
      },
    });
    if (!p) throw new NotFoundException('Payout not found');
    const { paymentQrKey, ...shop } = p.shop;
    return {
      id: p.id,
      shop: { ...shop, hasQr: paymentQrKey !== null },
      periodStart: p.periodStart,
      periodEnd: p.periodEnd,
      gross: num(p.grossAmount),
      commission: num(p.commissionAmount),
      refunds: num(p.refundAmount),
      net: num(p.netAmount),
      status: p.status,
      paidAt: p.paidAt,
      reference: p.reference,
      hasSlip: p.slipKey !== null,
      createdAt: p.createdAt,
      orders: p.orders.map((o) => {
        const total = num(o.total);
        const platformDiscount = num(o.platformDiscount);
        const commission = num(o.commissionAmount);
        return {
          number: o.number,
          // Paid out, then deleted as a test order: still listed, as the money was sent.
          deleted: o.deletedAt !== null,
          placedAt: o.createdAt,
          completedAt: o.updatedAt,
          subtotal: num(o.subtotal),
          discount: num(o.discountTotal),
          platformDiscount,
          total,
          commission,
          net: shopNet({ total, platformDiscount, commission }),
        };
      }),
    };
  }

  /** The shop's payment QR (private), to pay a payout by scanning it. */
  async payoutQr(id: string) {
    const p = await this.prisma.payout.findUnique({ where: { id }, select: { shop: { select: { paymentQrKey: true } } } });
    if (!p?.shop.paymentQrKey) throw new NotFoundException('No payment QR');
    return this.storage.get(p.shop.paymentQrKey);
  }

  /**
   * MC Mart's transfer slip for a payout still open (multipart `file`); a new one replaces
   * the last. Uploaded before marking it paid.
   */
  async uploadPayoutSlip(admin: AdminUser, id: string, file: Express.Multer.File | undefined) {
    if (!file) throw new BadRequestException({ code: 'SLIP_REQUIRED', message: 'No file uploaded' });
    if (file.size > SHOP_PROFILE_RULES.imageMaxBytes) throw new BadRequestException({ code: 'FILE_TOO_LARGE', message: 'Image must be 5 MB or smaller' });
    const kind = detectImage(file.buffer);
    if (!kind) throw new BadRequestException({ code: 'INVALID_IMAGE', message: 'Upload a PNG, JPG or WebP image' });
    const payout = await this.prisma.payout.findUnique({ where: { id }, select: { shopId: true, status: true, slipKey: true } });
    if (!payout) throw new NotFoundException('Payout not found');
    if (payout.status === 'PAID' || payout.status === 'FAILED') {
      throw new ConflictException({ code: 'INVALID_TRANSITION', message: 'This payout is already settled' });
    }
    const key = `${filePrefix(storageFolder.shopPayouts(payout.shopId), 'payout-slip')}${randomUUID()}.${kind.ext}`;
    await this.storage.put(key, file.buffer, kind.type);
    await this.prisma.payout.update({ where: { id }, data: { slipKey: key } });
    if (payout.slipKey) await this.storage.remove(payout.slipKey).catch(() => {});
    await this.audit.log({ adminId: admin.id, action: 'payout.slip', entityType: 'Payout', entityId: id });
    return { id, hasSlip: true };
  }

  async payoutSlip(id: string) {
    const p = await this.prisma.payout.findUnique({ where: { id }, select: { slipKey: true } });
    if (!p?.slipKey) throw new NotFoundException('No transfer slip');
    return this.storage.get(p.slipKey);
  }

  async updatePayout(admin: AdminUser, id: string, action: PayoutAction, reference: string | null, ip?: string) {
    const payout = await this.prisma.payout.findUnique({ where: { id }, include: { shop: { select: { ownerId: true } } } });
    if (!payout) throw new NotFoundException('Payout not found');
    // PROCESSING is legacy (no longer set): those payouts can still be closed.
    const allowed: Record<PayoutAction, PayoutStatus[]> = {
      paid: ['SCHEDULED', 'PROCESSING'],
      failed: ['SCHEDULED', 'PROCESSING'],
    };
    if (!allowed[action].includes(payout.status)) {
      throw new ConflictException({ code: 'INVALID_TRANSITION', message: 'This payout is already settled' });
    }
    // Proof of the transfer: a photo of the slip is required; the reference is optional.
    if (action === 'paid' && !payout.slipKey) {
      throw new BadRequestException({ code: 'SLIP_REQUIRED', message: 'Upload the transfer slip first' });
    }

    const status: PayoutStatus = action === 'paid' ? 'PAID' : 'FAILED';
    await this.prisma.$transaction(async (tx) => {
      await tx.payout.update({
        where: { id },
        data: { status, ...(action === 'paid' && { paidAt: new Date(), reference }), ...(action === 'failed' && { reference }) },
      });
      // A failed transfer releases its orders for the next payout run.
      if (action === 'failed') await tx.shopOrder.updateMany({ where: { payoutId: id }, data: { payoutId: null } });
      if (action === 'paid' && payout.shop.ownerId) {
        const amount = `₭${num(payout.netAmount).toLocaleString('en-US')}`;
        await this.notifications.send(tx, payout.shop.ownerId, 'SYSTEM', {
          lo: { title: 'ໂອນເງິນໃຫ້ຮ້ານແລ້ວ', body: `MC Mart ໂອນ ${amount} ເຂົ້າບັນຊີຂອງທ່ານແລ້ວ${reference ? ` (ອ້າງອີງ ${reference})` : ''}.${payout.slipKey ? ' ເບິ່ງສະລິບໄດ້ໃນໜ້າການເງິນ.' : ''}` },
          en: { title: 'Payout sent', body: `MC Mart paid ${amount} to your account${reference ? ` (ref. ${reference})` : ''}.${payout.slipKey ? ' See the slip in Finance.' : ''}` },
        }, { link: sellerLink('/finance') });
      }
      await this.audit.log({ adminId: admin.id, action: `payout.${action}`, entityType: 'Payout', entityId: id, changes: { from: payout.status, to: status, reference }, ip }, tx);
    });
    return { id, status };
  }
}
