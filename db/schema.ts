import { pgTable, uuid, text, integer, doublePrecision, timestamp, jsonb } from "drizzle-orm/pg-core";

export const products = pgTable("products", {
  id: uuid().primaryKey().defaultRandom(),
  name: text().notNull(),
  category: text().notNull().default("Thrift"),
  price: doublePrecision().notNull().default(0),
  status: text().notNull().default("Available"),
  description: text(),
  images: text().array().notNull().default([]),
  // Parcel size used to price and book courier delivery: small, medium or large.
  parcel: text().notNull().default("small"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const reviews = pgTable("reviews", {
  id: uuid().primaryKey().defaultRandom(),
  name: text().notNull(),
  rating: integer().notNull().default(5),
  source: text().default("Website"),
  text: text().notNull(),
  images: text().array().notNull().default([]),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const orders = pgTable("orders", {
  id: uuid().primaryKey().defaultRandom(),
  ref: text().notNull().unique(),
  name: text().notNull(),
  email: text().notNull(),
  phone: text().notNull(),
  address: jsonb().$type<Record<string, string>>().notNull(),
  note: text(),
  items: jsonb().$type<{ id: string; name: string; price: number; parcel: string; measurement?: string }[]>().notNull(),
  subtotal: doublePrecision().notNull(),
  shipping: jsonb().$type<Record<string, any>>().notNull(),
  total: doublePrecision().notNull(),
  // awaiting-payment, paid, shipped or cancelled
  status: text().notNull().default("awaiting-payment"),
  shipment: jsonb().$type<Record<string, any>>(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const settings = pgTable("settings", {
  key: text().primaryKey(),
  value: jsonb().$type<Record<string, any>>().notNull(),
});
