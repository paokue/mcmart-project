-- MC Superstore: MC Mart's own fresh-food shop (delivery slots, baskets, weekly baskets, freshness claims).
-- CreateEnum
CREATE TYPE "SuperstoreClaimStatus" AS ENUM ('OPEN', 'APPROVED', 'REJECTED');

-- AlterTable
ALTER TABLE "CartItem" ADD COLUMN     "note" TEXT,
ADD COLUMN     "substitute" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "OrderItem" ADD COLUMN     "note" TEXT,
ADD COLUMN     "packedQuantity" DECIMAL(10,3),
ADD COLUMN     "refundAmount" DECIMAL(14,2) NOT NULL DEFAULT 0,
ADD COLUMN     "substitute" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "substituteName" TEXT;

-- AlterTable
ALTER TABLE "Product" ADD COLUMN     "groupTiers" JSONB,
ADD COLUMN     "keepCold" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "soldByWeight" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Shop" ADD COLUMN     "isSuperstore" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "SuperstoreDelivery" (
    "id" TEXT NOT NULL,
    "shopOrderId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "slotId" TEXT NOT NULL,
    "slotLabel" TEXT NOT NULL,
    "province" TEXT NOT NULL,
    "district" TEXT NOT NULL,
    "latitude" DECIMAL(9,6) NOT NULL,
    "longitude" DECIMAL(9,6) NOT NULL,
    "fee" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "groupSettledAt" TIMESTAMP(3),
    "arrivingAt" TIMESTAMP(3),
    "notHomeAt" TIMESTAMP(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "redeliveryFee" DECIMAL(14,2),
    "redeliverySlipKey" TEXT,
    "redeliveryPaidAt" TIMESTAMP(3),
    "deliveredAt" TIMESTAMP(3),
    "proofKey" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SuperstoreDelivery_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SuperstoreBasket" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "nameEn" TEXT,
    "description" TEXT,
    "imageKey" TEXT,
    "items" JSONB NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SuperstoreBasket_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SuperstoreSubscription" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "items" JSONB NOT NULL,
    "weekday" INTEGER NOT NULL,
    "slotId" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "remindedFor" DATE,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SuperstoreSubscription_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SuperstoreClaim" (
    "id" TEXT NOT NULL,
    "shopOrderId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "itemIds" TEXT[],
    "reason" TEXT NOT NULL,
    "photoKeys" TEXT[],
    "status" "SuperstoreClaimStatus" NOT NULL DEFAULT 'OPEN',
    "refundAmount" DECIMAL(14,2),
    "points" INTEGER,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decisionNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SuperstoreClaim_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SuperstoreDelivery_shopOrderId_key" ON "SuperstoreDelivery"("shopOrderId");

-- CreateIndex
CREATE INDEX "SuperstoreDelivery_date_slotId_idx" ON "SuperstoreDelivery"("date", "slotId");

-- CreateIndex
CREATE INDEX "SuperstoreSubscription_isActive_weekday_idx" ON "SuperstoreSubscription"("isActive", "weekday");

-- CreateIndex
CREATE INDEX "SuperstoreClaim_status_createdAt_idx" ON "SuperstoreClaim"("status", "createdAt");

-- CreateIndex
CREATE INDEX "SuperstoreClaim_shopOrderId_idx" ON "SuperstoreClaim"("shopOrderId");

-- AddForeignKey
ALTER TABLE "SuperstoreDelivery" ADD CONSTRAINT "SuperstoreDelivery_shopOrderId_fkey" FOREIGN KEY ("shopOrderId") REFERENCES "ShopOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SuperstoreSubscription" ADD CONSTRAINT "SuperstoreSubscription_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SuperstoreClaim" ADD CONSTRAINT "SuperstoreClaim_shopOrderId_fkey" FOREIGN KEY ("shopOrderId") REFERENCES "ShopOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

