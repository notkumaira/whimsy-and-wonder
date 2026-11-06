// Emails allowed to create an admin account and edit the shop. Add more here to give someone access.
export const ADMIN_EMAILS = ["whimsyandwonder26@gmail.com"];

export const isAdminEmail = (email?: string | null) =>
  !!email && ADMIN_EMAILS.includes(email.trim().toLowerCase());
