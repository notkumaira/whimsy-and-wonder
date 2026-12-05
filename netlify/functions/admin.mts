import type { Config } from "@netlify/functions";
import { getUser } from "@netlify/identity";
import { getStore } from "@netlify/blobs";
import { desc, eq } from "drizzle-orm";
import { db } from "../../db/index.js";
import { orders, products, reviews } from "../../db/schema.js";
import { isAdminEmail } from "../../lib/admins.js";
import { sendOrderStatus } from "../../lib/resend.js";
import { addSubscription, getVapid, removeSubscription } from "../../lib/push.js";
import { bookShipment, getLocations, LOCATION_KEYS, refreshShipment, saveLocations, waybillUrl } from "../../lib/shipping.js";

const TABLES = { products, reviews };
const str = (v: unknown) => (v == null ? undefined : String(v).slice(0, 5000));
const imgs = (v: unknown) => (Array.isArray(v) ? v.slice(0, 5).map(String) : undefined);

// Keep only the fields each table accepts.
function clean(table: string, b: Record<string, unknown>) {
  const row =
    table == "products"
      ? { name: str(b.name), category: str(b.category), price: b.price == null ? undefined : Number(b.price) || 0, status: str(b.status), description: str(b.description), images: imgs(b.images), parcel: ["small", "medium", "large"].includes(String(b.parcel)) ? String(b.parcel) : undefined }
      : { name: str(b.name), rating: b.rating == null ? undefined : Math.min(5, Math.max(1, Math.round(Number(b.rating)) || 5)), source: str(b.source), text: str(b.text), images: imgs(b.images) };
  return Object.fromEntries(Object.entries(row).filter(([, v]) => v !== undefined));
}

export default async (req: Request) => {
  const user = await getUser();
  if (!user || !isAdminEmail(user.email)) return Response.json({ error: "Please sign in with an admin account." }, { status: 401 });

  const [what, id] = new URL(req.url).pathname.replace(/^\/api\/admin\/?/, "").split("/");
  if (what == "me") return Response.json({ email: user.email });

  if (what == "latest-order") {
    const [o] = await db.select({ ref: orders.ref, name: orders.name, total: orders.total, items: orders.items }).from(orders).orderBy(desc(orders.createdAt)).limit(1);
    return Response.json(o ? { ref: o.ref, name: o.name, total: o.total, count: o.items.length } : {}, { headers: { "cache-control": "no-store" } });
  }

  // Order alerts: this device signs up (POST), signs off (DELETE) or asks for the public key it needs to sign up (GET).
  if (what == "push") {
    if (req.method == "POST" || req.method == "DELETE") {
      const endpoint = String((await req.json().catch(() => ({}))).endpoint ?? "");
      if (req.method == "DELETE") {
        await removeSubscription(endpoint);
        return new Response(null, { status: 204 });
      }
      if (!(await addSubscription(endpoint))) return Response.json({ error: "This device can't receive order alerts." }, { status: 400 });
      return Response.json({ ok: true });
    }
    return Response.json({ publicKey: (await getVapid()).publicKey }, { headers: { "cache-control": "no-store" } });
  }

  if (what == "upload" && req.method == "POST") {
    const body = await req.arrayBuffer();
    if (!body.byteLength || body.byteLength > 5e6) return Response.json({ error: "Photo is too large." }, { status: 413 });
    const key = crypto.randomUUID() + ".jpg";
    await getStore({ name: "images", consistency: "strong" }).set(key, body);
    return Response.json({ url: "/img/" + key });
  }

  if (what == "settings") {
    if (req.method == "PUT") {
      const b = await req.json();
      const locations = (Array.isArray(b.locations) ? b.locations : []).slice(0, 20).map((l: any, i: number) => ({
        id: String(l.id || crypto.randomUUID()).slice(0, 60),
        label: String(l.label ?? "").trim().slice(0, 80) || "Location " + (i + 1),
        ...Object.fromEntries(LOCATION_KEYS.map((k) => [k, String(l[k] ?? "").trim().slice(0, 300)])),
      }));
      await saveLocations(locations, String(b.active || ""));
    }
    return Response.json({ ...(await getLocations()), connected: !!process.env.BOBGO_API_KEY, sandbox: process.env.BOBGO_SANDBOX == "true" });
  }

  if (what == "orders") {
    if (req.method == "GET" && !id) return Response.json(await db.select().from(orders).orderBy(desc(orders.createdAt)).limit(200));
    const [o] = id ? await db.select().from(orders).where(eq(orders.id, id)) : [];
    if (!o) return Response.json({ error: "Order not found." }, { status: 404 });
    if (req.method == "DELETE") {
      await db.delete(orders).where(eq(orders.id, id));
      return new Response(null, { status: 204 });
    }
    const action = new URL(req.url).searchParams.get("do");
    try {
      if (req.method == "PUT") {
        const { status } = await req.json();
        if (!["awaiting-payment", "paid", "shipped", "cancelled"].includes(status)) return Response.json({ error: "Unknown status." }, { status: 400 });
        const [row] = await db.update(orders).set({ status }).where(eq(orders.id, id)).returning();
        if (o.status !== status) await sendOrderStatus({ ...row, status });
        return Response.json(row);
      }
      if (action == "fulfil" && req.method == "POST") {
        const b = await req.json();
        const shipment = {
          manual: true,
          provider: String(b.provider || "").trim().slice(0, 100),
          cost: b.cost === "" || b.cost == null ? null : Math.max(0, Number(b.cost) || 0),
          tracking_reference: String(b.tracking_reference || "").trim().slice(0, 150),
          status: String(b.status || "Awaiting dispatch").trim().slice(0, 80),
          dispatched_at: String(b.dispatched_at || "").slice(0, 30),
          notes: String(b.notes || "").trim().slice(0, 1000),
        };
        const [row] = await db.update(orders).set({ shipment }).where(eq(orders.id, id)).returning();
        return Response.json(row);
      }
      if (action == "book" && req.method == "POST") {
        if (o.shipment?.tracking_reference && o.shipment.submission_status != "failed-indefinitely" && o.shipment.submission_status != "no-rates") return Response.json({ error: "This order already has a courier booked." }, { status: 409 });
        const shipment = await bookShipment(o as any);
        const [row] = await db.update(orders).set({ shipment, status: "shipped" }).where(eq(orders.id, id)).returning();
        return Response.json(row);
      }
      if (!o.shipment?.tracking_reference) return Response.json({ error: "No courier has been booked for this order yet." }, { status: 400 });
      if (action == "track") {
        const [row] = await db.update(orders).set({ shipment: await refreshShipment(o.shipment.tracking_reference, o.shipment) }).where(eq(orders.id, id)).returning();
        return Response.json(row);
      }
      if (action == "waybill") return Response.json({ url: await waybillUrl(o.shipment.tracking_reference) });
    } catch (e: any) {
      console.error(e);
      return Response.json({ error: e.message || "Bob Go didn’t respond. Please try again." }, { status: 502 });
    }
    return Response.json({ error: "Method not allowed" }, { status: 405 });
  }

  const t = TABLES[what as keyof typeof TABLES];
  if (!t) return Response.json({ error: "Not found" }, { status: 404 });

  try {
    if (req.method == "POST") {
      const [row] = await db.insert(t).values(clean(what, await req.json()) as any).returning();
      return Response.json(row, { status: 201 });
    }
    if (id && req.method == "PUT") {
      const [row] = await db.update(t).set(clean(what, await req.json())).where(eq(t.id, id)).returning();
      return Response.json(row);
    }
    if (id && req.method == "DELETE") {
      await db.delete(t).where(eq(t.id, id));
      return new Response(null, { status: 204 });
    }
  } catch (e) {
    return Response.json({ error: "Couldn’t save that. Check the fields and try again." }, { status: 400 });
  }
  return Response.json({ error: "Method not allowed" }, { status: 405 });
};

export const config: Config = { path: "/api/admin/*" };
