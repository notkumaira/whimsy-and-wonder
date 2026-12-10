export const esc = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const money = (value: number) => "R" + Number(value || 0).toFixed(2);

type Mail = { to: string | string[]; subject: string; html: string; replyTo?: string };

export async function sendStoreEmail(mail: Mail) {
  const key = process.env.RESEND_API_KEY;
  const from = process.env.RESEND_FROM_EMAIL;
  if (!key || !from) {
    console.warn("Resend email skipped: RESEND_API_KEY or RESEND_FROM_EMAIL is not configured.");
    return false;
  }
  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
      body: JSON.stringify({
        from,
        to: Array.isArray(mail.to) ? mail.to : [mail.to],
        subject: mail.subject,
        html: mail.html,
        ...(mail.replyTo ? { reply_to: mail.replyTo } : {}),
      }),
    });
    if (!response.ok) {
      console.error("Resend email failed:", response.status, await response.text());
      return false;
    }
    return true;
  } catch (error) {
    console.error("Resend request failed:", error);
    return false;
  }
}

const shell = (content: string) => `<div style="font-family:Arial,sans-serif;color:#24191c;line-height:1.6;max-width:600px;margin:auto"><div style="background:#780022;color:#fff;padding:22px 26px"><div style="font-size:22px;font-weight:700">Whimsy &amp; Wonder</div></div><div style="padding:24px 26px">${content}<p style="margin-top:30px">With love,<br><strong>Whimsy &amp; Wonder</strong></p></div></div>`;

export async function sendOrderReceived(order: { ref: string; name: string; email: string; items: { name: string; quantity?: number; price: number; measurement?: string }[]; subtotal: number; shipping: { name?: string; price: number }; total: number }) {
  const lines = order.items.map((item) => `<tr><td style="padding:9px 0;border-bottom:1px solid #eee">${esc(item.name)} × ${Number(item.quantity || 1)}${item.measurement ? `<br><small>Measurement: ${esc(item.measurement)}</small>` : ""}</td><td style="padding:9px 0;border-bottom:1px solid #eee;text-align:right">${money(item.price)}</td></tr>`).join("");
  const html = shell(`<h2>We’ve received your order!</h2><p>Hi ${esc(order.name)}, thank you for shopping with us. Your order <strong>${esc(order.ref)}</strong> has been received and is awaiting payment confirmation.</p><table style="width:100%;border-collapse:collapse">${lines}<tr><td style="padding:9px 0">Subtotal</td><td style="text-align:right">${money(order.subtotal)}</td></tr><tr><td style="padding:9px 0">Delivery: ${esc(order.shipping.name || "Shipping")}</td><td style="text-align:right">${money(order.shipping.price)}</td></tr><tr><td style="padding:12px 0;font-weight:bold">Total</td><td style="text-align:right;font-weight:bold">${money(order.total)}</td></tr></table><p>We’ll email you again when your payment or order status changes.</p>`);
  return sendStoreEmail({ to: order.email, subject: `We’ve received order ${order.ref} · Whimsy & Wonder`, html, replyTo: process.env.STORE_REPLY_TO_EMAIL });
}

export async function sendOrderStatus(order: { ref: string; name: string; email: string; total: number; status: string; shipment?: { tracking_reference?: string; provider?: string } | null }) {
  const messages: Record<string, { subject: string; heading: string; body: string }> = {
    paid: { subject: "Payment confirmed", heading: "Your payment is confirmed!", body: "We’ve received your payment and will keep you updated as your order is prepared." },
    shipped: { subject: "Your order is on its way", heading: "Your order is on its way!", body: "Your order has been marked as shipped." },
    cancelled: { subject: "Your order has been cancelled", heading: "Your order has been cancelled", body: "Your order has been cancelled. Please reply to this email if you think this was a mistake." },
  };
  const message = messages[order.status];
  if (!message) return false;
  const tracking = order.shipment?.tracking_reference ? `<p><strong>${esc(order.shipment.provider || "Tracking")} reference:</strong> ${esc(order.shipment.tracking_reference)}</p>` : "";
  return sendStoreEmail({ to: order.email, subject: `${message.subject} · Order ${order.ref}`, html: shell(`<h2>${message.heading}</h2><p>Hi ${esc(order.name)}, ${message.body}</p><p><strong>Order:</strong> ${esc(order.ref)}<br><strong>Total:</strong> ${money(order.total)}</p>${tracking}`), replyTo: process.env.STORE_REPLY_TO_EMAIL });
}
