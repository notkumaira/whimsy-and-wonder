import type { Config } from "@netlify/functions";
import { cartItems, quote } from "../../lib/shipping.js";

// Delivery options and prices for the customer's basket and address.
export default async (req: Request) => {
  const { address, items } = await req.json().catch(() => ({}));
  try {
    return Response.json(await quote(address, await cartItems(Array.isArray(items) ? items : [])));
  } catch (e) {
    console.error(e);
    return Response.json({ error: "We couldn’t get delivery prices for that address. Check it and try again." }, { status: 502 });
  }
};

export const config: Config = { path: "/api/shipping/rates", method: "POST", rateLimit: { windowLimit: 30, windowSize: 60, aggregateBy: ["ip", "domain"] } };
