import { eq, inArray } from "drizzle-orm";
import { db } from "../db/index.js";
import { products, settings } from "../db/schema.js";

// Used when Bob Go isn't connected yet. needsAddress: door delivery, otherwise the customer names a pickup point.
// Manual shipping options. PAXI prices are shown as published estimates; final acceptance and bag fit are confirmed when Humaira books the parcel.
export const FIXED = [
  { key: "market", name: "Free collection at an upcoming market", description: "Choose this if you can collect at one of our upcoming market dates. We’ll contact you to arrange the market and collection time.", price: 0, needsAddress: false, needsNote: false, type: "market" },
  { key: "paxi-standard", name: "PAXI Standard", description: "Store-to-store · estimated 7–9 business days · up to 5 kg, subject to bag fit", price: 59.95, needsAddress: false, needsNote: true, type: "manual" },
  { key: "paxi-large", name: "PAXI Large", description: "Store-to-store · estimated 7–9 business days · up to 10 kg, subject to bag fit", price: 109.95, needsAddress: false, needsNote: true, type: "manual" },
  { key: "courier-quote", name: "Other courier delivery", description: "Enter your full delivery address. We’ll confirm the courier and shipping cost with you before dispatch. Shipping is invoiced separately.", price: 0, needsAddress: true, needsNote: false, type: "quote", needsQuote: true },
];

// Packed size and weight of one item, by the parcel size chosen on the admin page.
export const PARCELS: Record<string, { l: number; w: number; h: number; kg: number }> = {
  small: { l: 30, w: 20, h: 5, kg: 0.5 },
  medium: { l: 35, w: 25, h: 15, kg: 2 },
  large: { l: 50, w: 40, h: 30, kg: 5 },
};
const dims = (p: string) => PARCELS[p] || PARCELS.small;

export type Address = { street_address: string; local_area: string; city: string; zone: string; code: string };
export type Item = { id: string; name: string; price: number; parcel: string; measurement?: string };

const apiKey = () => process.env.BOBGO_API_KEY;
const base = () => (process.env.BOBGO_SANDBOX == "true" ? "https://api.sandbox.bobgo.co.za/v2" : "https://api.bobgo.co.za/v2");

export async function bobgo(path: string, body?: unknown) {
  const r = await fetch(base() + path, {
    method: body ? "POST" : "GET",
    headers: { authorization: "Bearer " + apiKey(), "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error("Bob Go: " + (data.message || r.statusText));
  return data;
}

export const LOCATION_KEYS = ["street_address", "local_area", "city", "zone", "code", "contact_name", "contact_phone", "contact_email", "instructions"];
export type Location = Record<string, string>;

// Saved pickup (collection) locations and the one the courier collects from right now.
// Older sites stored a single address directly; that becomes the first location.
export async function getLocations(): Promise<{ locations: Location[]; active: string }> {
  const [row] = await db.select().from(settings).where(eq(settings.key, "shipping"));
  const v = (row?.value || {}) as Record<string, any>;
  if (Array.isArray(v.locations)) return { locations: v.locations, active: v.active || v.locations[0]?.id || "" };
  const old = v.street_address ? [{ id: "main", label: "Main", ...v }] : [];
  return { locations: old, active: old[0]?.id || "" };
}
export async function saveLocations(locations: Location[], active: string) {
  const value = { locations, active: locations.some((l) => l.id == active) ? active : locations[0]?.id || "" };
  await db.insert(settings).values({ key: "shipping", value }).onConflictDoUpdate({ target: settings.key, set: { value } });
  return value;
}
// The active pickup location.
export async function getShippingSettings() {
  const { locations, active } = await getLocations();
  return locations.find((l) => l.id == active) || locations[0] || {};
}

export const collectionAddress = (s: Record<string, string>) => ({
  type: "residential", company: "Whimsy & Wonder", street_address: s.street_address, local_area: s.local_area,
  city: s.city, zone: s.zone, country: "ZA", code: s.code,
});

// Live prices need both the API key and a pickup location saved on the admin page.
export async function liveSettings() {
  if (!apiKey()) return null;
  const s = await getShippingSettings();
  return s.street_address && s.city && s.code ? s : null;
}

// Crafts are made to order, so they never sell out. Arm cuffs are made to the customer's arm measurement.
export const isCraft = (category: string) => category == "Crafts";
export const isArmCuff = (name: string) => /arm\s*cuff/i.test(name);

// One basket line per entry. Lines are product ids, or { id, measurement } for arm cuffs. Arm cuffs can be
// added more than once (each with its own measurement); anything else counts once. Sold items are dropped.
export async function cartItems(lines: unknown[]): Promise<Item[]> {
  const ls = lines.slice(0, 50).map((l: any) => ({ id: String(l?.id ?? l), measurement: l?.measurement == null ? "" : String(l.measurement).trim().slice(0, 40) }));
  const uuids = [...new Set(ls.map((l) => l.id))].filter((id) => /^[0-9a-f-]{36}$/i.test(id));
  if (!uuids.length) return [];
  const rows = new Map((await db.select().from(products).where(inArray(products.id, uuids))).map((p) => [p.id, p]));
  const seen = new Set<string>();
  return ls.flatMap(({ id, measurement }) => {
    const p = rows.get(id);
    if (!p || (p.status == "Sold" && !isCraft(p.category))) return [];
    const arm = isArmCuff(p.name);
    if (!arm && seen.has(id)) return [];
    seen.add(id);
    return [{ id: p.id, name: p.name, price: p.price, parcel: p.parcel, ...(arm ? { measurement } : {}) }];
  });
}

// Estimate one combined parcel by stacking the item's preset parcels. This is a planning estimate;
// the final packed parcel may differ depending on how fragile or irregular items are arranged.
export const cartParcel = (items: Item[]) => {
  const parts = items.map((i) => dims(i.parcel));
  return {
    length_cm: parts.length ? Math.max(...parts.map((d) => d.l)) : 0,
    width_cm: parts.length ? Math.max(...parts.map((d) => d.w)) : 0,
    height_cm: parts.reduce((sum, d) => sum + d.h, 0),
    weight_kg: Number(parts.reduce((sum, d) => sum + d.kg, 0).toFixed(2)),
    item_count: items.length,
  };
};

export const parcelsFor = (items: Item[]) => {
  const p = cartParcel(items);
  return p.item_count ? [{ description: "Whimsy & Wonder order", submitted_length_cm: p.length_cm, submitted_width_cm: p.width_cm, submitted_height_cm: p.height_cm, submitted_weight_kg: p.weight_kg }] : [];
};

export const addressOk = (a?: Partial<Address>) => !!(a && a.street_address && a.local_area && a.city && a.zone && a.code);

// Delivery options for a cart. Live Bob Go prices when connected, otherwise the fixed list.
export async function quote(address: Partial<Address> | undefined, items: Item[]) {
  const s = await liveSettings();
  if (!s) { const parcel = cartParcel(items); const options = FIXED.filter((o) => o.key == "market" || o.key == "courier-quote" || (o.key == "paxi-standard" && parcel.weight_kg <= 5) || (o.key == "paxi-large" && parcel.weight_kg > 5 && parcel.weight_kg <= 10)); return { live: false, options, parcel }; }
  if (!addressOk(address) || !items.length) return { live: true, options: [] };
  const total = items.reduce((a, i) => a + i.price, 0);
  const res = await bobgo("/rates-at-checkout", {
    collection_address: collectionAddress(s),
    delivery_address: { type: "residential", country: "ZA", ...address },
    items: items.map((i) => { const d = dims(i.parcel); return { description: i.name, sku: i.id, price: i.price, quantity: 1, length_cm: d.l, width_cm: d.w, height_cm: d.h, weight_kg: d.kg }; }),
    order_total_price: total,
    declared_value: total,
  });
  const options = (res.rates || [])
    .sort((a: any, b: any) => (a.service_level_priority ?? 0) - (b.service_level_priority ?? 0))
    .map((r: any) => ({
      key: `${r.id}:${r.type}:${r.pickup_point_location_id || ""}:${r.service_level_code || ""}`,
      name: r.service_name,
      description: [r.description, r.max_delivery_date && "Arrives by " + r.max_delivery_date].filter(Boolean).join(" · "),
      price: Number(r.total_price),
      needsAddress: true,
      type: r.type,
      provider_slug: r.provider_slug,
      service_level_code: r.service_level_code,
      pickup_point_location_id: r.pickup_point_location_id,
    }));
  return { live: true, options, parcel: cartParcel(items) };
}

const split = (n: string) => { const [first, ...rest] = n.trim().split(/\s+/); return { first, last: rest.join(" ") || first }; };

// Books the courier for a paid order: gets courier quotes, picks the service the customer chose
// (or the cheapest door-to-door one if their option was priced by a rule), then creates the shipment.
export async function bookShipment(o: { ref: string; name: string; email: string; phone: string; address: Record<string, string>; items: Item[]; subtotal: number; shipping: Record<string, any> }) {
  const s = await liveSettings();
  if (!s) throw new Error("Connect Bob Go and choose a pickup location in the Shipping tab first.");
  const sh = o.shipping;
  const pickup = sh.type == "pickup-point" && sh.pickup_point_location_id;
  if (!sh.live && !sh.needsAddress) throw new Error("This order was placed before Bob Go was connected and goes to a pickup point the customer chose by name. Please book it on the Bob Go dashboard.");
  if (!addressOk(o.address as Partial<Address>)) throw new Error("This order has no full delivery address.");

  const c = split(s.contact_name || "Whimsy & Wonder"), d = split(o.name);
  const common = {
    collection_address: collectionAddress(s),
    ...(pickup ? { delivery_pickup_point_location_id: sh.pickup_point_location_id } : { delivery_address: { type: "residential", country: "ZA", ...o.address } }),
    parcels: parcelsFor(o.items),
    declared_value: o.subtotal,
    collection_contact_name: c.first, collection_contact_surname: c.last,
    collection_contact_mobile_number: s.contact_phone, collection_contact_email: s.contact_email || undefined,
    delivery_contact_name: d.first, delivery_contact_surname: d.last,
    delivery_contact_mobile_number: o.phone, delivery_contact_email: o.email,
  };
  const rates = await bobgo("/rates", {
    ...common,
    timeout: 15000,
    ...(pickup ? { pickup_point_provider_slug: sh.provider_slug } : sh.provider_slug ? { providers: [sh.provider_slug] } : {}),
    ...(sh.service_level_code ? { service_levels: [sh.service_level_code] } : {}),
  });
  const options = (rates.provider_rate_requests || []).flatMap((p: any) =>
    (p.responses || []).filter((r: any) => r.status == "success").map((r: any) => ({ provider_slug: p.provider_slug, provider_name: p.provider_name, service_level_code: r.service_level_code, amount: Number(r.rate_amount) })));
  const pick = options.find((r: any) => sh.service_level_code && r.service_level_code == sh.service_level_code && (!sh.provider_slug || r.provider_slug == sh.provider_slug))
    || (!sh.service_level_code && options.sort((a: any, b: any) => a.amount - b.amount)[0]);
  if (!pick) throw new Error("No courier could quote this delivery right now. Try again in a few minutes, or book it on the Bob Go dashboard.");

  const ship = await bobgo("/shipments", {
    ...common,
    provider_slug: pick.provider_slug,
    service_level_code: pick.service_level_code,
    selected_rate_request_id: rates.id,
    custom_order_number: o.ref,
    instructions_collection: s.instructions || undefined,
  });
  return { ...shipmentInfo(ship, pick.provider_name), from: s.label || "" };
}

export const shipmentInfo = (x: any, provider?: string) => ({
  id: x.id, tracking_reference: x.tracking_reference, provider_tracking_reference: x.provider_tracking_reference,
  provider: provider || x.provider_name || x.provider_slug, service_level_code: x.service_level_code,
  submission_status: x.submission_status, status: x.status, failed_reason: x.failed_reason || null, charged_amount: x.charged_amount ?? null,
});

export async function refreshShipment(ref: string, prev: Record<string, any>) {
  const res = await bobgo("/shipments?tracking_reference=" + encodeURIComponent(ref));
  const x = res.shipments?.[0];
  return x ? { ...prev, ...shipmentInfo(x, prev.provider) } : prev;
}

export async function waybillUrl(ref: string) {
  const res = await bobgo("/shipments/waybill?tracking_references=" + encodeURIComponent(JSON.stringify([ref])));
  if (res.download_url) return res.download_url as string;
  const st = res.shipments?.[0];
  throw new Error(st?.failed_reason || "The waybill isn’t ready yet. The courier is still accepting the shipment; try again in a minute.");
}
