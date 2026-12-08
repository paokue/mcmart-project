import { SUPERSTORE_TEXT } from "@talad/shared";
import type { Metadata } from "next";
import { SuperstoreStore } from "@/components/superstore/store";
import { apiGet } from "@/lib/api";
import type { CartView } from "@/lib/cart";
import { apiGetAsCustomer, getCurrentCustomer } from "@/lib/session";
import type { SuperstoreHome, SuperstoreProduct } from "@/lib/superstore";
import { getLocale } from "@/app/[lang]/dictionaries";

type Props = PageProps<"/[lang]/superstore">;

export async function generateMetadata(): Promise<Metadata> {
  const ss = SUPERSTORE_TEXT[await getLocale()];
  return { title: `${ss.name} · ${ss.tagline}`, description: ss.intro };
}

/**
 * MC Superstore (§ Superstore): fresh food ordered today and delivered tomorrow. Everyone's
 * orders are bought at the market at once. Its own checkout: /superstore/checkout.
 */
export default async function SuperstorePage({ searchParams }: Props) {
  const locale = await getLocale();
  const sp = await searchParams;
  const category = typeof sp.category === "string" ? sp.category : null;
  const weekly = typeof sp.weekly === "string" ? sp.weekly : null;
  const [home, products, customer] = await Promise.all([
    apiGet<SuperstoreHome>("/superstore"),
    apiGet<{ items: SuperstoreProduct[] }>(`/superstore/products?pageSize=60${category ? `&categoryId=${encodeURIComponent(category)}` : ""}`),
    getCurrentCustomer(),
  ]);
  if (!home) return <p className="mx-auto max-w-6xl px-4 py-10 text-center text-muted-foreground">{SUPERSTORE_TEXT[locale].error}</p>;
  const cart = customer ? await apiGetAsCustomer<CartView>("/me/cart") : null;
  const lines = cart?.shops.find((s) => s.shop.id === home.shop.id)?.items ?? [];

  return (
    <SuperstoreStore
      locale={locale}
      home={home}
      products={products?.items ?? []}
      category={category}
      signedIn={!!customer}
      basket={{ count: lines.length, subtotal: lines.filter((l) => l.available).reduce((n, l) => n + l.lineTotal, 0) }}
      weekly={weekly}
    />
  );
}
