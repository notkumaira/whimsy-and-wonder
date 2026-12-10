import type { Config } from "@netlify/functions";
import { db } from "../../db/index.js";
import { orders } from "../../db/schema.js";
import { addressOk, cartItems, isArmCuff, quote } from "../../lib/shipping.js";
import { esc, sendOrderReceived, sendStoreEmail } from "../../lib/resend.js";
import { notifyAdmins } from "../../lib/push.js";

const str = (v: unknown, n = 300) => String(v ?? "").trim().slice(0, n);

// Saves the order before the customer pays on Yoco. Prices are worked out here, not trusted from the browser.
export default async (req: Request) => {
  const b = await req.json().catch(() => ({}));
  // Honeypot: real customers never see or fill the hidden "website" field. Pretend it worked without saving or emailing.
  if (str(b.website)) return Response.json({ ref: "WW" + Math.floor(100000 + Math.random() * 900000), total: 0 }, { status: 201 });
  const name = str(b.name), email = str(b.email), phone = str(b.phone);
  if (!name || !/^\S+@\S+\.\S+$/.test(email) || !phone) return Response.json({ error: "Please fill in your name, email and phone." }, { status: 400 });

  const lines: unknown[] = Array.isArray(b.items) ? b.items : [];
  const items = await cartItems(lines);
  if (!items.length || items.length != lines.length) return Response.json({ error: "Something in your basket is no longer available. Please refresh and try again." }, { status: 409 });

  if (items.some((i) => isArmCuff(i.name) && !i.measurement)) return Response.json({ error: "Please add your arm measurement for each arm cuff in your basket." }, { status: 400 });

  const a = b.address || {};
  const address = { street_address: str(a.street_address), local_area: str(a.local_area), city: str(a.city), zone: str(a.zone), code: str(a.code, 10) };
  let q;
  try { q = await quote(address, items); } catch (e) {
    console.error(e);
    return Response.json({ error: "We couldn’t confirm the delivery price. Please try again." }, { status: 502 });
  }
  const shipping = q.options.find((o: any) => o.key == b.shipping);
  if (!shipping) return Response.json({ error: "Please choose a delivery option again; prices may have changed." }, { status: 409 });
  if (shipping.needsAddress && !addressOk(address)) return Response.json({ error: "Please fill in your full delivery address." }, { status: 400 });
  const note = str(b.note, 500);
  if (shipping.needsNote && !note) return Response.json({ error: "Please tell us your preferred PAXI store or collection area." }, { status: 400 });

  const subtotal = items.reduce((s, i) => s + i.price, 0), total = subtotal + shipping.price;
  let ref = "";
  for (let tries = 0; tries < 5 && !ref; tries++) {
    const candidate = "WW" + Math.floor(100000 + Math.random() * 900000);
    try {
      await db.insert(orders).values({ ref: candidate, name, email, phone, address, note, items, subtotal, shipping: { ...shipping, live: q.live, parcel: q.parcel }, total });
      ref = candidate;
    } catch (e: any) {
      if (!String(e?.cause?.code ?? e?.code).includes("23505")) { console.error(e); break; }
    }
  }
  if (!ref) return Response.json({ error: "We couldn’t save your order. Please try again." }, { status: 500 });

  // The order is saved; a failed email or push alert must not make the customer retry and create a duplicate.
  try {
    const receiptOrder = { ref, name, email, items, subtotal, shipping, total };
    await sendOrderReceived(receiptOrder);
    const adminEmail = process.env.STORE_NOTIFICATION_EMAIL;
    if (adminEmail) await sendStoreEmail({ to: adminEmail, subject: `New Whimsy & Wonder order ${ref}`, replyTo: email, html: `<h2>New order received</h2><p><strong>${esc(ref)}</strong></p><p>${esc(name)} · ${esc(email)} · ${esc(phone)}</p><p>${items.map((item) => `${esc(item.name)} × 1`).join("<br>")}</p><p>Total: R${total.toFixed(2)}</p><p>Shipping: ${esc(shipping.name)}</p>` });
    await notifyAdmins();
  } catch (e) {
    console.error("Order notifications failed:", e);
  }
  return Response.json({ ref, total }, { status: 201 });
};

export const config: Config = { path: "/api/orders", method: "POST", rateLimit: { windowLimit: 5, windowSize: 60, aggregateBy: ["ip", "domain"] } };
