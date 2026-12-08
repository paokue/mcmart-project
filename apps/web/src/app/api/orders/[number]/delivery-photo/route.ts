import { proxyPrivateImage } from "@/lib/proxy-image";

/** MC Superstore: the photo the driver took at the door. */
export async function GET(_req: Request, { params }: RouteContext<"/api/orders/[number]/delivery-photo">) {
  const { number } = await params;
  return proxyPrivateImage(`/me/superstore/orders/${encodeURIComponent(number)}/proof`);
}
