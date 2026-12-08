"use server";

import { API_URL } from "./api";
import { clientHeaders } from "./client-headers";
import { getSessionToken } from "./session";
import type { SuperstoreOrder, SuperstoreQuote, WeeklyBasket } from "./superstore";

/** A Superstore call's result; `error` is the API's code (see SUPERSTORE_TEXT errors). */
export type SuperstoreResult<T> = { ok: true; data: T } | { ok: false; error: string };

async function call<T>(method: "GET" | "POST" | "PATCH" | "DELETE", path: string, body?: unknown): Promise<SuperstoreResult<T>> {
  const token = await getSessionToken();
  if (!token) return { ok: false, error: "UNAUTHENTICATED" };
  try {
    const res = await fetch(`${API_URL}${path}`, {
      method,
      headers: {
        ...(await clientHeaders()),
        Authorization: `Bearer ${token}`,
        ...(body !== undefined && !(body instanceof FormData) && { "Content-Type": "application/json" }),
      },
      body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body),
      cache: "no-store",
    });
    const json = await res.json().catch(() => null);
    if (res.ok) return { ok: true, data: json as T };
    return { ok: false, error: (json?.code as string | undefined) ?? (res.status === 401 ? "UNAUTHENTICATED" : "generic") };
  } catch {
    return { ok: false, error: "generic" };
  }
}

export async function superstoreQuote(selection: { addressId?: string; day?: string; slotId?: string }) {
  return call<SuperstoreQuote>("POST", "/me/superstore/checkout/quote", selection);
}

export async function placeSuperstoreOrder(input: {
  addressId: string;
  day: string;
  slotId: string;
  latitude?: number;
  longitude?: number;
  expectedTotal: number;
  slipKeys: string[];
  note?: string;
  acceptTerms: boolean;
}) {
  return call<{ orderNumber: string; shopOrders: string[]; day: string; slot: string }>("POST", "/me/superstore/checkout", input);
}

export async function updateSuperstoreLine(itemId: string, body: { note?: string; substitute?: boolean }) {
  return call<{ ok: true }>("PATCH", `/me/superstore/cart/${encodeURIComponent(itemId)}`, body);
}

export async function superstoreOrder(number: string) {
  return call<SuperstoreOrder>("GET", `/me/superstore/orders/${encodeURIComponent(number)}`);
}

export async function redeliverSuperstore(number: string, body: { day: string; slotId: string; slipKey: string }) {
  return call<SuperstoreOrder>("POST", `/me/superstore/orders/${encodeURIComponent(number)}/redeliver`, body);
}

/** `file` in the form data: a photo for a freshness claim. */
export async function uploadClaimPhoto(form: FormData) {
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) return { ok: false, error: "INVALID_IMAGE" } as const;
  const upload = new FormData();
  upload.set("file", file);
  return call<{ key: string }>("POST", "/me/superstore/claim-photos", upload);
}

export async function sendClaim(number: string, body: { itemIds: string[]; reason: string; photoKeys: string[] }) {
  return call<SuperstoreOrder>("POST", `/me/superstore/orders/${encodeURIComponent(number)}/claims`, body);
}

export async function buyAgain() {
  return call<{ added: number; skipped: number }>("POST", "/me/superstore/buy-again", {});
}

export async function addBasket(id: string) {
  return call<{ added: number; skipped: number }>("POST", `/me/superstore/baskets/${encodeURIComponent(id)}/add`);
}

export async function weeklyBaskets() {
  return call<WeeklyBasket[]>("GET", "/me/superstore/subscriptions");
}

export async function saveWeekly(body: { weekday: number; slotId: string }) {
  return call<WeeklyBasket[]>("POST", "/me/superstore/subscriptions", body);
}

export async function updateWeekly(id: string, body: { isActive?: boolean }) {
  return call<WeeklyBasket[]>("PATCH", `/me/superstore/subscriptions/${encodeURIComponent(id)}`, body);
}

export async function removeWeekly(id: string) {
  return call<WeeklyBasket[]>("DELETE", `/me/superstore/subscriptions/${encodeURIComponent(id)}`);
}

export async function fillWeekly(id: string) {
  return call<{ added: number; slotId: string }>("POST", `/me/superstore/subscriptions/${encodeURIComponent(id)}/fill`);
}
