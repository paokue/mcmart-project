import type { Locale } from "@talad/shared";
import { Clapperboard, PackageSearch, ScanLine, Search } from "lucide-react";
import Link from "next/link";
import type { Dictionary } from "@/app/[lang]/dictionaries";
import { AccountMenu, GuestOnly } from "./auth/account-menu";
import { BrandLogo } from "./brand-logo";
import { CartButton } from "./cart/cart-button";
import { HeaderHeightVar, HideOnFocusRoutes } from "./focus-routes";
import { LanguageSwitcher } from "./language-switcher";
import { NotificationBell } from "./notification-bell";
import { ScrollAwayRow } from "./scroll-away-row";
import { VoiceSearchButton } from "./search/voice-search-button";

const pillLink =
  "items-center gap-1.5 rounded-full border border-white/40 px-3.5 py-2 text-sm font-semibold text-white transition-colors hover:bg-white/15";

const iconButton =
  "relative rounded-full p-2 text-primary-foreground transition-colors hover:bg-white/15";

export function SiteHeader({
  locale,
  dict,
  accountDict,
}: {
  locale: Locale;
  dict: Dictionary["header"];
  accountDict: Pick<Dictionary, "auth" | "account">;
}) {
  const search = (className: string) => (
    <form
      action={`/${locale}/search`}
      role="search"
      className={`relative flex h-11 items-center rounded-full bg-card pl-5 pr-1.5 text-foreground ${className}`}
    >
      <input
        type="search"
        name="q"
        placeholder={dict.search}
        aria-label={dict.search}
        className="h-full min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
      />
      <VoiceSearchButton locale={locale} dict={dict} />
      <Link
        href={`/${locale}/scan`}
        aria-label={dict.scan}
        title={dict.scan}
        className="rounded-full p-2 text-muted-foreground hover:text-foreground"
      >
        <ScanLine className="size-5" />
      </Link>
      <button
        type="submit"
        aria-label={dict.search}
        className="rounded-full p-2 text-primary hover:bg-muted"
      >
        <Search className="size-5" strokeWidth={2.5} />
      </button>
    </form>
  );

  return (
    // Transparent and click-through itself: when the phone search row slides away, the
    // page shows (and stays tappable) where it was.
    <header className="group/header pointer-events-none sticky top-0 z-40 text-primary-foreground">
      {/* Phones with the search row: its shadow edges the header, so none here (no line between rows). */}
      <div className="pointer-events-auto relative z-10 bg-primary shadow-sm max-md:group-has-[[data-search-row]]/header:shadow-none">
        <div className="mx-auto flex max-w-7xl items-center gap-x-6 px-4 py-3 md:py-5">
          <Link
            href={`/${locale}`}
            className="flex shrink-0 items-center gap-1.5 text-xl font-bold tracking-tight sm:gap-2 sm:text-2xl md:text-3xl"
          >
            <BrandLogo className="size-8 sm:size-9 md:size-10" />
            MC Mart
          </Link>

          {/* Hidden on focus pages (cart, order history): see focus-routes.tsx. */}
          <HideOnFocusRoutes>{search("hidden md:mx-auto md:flex md:max-w-xl md:flex-1")}</HideOnFocusRoutes>

          {/* Phones: cart and account live in the bottom tab bar (bottom-nav.tsx). */}
          <nav className="ml-auto flex items-center gap-1 md:gap-2">
            {/* Order tracking: by order number and phone, for buyers and receivers alike. */}
            <Link href={`/${locale}/track`} aria-label={dict.track} title={dict.track} className={`${iconButton} md:hidden`}>
              <PackageSearch className="size-6" />
            </Link>
            {/* Computers, signed out: videos and order tracking as buttons. Signed in, they move
                into the profile menu (AccountMenu) to keep the header simple. */}
            <GuestOnly>
              <Link href={`/${locale}/feed`} className={`${pillLink} hidden md:flex`}>
                <Clapperboard className="size-5" />
                {dict.feed}
              </Link>
              <Link href={`/${locale}/track`} className={`${pillLink} hidden md:flex`}>
                <PackageSearch className="size-5" />
                {dict.track}
              </Link>
            </GuestOnly>
            <CartButton href={`/${locale}/cart`} label={dict.cart} className={iconButton} />
            {/* Computers: the language is in the profile menu (AccountMenu). */}
            <LanguageSwitcher locale={locale} label={dict.language} className="md:hidden" />
            <NotificationBell
              href={`/${locale}/notifications`}
              label={dict.notifications}
              unreadLabel={dict.notificationsUnread}
              className={iconButton}
            />
            <div className="hidden items-center gap-2 md:flex">
              <AccountMenu locale={locale} dict={accountDict} languageLabel={dict.language} extraLinks={{ feed: dict.feed, track: dict.track }} />
            </div>
          </nav>
        </div>
      </div>

      {/* Phones: search gets its own row, which slides away while scrolling down. */}
      <HideOnFocusRoutes>
        <ScrollAwayRow className="bg-primary px-4 pb-3 shadow-sm md:hidden" data-search-row>{search("w-full")}</ScrollAwayRow>
      </HideOnFocusRoutes>
      <HeaderHeightVar />
    </header>
  );
}
