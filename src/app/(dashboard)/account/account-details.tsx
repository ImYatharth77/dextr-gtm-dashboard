import type { ActivityCounts, ContactFacts, PropertyFacts, Purchase } from "@/lib/account/details";
import { money, shortDate } from "@/lib/format";

// The customer at a glance, shared by the account page and an onboarding
// project's page: the property, what they bought, who to talk to and how
// much has been said. A field HubSpot doesn't have yet says so.

const NOT_SET = <span className="muted">Not set</span>;

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="stat">
      <div className="stat-label">{label}</div>
      <div className="stat-value">{children ?? NOT_SET}</div>
    </div>
  );
}

export function AccountDetails({ property, purchase, contacts, counts }: { property: PropertyFacts | null; purchase: Purchase | null; contacts: ContactFacts[]; counts: ActivityCounts }) {
  return (
    <>
      <div className="section" style={{ gap: 8 }}>
        <h2>The property</h2>
        {property ? (
          <div className="stat-row">
            <Fact label="PMS">{property.pms}</Fact>
            <Fact label="Property type">{property.propertyType}</Fact>
            <Fact label="Rooms">{property.rooms}</Fact>
            <Fact label="Location">{property.place}</Fact>
            <Fact label="Website">
              {property.domain ? (
                <a href={`https://${property.domain}`} target="_blank" rel="noreferrer">
                  {property.domain}
                </a>
              ) : null}
            </Fact>
            <Fact label="Phone">{property.phone}</Fact>
          </div>
        ) : (
          <p className="muted small">No company is linked to this deal in HubSpot, so there are no property details yet.</p>
        )}
      </div>

      <div className="section" style={{ gap: 8 }}>
        <h2>What they bought</h2>
        {purchase ? (
          <div className="stat-row">
            <Fact label="Dextr products">{purchase.products.length ? purchase.products.join(", ") : null}</Fact>
            <Fact label="Price">{purchase.monthly === null ? null : `${money(purchase.monthly)} / month`}</Fact>
            <Fact label="ACV">{purchase.monthly === null ? null : money(purchase.monthly * 12)}</Fact>
            <Fact label="Contract">{purchase.contract}</Fact>
            <Fact label="Won">{purchase.wonAt ? shortDate(purchase.wonAt) : null}</Fact>
            <Fact label="Sold by">{purchase.soldBy}</Fact>
            <Fact label="Closed by">{purchase.closedBy}</Fact>
          </div>
        ) : (
          <p className="muted small">No won sales deal is linked, so there&apos;s nothing on what they bought yet.</p>
        )}
      </div>

      <div className="section" style={{ gap: 8 }}>
        <h2>Contacts</h2>
        {contacts.length ? (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Role</th>
                  <th>Email</th>
                  <th>Phone</th>
                </tr>
              </thead>
              <tbody>
                {contacts.map((c, i) => (
                  <tr key={`${c.email ?? c.name}-${i}`}>
                    <td style={{ fontWeight: 500 }}>{c.name}</td>
                    <td>{c.jobTitle ?? NOT_SET}</td>
                    <td>{c.email ?? NOT_SET}</td>
                    <td>{c.phone ?? NOT_SET}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="muted small">No contacts are linked in HubSpot yet.</p>
        )}
      </div>

      <div className="section" style={{ gap: 8 }}>
        <h2>Conversations so far</h2>
        <div className="stat-row">
          <Fact label="Calls">{counts.calls}</Fact>
          <Fact label="Emails">{counts.emails}</Fact>
          <Fact label="Meetings">{counts.meetings}</Fact>
          <Fact label="Notes">{counts.notes}</Fact>
        </div>
        <p className="muted small">Every one is in the timeline below, newest first, from the first sales call on.</p>
      </div>
    </>
  );
}
