import { MC_MART_CONTACT, type Locale } from "@talad/shared";
import { Archive, MessageCircle, Phone, Smartphone, Trash2, UserX } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { getLocale } from "@/app/[lang]/dictionaries";

/**
 * Public "how to delete your MC Mart account" page: the web link Google Play asks for in the
 * Data safety form. Deleting itself happens in Account → Profile (app and website); people who
 * can't sign in any more ask MC Mart. What's removed and kept matches AccountDeletionService.
 */
const TEXT: Record<Locale, {
  title: string;
  intro: string;
  howTitle: string;
  how: string[];
  open: string;
  removedTitle: string;
  removed: string[];
  keptTitle: string;
  kept: string[];
  beforeTitle: string;
  before: string[];
  noAccessTitle: string;
  noAccess: string;
}> = {
  en: {
    title: "Delete your MC Mart account",
    intro: "You can delete your MC Mart account and personal data at any time, in the MC Mart app or on this website. It happens straight away and can't be undone.",
    howTitle: "How to delete it",
    how: ["Sign in to the MC Mart app or mcmart.app.", "Open Account → Profile.", "At the bottom, tap “Delete account”, tick “I understand this can't be undone” and confirm."],
    open: "Open my profile",
    removedTitle: "What is deleted",
    removed: [
      "Your name, phone number, email and profile photo",
      "Sign-in with phone, Google and Apple",
      "Delivery addresses and bank accounts (with their QR codes)",
      "Cart, wishlist, followed shops and people",
      "Videos you posted and your likes",
      "Shopping assistant chats, notifications and devices",
      "Your points balance",
    ],
    keptTitle: "What is kept",
    kept: [
      "Past orders and payment records, shown as “Deleted user”: shops need them for their accounts and the law requires them to be kept.",
      "Reviews and comments you wrote, shown as “Deleted user”.",
      "Messages you sent to shops stay in the shop's chat history.",
    ],
    beforeTitle: "Before you delete",
    before: ["Wait until all your orders are delivered or cancelled.", "If you own a shop, contact MC Mart to close it first."],
    noAccessTitle: "Can't sign in any more?",
    noAccess: "Contact MC Mart from the phone number on your account and ask us to delete it. We'll confirm it's yours and delete it within 30 days.",
  },
  lo: {
    title: "ລຶບບັນຊີ MC Mart ຂອງທ່ານ",
    intro: "ທ່ານສາມາດລຶບບັນຊີ MC Mart ແລະ ຂໍ້ມູນສ່ວນຕົວໄດ້ທຸກເວລາ ໃນແອັບ MC Mart ຫຼື ໃນເວັບໄຊນີ້. ຈະລຶບທັນທີ ແລະ ບໍ່ສາມາດກູ້ຄືນໄດ້.",
    howTitle: "ວິທີລຶບ",
    how: ["ເຂົ້າສູ່ລະບົບແອັບ MC Mart ຫຼື mcmart.app.", "ເປີດ ບັນຊີ → ໂປຣໄຟລ໌.", "ຢູ່ລຸ່ມສຸດ ກົດ “ລຶບບັນຊີ”, ໝາຍ “ຂ້ອຍເຂົ້າໃຈວ່າບໍ່ສາມາດກູ້ຄືນໄດ້” ແລ້ວຢືນຢັນ."],
    open: "ເປີດໂປຣໄຟລ໌ຂອງຂ້ອຍ",
    removedTitle: "ສິ່ງທີ່ຈະຖືກລຶບ",
    removed: [
      "ຊື່, ເບີໂທ, ອີເມວ ແລະ ຮູບໂປຣໄຟລ໌",
      "ການເຂົ້າສູ່ລະບົບດ້ວຍເບີໂທ, Google ແລະ Apple",
      "ທີ່ຢູ່ຈັດສົ່ງ ແລະ ບັນຊີທະນາຄານ (ພ້ອມ QR)",
      "ກະຕ່າ, ລາຍການທີ່ມັກ, ຮ້ານ ແລະ ຄົນທີ່ຕິດຕາມ",
      "ວິດີໂອທີ່ທ່ານໂພສ ແລະ ການກົດມັກ",
      "ການສົນທະນາກັບຜູ້ຊ່ວຍຊື້ເຄື່ອງ, ການແຈ້ງເຕືອນ ແລະ ອຸປະກອນ",
      "ຄະແນນສະສົມ",
    ],
    keptTitle: "ສິ່ງທີ່ຈະຖືກເກັບໄວ້",
    kept: [
      "ປະຫວັດການສັ່ງຊື້ ແລະ ການຊຳລະເງິນ ສະແດງເປັນ “Deleted user”: ຮ້ານຄ້າຕ້ອງໃຊ້ໃນບັນຊີ ແລະ ກົດໝາຍກຳນົດໃຫ້ເກັບໄວ້.",
      "ການຣີວິວ ແລະ ຄຳເຫັນທີ່ທ່ານຂຽນ ສະແດງເປັນ “Deleted user”.",
      "ຂໍ້ຄວາມທີ່ທ່ານສົ່ງຫາຮ້ານ ຍັງຢູ່ໃນປະຫວັດການສົນທະນາຂອງຮ້ານ.",
    ],
    beforeTitle: "ກ່ອນລຶບ",
    before: ["ລໍຖ້າໃຫ້ທຸກຄຳສັ່ງຊື້ໄດ້ຮັບສິນຄ້າ ຫຼື ຍົກເລີກກ່ອນ.", "ຖ້າທ່ານມີຮ້ານຄ້າ, ກະລຸນາຕິດຕໍ່ MC Mart ເພື່ອປິດຮ້ານກ່ອນ."],
    noAccessTitle: "ເຂົ້າສູ່ລະບົບບໍ່ໄດ້ແລ້ວບໍ?",
    noAccess: "ຕິດຕໍ່ MC Mart ຈາກເບີໂທທີ່ໃຊ້ກັບບັນຊີ ແລະ ຂໍໃຫ້ພວກເຮົາລຶບ. ພວກເຮົາຈະກວດສອບວ່າເປັນບັນຊີຂອງທ່ານ ແລະ ລຶບພາຍໃນ 30 ວັນ.",
  },
};

export async function generateMetadata(): Promise<Metadata> {
  const t = TEXT[await getLocale()];
  return { title: t.title, description: t.intro };
}

export default async function DeleteAccountPage() {
  const locale = await getLocale();
  const t = TEXT[locale];
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-5 px-4 py-8 text-sm leading-relaxed sm:py-10">
      <header className="flex flex-col gap-3">
        <span className="flex size-12 items-center justify-center rounded-2xl bg-sale/10 text-sale">
          <UserX className="size-6" />
        </span>
        <h1 className="text-2xl font-bold">{t.title}</h1>
        <p className="text-base text-muted-foreground">{t.intro}</p>
      </header>

      <Card icon={Smartphone} title={t.howTitle}>
        <ol className="flex list-decimal flex-col gap-1.5 pl-5">
          {t.how.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ol>
        <Link href={`/${locale}/account/profile`} className="mt-2 w-fit rounded-full bg-primary px-5 py-2 font-semibold text-white hover:opacity-90">
          {t.open}
        </Link>
      </Card>

      <Card icon={Trash2} title={t.removedTitle}>
        <List items={t.removed} />
      </Card>
      <Card icon={Archive} title={t.keptTitle}>
        <List items={t.kept} />
      </Card>
      <Card icon={MessageCircle} title={t.beforeTitle}>
        <List items={t.before} />
      </Card>

      <Card icon={Phone} title={t.noAccessTitle}>
        <p>{t.noAccess}</p>
        <div className="flex flex-wrap gap-2">
          <a href={MC_MART_CONTACT.whatsapp} className="rounded-full bg-[#25D366] px-4 py-2 font-semibold text-white hover:opacity-90">
            WhatsApp {MC_MART_CONTACT.phoneLabel}
          </a>
          <a href={`tel:${MC_MART_CONTACT.phone}`} className="rounded-full border border-border bg-card px-4 py-2 font-semibold hover:bg-muted">
            {MC_MART_CONTACT.phoneLabel}
          </a>
        </div>
      </Card>
    </div>
  );
}

function Card({ icon: Icon, title, children }: { icon: typeof Phone; title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-3 rounded-2xl bg-card p-5 shadow-sm ring-1 ring-border">
      <h2 className="flex items-center gap-2 text-base font-semibold">
        <Icon className="size-4.5 text-primary" />
        {title}
      </h2>
      {children}
    </section>
  );
}

function List({ items }: { items: string[] }) {
  return (
    <ul className="flex list-disc flex-col gap-1.5 pl-5">
      {items.map((s) => (
        <li key={s}>{s}</li>
      ))}
    </ul>
  );
}
