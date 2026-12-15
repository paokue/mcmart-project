import { ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { OrderStatus } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { avatarPrefix } from '../auth/customer-auth.service.js';
import { StorageService } from '../media/storage.service.js';

/** Orders the customer is still waiting for (or returning): deleting now would strand them. */
export const OPEN_ORDER_STATUSES: OrderStatus[] = ['PENDING', 'CONFIRMED', 'PACKED', 'SHIPPED', 'RETURN_REQUESTED'];

/** What the deleted account is renamed to wherever it still shows (old reviews, order history). */
export const DELETED_NAME = 'Deleted user';

/**
 * A customer deletes their own account (Google Play requires this in the app and on the web).
 *
 * Refused while they own a shop (MC Mart closes shops) or have orders still on their way.
 * Otherwise, at once: personal details, sign-in methods, addresses, bank accounts, cart,
 * wishlist, follows, feed videos, assistant chats, devices and points are removed and every
 * session is signed out. Order records stay (shops and tax need them), under "Deleted user".
 * The phone, email and Google/Apple account are freed, so they can make a new account.
 */
@Injectable()
export class AccountDeletionService {
  private readonly log = new Logger(AccountDeletionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
  ) {}

  async delete(customerId: string): Promise<{ deleted: true }> {
    const customer = await this.prisma.customer.findUnique({
      where: { id: customerId },
      select: {
        avatarUrl: true,
        shop: { select: { id: true } },
        feedPosts: { select: { videoKey: true } },
        bankAccounts: { select: { qrImageKey: true } },
      },
    });
    if (!customer) throw new NotFoundException('Account not found');
    if (customer.shop) {
      throw new ConflictException({ code: 'OWNS_SHOP', message: 'Close your shop first: contact MC Mart to close it' });
    }
    const open = await this.prisma.shopOrder.count({ where: { order: { customerId }, status: { in: OPEN_ORDER_STATUSES } } });
    if (open) {
      throw new ConflictException({ code: 'OPEN_ORDERS', message: 'Wait until your orders are delivered or cancelled', open });
    }

    const where = { customerId };
    await this.prisma.$transaction([
      this.prisma.address.deleteMany({ where }),
      this.prisma.customerBankAccount.deleteMany({ where }),
      this.prisma.cartItem.deleteMany({ where }),
      this.prisma.wishlistItem.deleteMany({ where }),
      this.prisma.shopFollow.deleteMany({ where }),
      this.prisma.customerFollow.deleteMany({ where: { OR: [{ followerId: customerId }, { followingId: customerId }] } }),
      this.prisma.feedPostLike.deleteMany({ where }),
      this.prisma.feedPost.deleteMany({ where }),
      this.prisma.assistantMessage.deleteMany({ where }),
      this.prisma.superstoreSubscription.deleteMany({ where }),
      this.prisma.notification.deleteMany({ where }),
      this.prisma.pushDevice.deleteMany({ where }),
      this.prisma.pushSubscription.deleteMany({ where }),
      this.prisma.session.updateMany({ where: { actorType: 'CUSTOMER', actorId: customerId, revokedAt: null }, data: { revokedAt: new Date() } }),
      this.prisma.customer.update({
        where: { id: customerId },
        data: {
          name: DELETED_NAME,
          email: null,
          phone: null,
          phoneVerifiedAt: null,
          passwordHash: null,
          googleId: null,
          appleId: null,
          avatarUrl: null,
          totpSecret: null,
          twoFactorMethod: 'NONE',
          promoNotifications: false,
          pointsBalance: 0,
          isActive: false,
        },
      }),
    ]);

    // Their files last: a failed delete leaves an unreachable file, never a half-deleted account.
    const keys = [
      customer.avatarUrl?.startsWith(avatarPrefix(customerId)) ? customer.avatarUrl : null,
      ...customer.feedPosts.map((p) => p.videoKey),
      ...customer.bankAccounts.map((b) => b.qrImageKey),
    ].filter((k): k is string => !!k);
    await Promise.all(keys.map((k) => this.storage.remove(k).catch((e: unknown) => this.log.warn(`Could not remove ${k}: ${String(e)}`))));
    return { deleted: true };
  }
}
