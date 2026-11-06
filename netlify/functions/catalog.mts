import type { Config } from "@netlify/functions";
import { desc } from "drizzle-orm";
import { db } from "../../db/index.js";
import { products, reviews } from "../../db/schema.js";

export default async () => {
  const [p, r] = await Promise.all([
    db.select().from(products).orderBy(desc(products.createdAt)),
    db.select().from(reviews).orderBy(desc(reviews.createdAt)),
  ]);
  return Response.json({ products: p, reviews: r }, { headers: { "cache-control": "no-store" } });
};

export const config: Config = { path: "/api/catalog" };
