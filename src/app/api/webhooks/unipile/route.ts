import { unipileWebhook } from "@/lib/linkedin/webhook-route";

// Unipile (LinkedIn) events: message.new, relation.new, account.add,
// account.reconnect and account.status.*. See lib/linkedin/webhook-route.ts.
export const POST = unipileWebhook();
