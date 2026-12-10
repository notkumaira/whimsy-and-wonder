import type { Config } from "@netlify/functions";
import { getUser } from "@netlify/identity";
import { desc, sql } from "drizzle-orm";
import { db } from "../../db/index.js";
import { orders } from "../../db/schema.js";

// A valid Netlify Identity JWT is required. Netlify's getUser() verifies the
// signed-in session; it does not consistently expose email-confirmation fields
// in the decoded user object, so do not reject authenticated customers based
// on confirmedAt/email_verified properties that may be absent.
export default async (req: Request) => {
  if (req.method !== "GET") return Response.json({ error: "Method not allowed." }, { status: 405 });
  const user = await getUser();
  if (!user?.email) return Response.json({ error: "Please sign in to view your orders." }, { status: 401 });
  const rows = await db.select({
    ref: orders.ref, name: orders.name, email: orders.email, items: orders.items,
    subtotal: orders.subtotal, shipping: orders.shipping, total: orders.total,
    status: orders.status, shipment: orders.shipment, createdAt: orders.createdAt,
  }).from(orders).where(sql`lower(${orders.email}) = ${user.email.trim().toLowerCase()}`).orderBy(desc(orders.createdAt)).limit(100);
  return Response.json({ orders: rows }, { headers: { "cache-control": "no-store, private" } });
};
export const config: Config = { path: "/api/customer/orders" };
