import { SUPERSTORE_TEXT } from "@talad/shared";
import type { Metadata } from "next";
import { WeeklyBaskets } from "@/components/superstore/weekly";
import { requireCustomer } from "@/lib/require-customer";
import { apiGetAsCustomer } from "@/lib/session";
import type { WeeklyBasket } from "@/lib/superstore";
import { getLocale } from "@/app/[lang]/dictionaries";

export async function generateMetadata(): Promise<Metadata> {
  return { title: SUPERSTORE_TEXT[await getLocale()].weeklyTitle, robots: { index: false } };
}

/** The customer's weekly Superstore baskets. */
export default async function WeeklyPage() {
  const locale = await getLocale();
  await requireCustomer(locale, `/${locale}/superstore/weekly`);
  const list = await apiGetAsCustomer<WeeklyBasket[]>("/me/superstore/subscriptions");
  return <WeeklyBaskets locale={locale} initial={list ?? []} />;
}
