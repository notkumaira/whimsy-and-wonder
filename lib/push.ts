import { createPrivateKey, generateKeyPairSync, sign } from "node:crypto";
import { eq } from "drizzle-orm";
import { db } from "../db/index.js";
import { settings } from "../db/schema.js";
import { ADMIN_EMAILS } from "./admins.js";

// Web Push for the admin app, with no extra packages. The push carries no message body: the service
// worker (sw.js) wakes up, asks /api/admin/latest-order for the details and shows the notification.
// That also means nothing about an order ever passes through Google, Apple or Mozilla's push servers.

type Vapid = { publicKey: string; privateJwk: JsonWebKey };
type Sub = { endpoint: string; addedAt: string };

const b64u = (v: Buffer | string) => Buffer.from(v).toString("base64url");

async function read<T>(key: string): Promise<T | undefined> {
  const [row] = await db.select().from(settings).where(eq(settings.key, key));
  return row?.value as T | undefined;
}
const write = (key: string, value: Record<string, any>) =>
  db.insert(settings).values({ key, value }).onConflictDoUpdate({ target: settings.key, set: { value } });

// The signing key pair is created once, the first time anything asks for it, and kept in the settings table.
export async function getVapid(): Promise<Vapid> {
  const existing = await read<Vapid>("vapid");
  if (existing?.publicKey) return existing;
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = privateKey.export({ format: "jwk" });
  const publicKey = b64u(Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x!, "base64url"), Buffer.from(jwk.y!, "base64url")]));
  await db.insert(settings).values({ key: "vapid", value: { publicKey, privateJwk: jwk } }).onConflictDoNothing();
  return (await read<Vapid>("vapid"))!;
}

// Only the real browser push services are accepted, so a saved address can't point the server somewhere else.
const PUSH_HOSTS = [".googleapis.com", ".mozilla.com", ".push.apple.com", ".notify.windows.com"];
const validEndpoint = (endpoint: string) => {
  try {
    const u = new URL(endpoint);
    return u.protocol == "https:" && PUSH_HOSTS.some((h) => u.hostname.endsWith(h));
  } catch {
    return false;
  }
};

const getSubs = async () => (await read<{ subs: Sub[] }>("push-subscriptions"))?.subs ?? [];

export async function addSubscription(endpoint: string) {
  if (!validEndpoint(endpoint)) return false;
  const subs = (await getSubs()).filter((s) => s.endpoint != endpoint);
  await write("push-subscriptions", { subs: [...subs, { endpoint, addedAt: new Date().toISOString() }].slice(-10) });
  return true;
}

export async function removeSubscription(endpoint: string) {
  await write("push-subscriptions", { subs: (await getSubs()).filter((s) => s.endpoint != endpoint) });
}

// Tells every signed-up admin device that an order has come in. Never throws: a failed
// notification must not stop an order from being saved.
export async function notifyAdmins() {
  try {
    const subs = await getSubs();
    if (!subs.length) return;
    const vapid = await getVapid();
    const key = createPrivateKey({ key: vapid.privateJwk, format: "jwk" });
    const gone = new Set<string>();
    await Promise.all(
      subs.map(async (s) => {
        try {
          const claims = { aud: new URL(s.endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: "mailto:" + ADMIN_EMAILS[0] };
          const unsigned = b64u(JSON.stringify({ typ: "JWT", alg: "ES256" })) + "." + b64u(JSON.stringify(claims));
          const jwt = unsigned + "." + b64u(sign("sha256", Buffer.from(unsigned), { key, dsaEncoding: "ieee-p1363" }));
          const r = await fetch(s.endpoint, { method: "POST", headers: { Authorization: `vapid t=${jwt}, k=${vapid.publicKey}`, TTL: "86400", Urgency: "high" } });
          if (r.status == 404 || r.status == 410) gone.add(s.endpoint);
          else if (!r.ok) console.error("Order alert push failed:", r.status, await r.text());
        } catch (e) {
          console.error("Order alert push failed:", e);
        }
      }),
    );
    if (gone.size) await write("push-subscriptions", { subs: (await getSubs()).filter((s) => !gone.has(s.endpoint)) });
  } catch (e) {
    console.error("Order alerts could not be sent:", e);
  }
}
