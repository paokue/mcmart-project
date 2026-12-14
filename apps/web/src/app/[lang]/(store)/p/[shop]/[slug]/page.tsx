import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { formatMoney } from "@talad/shared";
import { Banknote, ChevronRight, ShieldCheck, Store, Truck } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { Breadcrumb } from "@/components/breadcrumb";
import { FreeDeliveryBadge } from "@/components/free-delivery-badge";
import { ProductGallery } from "@/components/product/product-gallery";
import { ProductPurchase } from "@/components/product/product-purchase";
import { ShareButton } from "@/components/product/share-button";
import { ShopCard } from "@/components/product/shop-card";
import { ProductGrid } from "@/components/product-grid";
import { ProductGridSkel } from "@/components/skeletons";
import { apiGet, type ProductDetail } from "@/lib/api";
import { interpolate, localized } from "@/lib/format";
import { metaDescription, shareMetadata, SITE_URL } from "@/lib/seo";
import { getDictionary, getLocale } from "@/app/[lang]/dictionaries";

// Stock and prices change often; keep cached pages fresh.
export const revalidate = 60;

type Props = PageProps<"/[lang]/p/[shop]/[slug]">;

async function getProduct({ params }: Props): Promise<ProductDetail> {
  const { shop, slug } = await params;
  const product = await apiGet<ProductDetail>(
    `/products/${encodeURIComponent(shop)}/${encodeURIComponent(slug)}`,
  );
  if (!product) notFound();
  return product;
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  const product = await getProduct(props);
  const lang = await getLocale();
  const { shop, slug } = await props.params;
  const price = product.priceMax && product.priceMax > product.price
    ? `${formatMoney(product.price, lang)} – ${formatMoney(product.priceMax, lang)}`
    : formatMoney(product.price, lang);
  // Like the big marketplaces: price first, then what the shop wrote, then who sells it.
  const description = metaDescription(price, product.description, product.shop.name);
  const { category } = product;
  const meta = shareMetadata({
    lang,
    path: `/p/${shop}/${slug}`,
    title: product.name,
    description,
    image: product.imageUrls[0],
    keywords: [product.name, product.brand?.name, localized(category.name, lang), category.parent && localized(category.parent.name, lang), product.shop.name],
  });
  return {
    ...meta,
    // Facebook and Pinterest read the price of a shared product from these.
    other: {
      "product:price:amount": String(product.price),
      "product:price:currency": "LAK",
      "product:availability": product.stock > 0 ? "in stock" : "out of stock",
      ...(product.brand && { "product:brand": product.brand.name }),
    },
  };
}

/** Product detail page: gallery + purchase panel, shop card, related products. */
export default async function ProductPage(props: Props) {
  const product = await getProduct(props);
  const locale = await getLocale();
  const { product: dict, cart: cartDict, cartErrors, account, feed, freeDelivery } = await getDictionary();
  const { category } = product;

  const url = `${SITE_URL}/${locale}/p/${product.shop.slug}/${product.slug}`;
  const jsonLd = [
    {
      "@context": "https://schema.org",
      "@type": "Product",
      name: product.name,
      sku: product.sku,
      url,
      image: product.imageUrls,
      description: product.description ?? undefined,
      ...(product.brand && { brand: { "@type": "Brand", name: product.brand.name } }),
      ...(product.ratingCount > 0 && {
        aggregateRating: { "@type": "AggregateRating", ratingValue: product.ratingAvg, reviewCount: product.ratingCount },
      }),
      offers: {
        "@type": "AggregateOffer",
        url,
        priceCurrency: "LAK",
        lowPrice: product.price,
        highPrice: product.priceMax ?? product.price,
        availability: `https://schema.org/${product.stock > 0 ? "InStock" : "OutOfStock"}`,
        itemCondition: "https://schema.org/NewCondition",
        seller: { "@type": "Organization", name: product.shop.name, url: `${SITE_URL}/${locale}/s/${product.shop.slug}` },
      },
    },
    {
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [
        { name: dict.home, url: `${SITE_URL}/${locale}` },
        ...(category.parent ? [{ name: localized(category.parent.name, locale), url: `${SITE_URL}/${locale}/c/${category.parent.slug}` }] : []),
        { name: localized(category.name, locale), url: `${SITE_URL}/${locale}/c/${category.slug}` },
        { name: product.name, url },
      ].map((item, i) => ({ "@type": "ListItem", position: i + 1, name: item.name, item: item.url })),
    },
  ];

  return (
    // Bottom padding on phones leaves room for the fixed buy bar.
    <div className="mx-auto flex max-w-7xl flex-col gap-6 px-4 pb-28 pt-4 sm:pb-8 sm:pt-6">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }}
      />

      <Breadcrumb
        items={[
          { label: dict.home, href: `/${locale}` },
          ...(category.parent
            ? [{ label: localized(category.parent.name, locale), href: `/${locale}/c/${category.parent.slug}` }]
            : []),
          { label: localized(category.name, locale, category.slug), href: `/${locale}/c/${category.slug}` },
          { label: product.name },
        ]}
      />

      {/* Phones too get a sized column (grid-cols-1), so the thumbnail strip scrolls instead of widening the page. */}
      <section className="grid grid-cols-1 gap-6 rounded-2xl bg-card p-4 shadow-sm ring-1 ring-border sm:p-6 md:grid-cols-2 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:gap-10">
        <div className="flex min-w-0 flex-col gap-4">
          <ProductGallery
            images={product.imageUrls}
            videoUrl={product.videoUrl}
            alt={product.name}
            labels={{
              image: dict.image,
              prev: dict.prevImage,
              next: dict.nextImage,
              video: dict.video,
              soundOn: dict.soundOn,
              soundOff: dict.soundOff,
            }}
          />
          <ShareButton title={product.name} label={dict.share} dict={{ ...feed, shareTitle: dict.shareTitle }} />
        </div>

        <div className="flex min-w-0 flex-col gap-6">
          <div>
            {/* Looks like a link: shoppers tap it to see the whole shop. */}
            <Link
              href={`/${locale}/s/${product.shop.slug}`}
              className="inline-flex max-w-full items-center gap-1.5 rounded-full bg-primary-soft py-1 pr-2.5 pl-2 text-sm font-semibold text-primary transition-colors hover:bg-primary hover:text-primary-foreground"
            >
              <Store className="size-4 shrink-0" />
              <span className="truncate">{product.shop.name}</span>
              <ChevronRight className="size-4 shrink-0" />
            </Link>
            <h1 className="mt-2 text-xl font-bold leading-snug sm:text-2xl">{product.name}</h1>
            {product.brand && (
              <Link
                href={`/${locale}/c/${product.category.slug}?brand=${encodeURIComponent(product.brand.slug)}`}
                className="mt-1 inline-block text-sm text-muted-foreground hover:text-primary hover:underline"
              >
                {interpolate(dict.brand, { brand: product.brand.name })}
              </Link>
            )}
            {product.soldCount > 0 && (
              <p className="mt-2 text-sm text-muted-foreground">
                {interpolate(dict.sold, { n: product.soldCount.toLocaleString("en-US") })}
              </p>
            )}
          </div>

          <div className="flex items-start gap-3 self-start rounded-xl bg-muted px-4 py-3">
            <Truck className="mt-0.5 size-6 shrink-0 text-primary" />
            <div>
              <p className="font-semibold">{interpolate(dict.deliveryTitle, { shop: product.shop.name })}</p>
              <p className="text-sm text-muted-foreground">{dict.deliveryDesc}</p>
            </div>
          </div>

          {product.shop.freeDelivery && (
            <FreeDeliveryBadge shopId={product.shop.id} offer={product.shop.freeDelivery} locale={locale} labels={freeDelivery} className="self-start" />
          )}

          {product.guarantee && (
            <div className="flex items-start gap-3 self-start rounded-xl bg-primary-soft px-4 py-3">
              <ShieldCheck className="mt-0.5 size-6 shrink-0 text-primary" />
              <div>
                <p className="font-semibold">{interpolate(dict.guaranteeTitle, { period: interpolate(dict.guaranteeUnits[product.guarantee.unit], { n: product.guarantee.duration }) })}</p>
                {product.guarantee.terms && <p className="whitespace-pre-line text-sm text-muted-foreground">{product.guarantee.terms}</p>}
              </div>
            </div>
          )}
          {product.deposit && (
            <div className="flex items-start gap-3 self-start rounded-xl bg-amber-50 px-4 py-3 text-amber-900">
              <Banknote className="mt-0.5 size-6 shrink-0" />
              <div>
                <p className="font-semibold">{dict.depositTitle}</p>
                <p className="text-sm">
                  {interpolate(product.deposit.type === "PERCENT" ? dict.depositPercent : dict.depositAmount, {
                    value: product.deposit.type === "PERCENT" ? String(product.deposit.value) : formatMoney(product.deposit.value, locale),
                  })}
                </p>
              </div>
            </div>
          )}

          <ProductPurchase
            productId={product.id}
            shopId={product.shop.id}
            manageLabel={account.manageShop}
            locale={locale}
            dict={dict}
            cartDict={cartDict}
            cartErrors={cartErrors}
            price={product.price}
            priceMax={product.priceMax}
            compareAtPrice={product.compareAtPrice}
            bulkPricing={product.bulkPricing ?? null}
            flashPercent={product.flashSale?.percent ?? null}
            stock={product.stock}
            options={product.options ?? []}
            variants={product.variants}
            imageUrl={product.imageUrls[0] ?? null}
          />
        </div>
      </section>

      {product.description && (
        <section className="rounded-2xl bg-card p-4 shadow-sm ring-1 ring-border sm:p-6">
          <h2 className="mb-3 text-lg font-bold sm:text-xl">{dict.details}</h2>
          <p className="whitespace-pre-line text-sm leading-relaxed text-foreground/85 sm:text-base">
            {product.description}
          </p>
        </section>
      )}

      <ShopCard shop={product.shop} productId={product.id} locale={locale} dict={dict} />

      <Suspense fallback={<ProductGridSkel />}>
        <ProductGrid
          id="related"
          title={dict.related}
          query={{ category: category.slug, exclude: product.id, limit: 12 }}
        />
      </Suspense>
    </div>
  );
}
