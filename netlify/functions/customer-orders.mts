import type { Config } from "@netlify/functions";
import { getUser } from "@netlify/identity";
import { desc, ilike } from "drizzle-orm";
import { db } from "../../db/index.js";
import { orders } from "../../db/schema.js";

// Only return orders belonging to the signed-in, verified Identity email.
// Existing guest orders are matched by email, so no order-table migration is required.
export default async (req: Request) => {
  if (req.method !== "GET") return Response.json({ error: "Method not allowed." }, { status: 405 });
  const user = await getUser();
  if (!user?.email || !(user.confirmedAt || user.confirmed_at || user.email_verified)) return Response.json({ error: "Please confirm your email address before viewing orders." }, { status: 401 });
  const rows = await db.select({
    ref: orders.ref, name: orders.name, email: orders.email, items: orders.items,
    subtotal: orders.subtotal, shipping: orders.shipping, total: orders.total,
    status: orders.status, shipment: orders.shipment, createdAt: orders.createdAt,
  }).from(orders).where(ilike(orders.email, user.email)).orderBy(desc(orders.createdAt)).limit(100);
  return Response.json({ orders: rows }, { headers: { "cache-control": "no-store, private" } });
};
export const config: Config = { path: "/api/customer/orders" };
