import { ConflictException } from '@nestjs/common';
import type { PrismaService } from '../../prisma/prisma.service.js';
import type { StorageService } from '../media/storage.service.js';
import { AccountDeletionService, DELETED_NAME } from './account-deletion.service.js';

const owner = (over: Record<string, unknown> = {}) => ({
  avatarUrl: null,
  shop: null,
  feedPosts: [{ videoKey: 'c-c1/videos/a.mp4' }],
  bankAccounts: [{ qrImageKey: 'c-c1/payment-qr-1.png' }, { qrImageKey: null }],
  ...over,
});

function setup(found: ReturnType<typeof owner> | null, openOrders = 0) {
  const op = () => vi.fn().mockReturnValue('op');
  const update = op();
  const prisma = {
    customer: { findUnique: vi.fn().mockResolvedValue(found), update },
    shopOrder: { count: vi.fn().mockResolvedValue(openOrders) },
    address: { deleteMany: op() },
    customerBankAccount: { deleteMany: op() },
    cartItem: { deleteMany: op() },
    wishlistItem: { deleteMany: op() },
    shopFollow: { deleteMany: op() },
    customerFollow: { deleteMany: op() },
    feedPostLike: { deleteMany: op() },
    feedPost: { deleteMany: op() },
    assistantMessage: { deleteMany: op() },
    superstoreSubscription: { deleteMany: op() },
    notification: { deleteMany: op() },
    pushDevice: { deleteMany: op() },
    pushSubscription: { deleteMany: op() },
    session: { updateMany: op() },
    $transaction: vi.fn().mockResolvedValue([]),
  };
  const storage = { remove: vi.fn().mockResolvedValue(undefined) };
  const service = new AccountDeletionService(prisma as unknown as PrismaService, storage as unknown as StorageService);
  return { service, prisma, storage, update };
}

describe('AccountDeletionService', () => {
  it('refuses while the account owns a shop', async () => {
    const { service, prisma } = setup(owner({ shop: { id: 's1' } }));
    await expect(service.delete('c1')).rejects.toThrow(ConflictException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('refuses while orders are still on their way', async () => {
    const { service, prisma } = setup(owner(), 2);
    await expect(service.delete('c1')).rejects.toMatchObject({ response: { code: 'OPEN_ORDERS' } });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('wipes personal details, signs out everywhere and removes their files', async () => {
    const { service, prisma, storage, update } = setup(owner());
    await expect(service.delete('c1')).resolves.toEqual({ deleted: true });
    expect(prisma.$transaction).toHaveBeenCalledOnce();
    expect(update).toHaveBeenCalledWith({
      where: { id: 'c1' },
      data: expect.objectContaining({ name: DELETED_NAME, email: null, phone: null, passwordHash: null, googleId: null, appleId: null, isActive: false, pointsBalance: 0 }),
    });
    expect(prisma.session.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { actorType: 'CUSTOMER', actorId: 'c1', revokedAt: null } }));
    expect(storage.remove.mock.calls.map((c) => c[0])).toEqual(expect.arrayContaining(['c-c1/payment-qr-1.png', 'c-c1/videos/a.mp4']));
    expect(storage.remove).toHaveBeenCalledTimes(2);
  });
});
