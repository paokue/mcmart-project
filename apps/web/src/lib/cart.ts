import type { CheckoutPaymentMethod } from "@talad/shared";

/** Mirrors the API cart (services/api cart module). */
export interface CartItem {
  id: string;
  productId: string;
  productSlug: string;
  variantId: string | null;
  name: string;
  variantLabel: string | null;
  sku: string;
  imageUrl: string | null;
  unitPrice: number;
  /** One unit's price before bulk pricing and flash sales. */
  basePrice: number;
  /** The bulk price reached: units of this product in the cart (all options) and the tier. */
  bulk: { quantity: number; minQuantity: number } | null;
  /** The next bulk price and how many more units reach it; null at the top or without bulk prices. */
  nextBulk: { minQuantity: number; unitPrice: number; more: number } | null;
  compareAtPrice: number | null;
  quantity: number;
  stock: number;
  available: boolean;
  /** The buyer owns this product's shop (can't buy from themselves). */
  ownShop: boolean;
  lineTotal: number;
}

export interface CartShop {
  /** `superstore`: MC Superstore lines, checked out on their own (/superstore/checkout). */
  shop: { id: string; slug: string; name: string; superstore?: boolean };
  items: CartItem[];
  subtotal: number;
}

export interface CartView {
  shops: CartShop[];
  count: number;
}

/** MC Mart's account a customer transfers to (an admin checks the slips). */
export interface TransferAccount {
  bankCode: string | null;
  accountName: string | null;
  accountNumber: string | null;
  hasQr: boolean;
}

/** A courier offered at checkout. Not priced: the customer pays the courier directly. */
export interface DeliveryOption {
  id: string;
  code: string;
  name: string;
  logoUrl: string | null;
}

export type CouponErrorCode =
  | "COUPON_INVALID"
  | "COUPON_NOT_STARTED"
  | "COUPON_EXPIRED"
  | "COUPON_USED_UP"
  | "COUPON_ALREADY_USED"
  | "COUPON_MIN_ORDER"
  | "COUPON_OWN_SHOP"
  | "DEPOSIT_SLIP_REQUIRED";

export interface CheckoutQuote {
  /** `cod`: the shop offers cash on delivery (each shop decides). */
  shops: (CartShop & {
    discount: number;
    total: number;
    cod: boolean;
    /** The shop's own urgent delivery to this address (null when it doesn't deliver there). */
    urgent: {
      fee: number;
      /** Free: the pinned address is within the shop's free radius. */
      free: boolean;
      /** From the shop to the pinned address (null when either isn't pinned). */
      distanceKm: number | null;
      eta: string;
    } | null;
    /** The customer chose it; its fee is `shippingFee` (in `total`). */
    urgentSelected: boolean;
    /** The shop delivers free within this many km, but the address isn't pinned to check. */
    pinForFreeKm: number | null;
    /** The shop lets customers collect at its address (null when it doesn't). */
    pickup: { address: string | null; latitude: number | null; longitude: number | null } | null;
    pickupSelected: boolean;
    shippingFee: number;
    /** Paid to this shop before ordering if the customer chooses COD, out of `total`. */
    deposit: number;
    /** Where to pay it (null without a deposit). */
    depositAccount: TransferAccount | null;
    /** Points spent on this shop and their kip value (already off `total`). */
    points: number;
    pointsDiscount: number;
  })[];
  /** Loyalty points: balance, kip per point, how many this order can take, and what's used. */
  points: { balance: number; value: number; usable: number; used: number; discount: number };
  subtotal: number;
  discountTotal: number;
  /** Urgent delivery fees (couriers are paid outside MC Mart). */
  shippingTotal: number;
  total: number;
  /** `needed`: some shop goes by courier (not urgent delivery or pickup). */
  /** `noCommonCourier`: couriers reach the address, but the shops ship with none in common. */
  delivery: { options: DeliveryOption[]; selectedId: string | null; needed: boolean; noCommonCourier: boolean };
  /** The applied coupon; `couponError` says why a requested code wasn't applied. */
  coupon: { code: string; shopId: string | null; discount: number } | null;
  couponError: CouponErrorCode | null;
  issues: { itemId: string; code: "UNAVAILABLE" | "QUANTITY_EXCEEDS_STOCK" | "OWN_PRODUCT" }[];
  /** Where to transfer: MC Mart's account, one payment for the whole order. */
  transfer: TransferAccount | null;
  transferAvailable: boolean;
  /** Cash on delivery needs every shop in the order to offer it. */
  codAvailable: boolean;
  /** Methods the platform currently allows (admin settings). */
  paymentMethods: CheckoutPaymentMethod[];
}

export interface PlacedOrder {
  orderNumber: string;
  shopOrders: string[];
  total: number;
  paymentMethod: CheckoutPaymentMethod;
}

export type CartErrorCode =
  | "OPTION_REQUIRED"
  | "OUT_OF_STOCK"
  | "PRODUCT_UNAVAILABLE"
  | "CART_FULL"
  | "CART_CHANGED"
  | "PRICE_CHANGED"
  | "ADDRESS_REQUIRED"
  | "NOTHING_SELECTED"
  | "NOT_PAYABLE"
  | "SLIP_REQUIRED"
  | "TOO_MANY_SLIPS"
  | "TRANSFER_UNAVAILABLE"
  | "COD_UNAVAILABLE"
  | "INVALID_IMAGE"
  | "FILE_TOO_LARGE"
  | "OWN_PRODUCT"
  | "SHOP_BLOCKED"
  | "DELIVERY_REQUIRED"
  | "NO_COMMON_DELIVERY"
  | "PAYMENT_METHOD_DISABLED"
  | CouponErrorCode
  | "UNAUTHENTICATED"
  | "generic";

export type CartResult<T = object> = ({ ok: true } & T) | { ok: false; error: CartErrorCode };
