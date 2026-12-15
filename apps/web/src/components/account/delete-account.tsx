"use client";

import type { Locale } from "@talad/shared";
import { LoaderCircle, TriangleAlert, UserX } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import type { Dictionary } from "@/app/[lang]/dictionaries";
import { deleteAccount } from "@/lib/auth-actions";
import { disablePush } from "@/lib/web-push";
import { Modal } from "../auth/modal";
import { useSession } from "../auth/session-provider";

type Dicts = Pick<Dictionary, "auth" | "account">;

/**
 * Profile page's "Delete account" row and its confirmation (Google Play requires deletion in
 * the app and on the web). Refused while the customer owns a shop or has orders on the way.
 */
export function DeleteAccountButton({ locale, dict }: { locale: Locale; dict: Dicts }) {
  const a = dict.account;
  const { setCustomer } = useSession();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [sure, setSure] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function close() {
    setOpen(false);
    setSure(false);
    setError(null);
  }

  function confirm() {
    setError(null);
    startTransition(async () => {
      const res = await deleteAccount();
      if (!res.ok) {
        setError(res.error === "OWNS_SHOP" ? a.accountDeleteOwnsShop : res.error === "OPEN_ORDERS" ? a.accountDeleteOpenOrders : a.accountDeleteFailed);
        return;
      }
      // The server already dropped this account's push subscriptions; stop this browser's too.
      await disablePush(async () => {});
      setCustomer(null);
      router.push(`/${locale}`);
      router.refresh();
    });
  }

  return (
    <>
      <section className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-card px-4 py-3.5 shadow-sm ring-1 ring-border">
        <div className="min-w-0">
          <p className="font-medium">{a.accountDelete}</p>
          <p className="text-sm text-muted-foreground">{a.accountDeleteHint}</p>
        </div>
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="flex h-9 shrink-0 items-center gap-1.5 rounded-full border border-sale/40 px-4 text-sm font-semibold text-sale transition-colors hover:bg-sale/5"
        >
          <UserX className="size-4" />
          {a.accountDelete}
        </button>
      </section>

      <Modal open={open} onClose={close} closeLabel={dict.auth.close} size="sm">
        <div className="flex flex-col items-center gap-4 text-center">
          <span className="flex size-14 items-center justify-center rounded-2xl bg-sale/10 text-sale">
            <UserX className="size-7" />
          </span>
          <div>
            <h2 className="text-xl font-bold">{a.accountDeleteTitle}</h2>
            <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{a.accountDeleteBody}</p>
          </div>
          <label className="flex w-full cursor-pointer items-center gap-3 rounded-xl bg-muted px-3 py-2.5 text-left text-sm font-medium">
            <input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} className="size-5 shrink-0 accent-sale" />
            {a.accountDeleteConfirm}
          </label>
          {error && (
            <p role="alert" className="flex items-start gap-1.5 text-left text-sm font-medium text-sale">
              <TriangleAlert className="mt-0.5 size-4 shrink-0" />
              {error}
            </p>
          )}
          <div className="mt-1 grid w-full grid-cols-2 gap-3">
            <button type="button" onClick={close} className="h-11 rounded-full border border-border font-semibold transition-colors hover:bg-muted">
              {a.cancel}
            </button>
            <button
              type="button"
              disabled={!sure || pending}
              onClick={confirm}
              className="flex h-11 items-center justify-center gap-2 rounded-full bg-sale font-semibold text-white transition hover:brightness-110 disabled:opacity-50"
            >
              {pending && <LoaderCircle className="size-4 animate-spin" />}
              {a.accountDelete}
            </button>
          </div>
        </div>
      </Modal>
    </>
  );
}
