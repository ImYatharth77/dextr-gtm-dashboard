// Links into Dextr's HubSpot account.
const PORTAL = "246825678";

/** The deal's record page in HubSpot. */
export function hubspotDealUrl(id: number): string {
  return `https://app.hubspot.com/contacts/${PORTAL}/record/0-3/${id}`;
}

/** The ticket's record page in HubSpot. */
export function hubspotTicketUrl(id: number): string {
  return `https://app.hubspot.com/contacts/${PORTAL}/record/0-5/${id}`;
}
