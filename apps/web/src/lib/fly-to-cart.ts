/**
 * "Sent to the cart": a round copy of the product photo flies in an arc from `from` (the
 * button pressed) to the cart icon on screen, which then gives a small bounce. Cart icons
 * mark themselves with `data-cart-target`; the first one visible is used (header on
 * computers, bottom tab bar or header on phones). Nothing visible → nothing happens.
 * `target` picks other landing spots, e.g. MC Superstore's Checkout button.
 */
export function flyToCart(from: HTMLElement | null, imageUrl?: string | null, target: string = "[data-cart-target]") {
  if (!from || typeof document === "undefined") return;
  const to = [...document.querySelectorAll<HTMLElement>(target)].find((el) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  });
  if (!to) return;

  const bump = () =>
    to.animate([{ transform: "scale(1)" }, { transform: "scale(1.25)" }, { transform: "scale(0.95)" }, { transform: "scale(1)" }], {
      duration: 450,
      easing: "ease-out",
    });
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    bump();
    return;
  }

  const a = from.getBoundingClientRect();
  const b = to.getBoundingClientRect();
  const size = 64;
  const startX = a.left + a.width / 2 - size / 2;
  const startY = a.top + a.height / 2 - size / 2;
  const dx = b.left + b.width / 2 - (startX + size / 2);
  const dy = b.top + b.height / 2 - (startY + size / 2);

  const flyer = document.createElement(imageUrl ? "img" : "div");
  if (imageUrl) (flyer as HTMLImageElement).src = imageUrl;
  flyer.setAttribute("aria-hidden", "true");
  Object.assign(flyer.style, {
    position: "fixed",
    left: `${startX}px`,
    top: `${startY}px`,
    width: `${size}px`,
    height: `${size}px`,
    borderRadius: "9999px",
    objectFit: "cover",
    background: "var(--primary)",
    border: "3px solid #fff",
    boxShadow: "0 8px 24px rgb(0 0 0 / 0.25)",
    zIndex: "100",
    pointerEvents: "none",
  });
  document.body.append(flyer);

  // Up and over: the middle point rises above the straight line, so it travels in an arc.
  const lift = Math.min(160, Math.abs(dx) * 0.3 + 60);
  const flight = flyer.animate(
    [
      { transform: "translate(0, 0) scale(1)", opacity: 1 },
      { transform: `translate(${dx * 0.45}px, ${dy * 0.45 - lift}px) scale(0.75)`, opacity: 1, offset: 0.45 },
      { transform: `translate(${dx}px, ${dy}px) scale(0.2)`, opacity: 0.5 },
    ],
    { duration: 750, easing: "cubic-bezier(0.45, 0, 0.55, 1)" },
  );
  flight.onfinish = () => {
    flyer.remove();
    bump();
  };
  flight.oncancel = () => flyer.remove();
}
