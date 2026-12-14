"use client";

import { ShoppingCart } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useSession } from "../auth/session-provider";

/** The count badge's repeating hop while the cart has something in it (none with reduced motion). */
export const jump = "motion-safe:animate-[cart-jump_3s_ease-in-out_infinite]";

/**
 * Header cart icon with the live item count. Computers always; phones only on product pages,
 * where the bottom tab bar (with its own cart) is hidden, so "add to cart" has a place to fly to.
 */
export function CartButton({ href, label, className }: { href: string; label: string; className: string }) {
  const { cartCount } = useSession();
  const onProduct = /^\/[^/]+\/p\//.test(usePathname());
  return (
    <Link href={href} aria-label={label} data-cart-target className={`${className} ${onProduct ? "block" : "hidden md:block"}`}>
      <ShoppingCart className="size-6" />
      {cartCount > 0 && (
        <span className={`absolute -right-0.5 -top-0.5 min-w-5 rounded-full bg-sale px-1 text-center text-xs font-semibold tabular-nums text-white ring-2 ring-primary ${jump}`}>
          {cartCount > 99 ? "99+" : cartCount}
        </span>
      )}
    </Link>
  );
}
