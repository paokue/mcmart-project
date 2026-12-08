import { SUPERSTORE_TEXT } from "@talad/shared";
import type { Metadata } from "next";
import { SuperstoreCheckout } from "@/components/superstore/checkout";
import type { AddressItem } from "@/lib/profile";
import { requireCustomer } from "@/lib/require-customer";
import { apiGetAsCustomer } from "@/lib/session";
import { getDictionary, getLocale } from "@/app/[lang]/dictionaries";

type Props = PageProps<"/[lang]/superstore/checkout">;

export async function generateMetadata(): Promise<Metadata> {
  return { title: SUPERSTORE_TEXT[await getLocale()].checkout, robots: { index: false } };
}

/** Superstore checkout: items, where, delivery day and slot, the rules, then the transfer. */
export default async function SuperstoreCheckoutPage({ searchParams }: Props) {
  const locale = await getLocale();
  await requireCustomer(locale, `/${locale}/superstore/checkout`);
  const [{ checkout, account, auth }, addresses, sp] = await Promise.all([getDictionary(), apiGetAsCustomer<AddressItem[]>("/me/addresses"), searchParams]);
  return <SuperstoreCheckout locale={locale} dict={checkout} accountDict={account} closeLabel={auth.close} addresses={addresses ?? []} slot={typeof sp.slot === "string" ? sp.slot : undefined} />;
}
