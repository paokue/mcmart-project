-- MC Superstore: points per product, given when the customer confirms they received the order.
-- AlterTable
ALTER TABLE "OrderItem" ADD COLUMN     "rewardPoints" INTEGER NOT NULL DEFAULT 0;
-- AlterTable
ALTER TABLE "Product" ADD COLUMN     "rewardPoints" INTEGER NOT NULL DEFAULT 0;
