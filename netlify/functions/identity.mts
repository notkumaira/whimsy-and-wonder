import type { UserValidateEvent } from "@netlify/functions";
import { isAdminEmail } from "../../lib/admins.js";

// Only the shop's admin emails can create an account.
export default {
  userValidate(event: UserValidateEvent) {
    if (!isAdminEmail(event.user.email)) return event.deny();
  },
};
