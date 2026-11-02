import { describe, expect, it } from "vitest";
import type { TimelineItem } from "@/lib/activity/account";
import { activityCounts, contactFacts, contractLabel, productList, propertyFacts } from "./details";

describe("propertyFacts", () => {
  it("labels HubSpot's values and joins the place", () => {
    expect(propertyFacts({ name: "Harbor Inn", domain: "harborinn.com", city: "Ouray", state: "CO", phone: null, pms: "ResNexus", property_type: "vacation_rental", rooms: 24 })).toEqual({
      name: "Harbor Inn",
      domain: "harborinn.com",
      place: "Ouray, CO",
      phone: null,
      pms: "ResNexus",
      propertyType: "Vacation rental",
      rooms: 24,
    });
    expect(propertyFacts({ name: null, domain: null, city: null, state: null, phone: null, pms: null, property_type: null, rooms: null }).place).toBeNull();
  });
});

describe("productList and contractLabel", () => {
  it("splits HubSpot's multi-select and labels the contract", () => {
    expect(productList("Danny Voice;Doss; ")).toEqual(["Danny Voice", "Doss"]);
    expect(productList(null)).toEqual([]);
    expect(contractLabel("12_months")).toBe("12 months");
    expect(contractLabel(null)).toBeNull();
  });
});

describe("contactFacts", () => {
  it("falls back to the email for a name and to the mobile for a phone", () => {
    expect(contactFacts({ first_name: null, last_name: null, email: "ann@harbor.com", job_title: null, phone: null, mobile_phone: "+1 555 0100" })).toEqual({ name: "ann@harbor.com", jobTitle: null, email: "ann@harbor.com", phone: "+1 555 0100" });
  });
});

describe("activityCounts", () => {
  it("counts calls, emails, meetings and notes, not stage changes", () => {
    const item = (kind: TimelineItem["kind"], key: string) => ({ kind, key }) as TimelineItem;
    expect(activityCounts([item("call", "1"), item("call", "2"), item("email", "3"), item("meeting", "4"), item("stage", "5"), item("task", "6")])).toEqual({ calls: 2, emails: 1, meetings: 1, notes: 0 });
  });
});
