import { describe, expect, it } from "vitest";
import { dateOnly, int, mapActivity, mapContact, mapDeal, mapTicket, mergedIds, num, resurfaceDays, stageEntries, stripHtml, text, timestamp } from "./mappers";

describe("value parsing", () => {
  it("treats HubSpot's blanks as empty", () => {
    expect(text("")).toBeNull();
    expect(text("   ")).toBeNull();
    expect(text(null)).toBeNull();
    expect(text(" Raghu ")).toBe("Raghu");
    expect(num("")).toBeNull();
    expect(timestamp("")).toBeNull();
    expect(dateOnly("")).toBeNull();
  });

  it("reads numbers and IDs", () => {
    expect(num("300")).toBe(300);
    expect(num("1,100.50")).toBe(1100.5);
    expect(num("abc")).toBeNull();
    expect(int("169021207")).toBe(169021207);
    expect(int("353513237183")).toBe(353513237183);
  });

  it("reads timestamps as ISO or epoch milliseconds", () => {
    expect(timestamp("2026-10-14T22:37:10.928Z")).toBe("2026-10-14T22:37:10.928Z");
    expect(timestamp("1792097029565")).toBe(new Date(1792097029565).toISOString());
  });

  it("keeps a date-only property as a calendar date (no time zone shift)", () => {
    expect(dateOnly("2026-10-14")).toBe("2026-10-14");
    expect(dateOnly(String(Date.UTC(2026, 9, 14)))).toBe("2026-10-14");
  });

  it("turns HubSpot's HTML bodies into plain text", () => {
    expect(stripHtml("<p>Called Dana.</p><p>Left VM &amp; email</p>")).toBe("Called Dana.\nLeft VM & email");
    // Fathom's action-item tasks are just a link to the clip.
    expect(stripHtml('<a href="https://fathom.video/share/abc?timestamp=18&amp;x=1" target="_blank" style="font-size: 18.5px;">WATCH FATHOM CLIP</a>')).toBe(
      "[WATCH FATHOM CLIP](https://fathom.video/share/abc?timestamp=18&x=1)",
    );
    expect(stripHtml("See <a href='https://dextr.ai'>https://dextr.ai</a> now")).toBe("See https://dextr.ai now");
    expect(stripHtml('<a href="mailto:a@b.co">mail</a>')).toBe("mail");
  });
});

describe("mapDeal", () => {
  it("maps a real-shaped deal, with blanks as null", () => {
    const row = mapDeal({
      id: "353513237183",
      properties: {
        dealname: "Creekside Inn - Wendy",
        dealstage: "closedlost",
        amount: "",
        hubspot_owner_id: "167033751",
        createdate: "2026-10-08T21:09:25.337Z",
        hs_next_step: "15-min Voice AI demo",
        next_step_date: "2026-10-14",
        notes_next_activity_date: "",
        hs_lastmodifieddate: "2026-10-14T22:37:10.928Z",
      },
    });
    expect(row).toMatchObject({
      id: 353513237183,
      name: "Creekside Inn - Wendy",
      stage_id: "closedlost",
      amount: null,
      owner_id: 167033751,
      next_step_date: "2026-10-14",
      next_activity_at: null,
      hs_modified_at: "2026-10-14T22:37:10.928Z",
    });
  });

  it("maps an onboarding deal's delivery owner and project fields", () => {
    const row = mapDeal({
      id: "401",
      properties: { dealname: "Harbor Inn", pipeline: "2643252954", dealstage: "4494421690", delivery_owner: "169999912", target_date: "2026-11-20", health: "At risk", latest_update: " Waiting on PMS access ", links: "" },
    });
    expect(row).toMatchObject({ pipeline_id: "2643252954", delivery_owner_id: 169999912, target_date: "2026-11-20", start_date: null, health: "At risk", latest_update: "Waiting on PMS access", links: null });
  });

  it("maps a CS deal's live date and asks", () => {
    const row = mapDeal({
      id: "501",
      properties: { dealname: "Harbor Inn", pipeline: "2660655830", dealstage: "4520909503", cs_live_since: "2026-09-01", cs_review_status: "asked", cs_review_asked_on: "2026-10-20", cs_testimonial_status: "", cs_upsell_status: "not_yet", dealtype: "existingbusiness", closed_by: "166889552", deal_segment: "Enterprise" },
    });
    expect(row).toMatchObject({ cs_live_since: "2026-09-01", cs_review_status: "asked", cs_review_asked_on: "2026-10-20", cs_testimonial_status: null, cs_testimonial_asked_on: null, cs_upsell_status: "not_yet", cs_upsell_asked_on: null, deal_type: "existingbusiness", closed_by_id: 166889552, deal_segment: "Enterprise" });
  });
});

describe("mapTicket", () => {
  it("maps a ticket's status, priority, owner and dates", () => {
    const row = mapTicket({
      id: "362579008231",
      properties: { subject: " The Henderson Payment Issue ", content: "", hs_pipeline: "0", hs_pipeline_stage: "4", hs_ticket_priority: "HIGH", hubspot_owner_id: "166608417", createdate: "2026-11-24T12:50:26.337Z", closed_date: "1764000000000", hs_lastmodifieddate: "2026-11-24T12:50:28.652Z" },
    });
    expect(row).toEqual({
      id: 362579008231,
      subject: "The Henderson Payment Issue",
      content: null,
      pipeline_id: "0",
      stage_id: "4",
      priority: "HIGH",
      owner_id: 166608417,
      created_at: "2026-11-24T12:50:26.337Z",
      closed_at: new Date(1764000000000).toISOString(),
      hs_modified_at: "2026-11-24T12:50:28.652Z",
      archived: false,
    });
  });
});

describe("mapActivity", () => {
  it("maps a call with its Aircall details", () => {
    const row = mapActivity("call", {
      id: "9001",
      properties: {
        hs_timestamp: "2026-10-06T17:30:00Z",
        hubspot_owner_id: "167992833",
        hs_call_direction: "OUTBOUND",
        hs_call_duration: "372000",
        hs_call_disposition: "f240bbac-87c9-4f6e-bf70-924b57d47db7",
        hs_call_source: "INTEGRATIONS_PLATFORM",
        hs_call_body: "<p>Talked pricing</p>",
      },
    });
    expect(row).toMatchObject({ type: "call", id: 9001, owner_id: 167992833, direction: "OUTBOUND", duration_ms: 372000, body: "Talked pricing" });
    expect(row.details).toEqual({ disposition: "f240bbac-87c9-4f6e-bf70-924b57d47db7", source: "INTEGRATIONS_PLATFORM" });
  });

  it("uses a meeting's start time and works out its length", () => {
    const row = mapActivity("meeting", {
      id: "1",
      properties: { hs_timestamp: "2026-10-04T19:00:00Z", hs_meeting_start_time: "2026-10-04T20:00:00Z", hs_meeting_end_time: "2026-10-04T20:45:00Z" },
    });
    expect(row.occurred_at).toBe("2026-10-04T20:00:00.000Z");
    expect(row.duration_ms).toBe(45 * 60 * 1000);
  });

  it("cuts very long email bodies", () => {
    const row = mapActivity("email", { id: "2", properties: { hs_email_text: "x".repeat(25_000) } });
    expect(row.body!.length).toBe(20_001);
  });
});

describe("stageEntries", () => {
  it("lists each stage entry oldest first, from newest-first history", () => {
    const entries = stageEntries("42", [
      { value: "qualifiedtobuy", timestamp: "2026-10-04T21:05:00Z", sourceType: "CRM_UI", updatedByUserId: 7 },
      { value: "appointmentscheduled", timestamp: "2026-09-29T22:50:00Z", sourceType: "CRM_UI" },
      { value: "4231457510", timestamp: "2026-09-26T20:20:00Z", sourceType: "CRM_UI" },
    ]);
    expect(entries.map((e) => [e.stage_id, e.entered_at])).toEqual([
      ["4231457510", "2026-09-26T20:20:00.000Z"],
      ["appointmentscheduled", "2026-09-29T22:50:00.000Z"],
      ["qualifiedtobuy", "2026-10-04T21:05:00.000Z"],
    ]);
    expect(entries[2].updated_by_user_id).toBe(7);
  });

  it("ignores the same stage being set again, but keeps a real move back", () => {
    const entries = stageEntries("42", [
      { value: "qualifiedtobuy", timestamp: "2026-10-10T00:00:00Z" },
      { value: "presentationscheduled", timestamp: "2026-10-08T00:00:00Z" },
      { value: "qualifiedtobuy", timestamp: "2026-10-05T00:00:00Z" },
      { value: "qualifiedtobuy", timestamp: "2026-10-04T00:00:00Z" },
    ]);
    expect(entries.map((e) => e.stage_id)).toEqual(["qualifiedtobuy", "presentationscheduled", "qualifiedtobuy"]);
    expect(entries[0].entered_at).toBe("2026-10-04T00:00:00.000Z");
  });

  it("handles no history", () => {
    expect(stageEntries("42", undefined)).toEqual([]);
  });
});

describe("mergedIds", () => {
  it("lists the records a survivor absorbed, as HubSpot sends them", () => {
    expect(mergedIds({ id: "564543943371", properties: { hs_merged_object_ids: "531484851944;536588222192" } })).toEqual([
      531484851944, 536588222192,
    ]);
  });

  it("ignores blanks, junk and the record's own ID", () => {
    expect(mergedIds({ id: "5", properties: { hs_merged_object_ids: "" } })).toEqual([]);
    expect(mergedIds({ id: "5", properties: {} })).toEqual([]);
    expect(mergedIds({ id: "5", properties: { hs_merged_object_ids: "5;7;;abc" } })).toEqual([7]);
  });
});

describe("mapContact", () => {
  it("keeps the phone and mobile numbers used to match Aircall calls", () => {
    const c = mapContact({ id: "11", properties: { firstname: "Asa", email: "ASA@Lodge.com", phone: "+1 480-423-5700", mobilephone: " 650.219.0299 " } } as never);
    expect(c).toMatchObject({ id: 11, email: "asa@lodge.com", phone: "+1 480-423-5700", mobile_phone: "650.219.0299" });
  });
});

describe("resurfaceDays", () => {
  it("reads a number of days, whether the HubSpot field is a number or text", () => {
    expect(resurfaceDays("30")).toBe(30);
    expect(resurfaceDays("30 days")).toBe(30);
    expect(resurfaceDays("45d")).toBe(45);
    expect(resurfaceDays(" 7.6 ")).toBe(8);
  });
  it("ignores blanks, words and numbers out of range", () => {
    expect(resurfaceDays(null)).toBeNull();
    expect(resurfaceDays("")).toBeNull();
    expect(resurfaceDays("next month")).toBeNull();
    expect(resurfaceDays("0")).toBeNull();
    expect(resurfaceDays("99999")).toBeNull();
  });
});
