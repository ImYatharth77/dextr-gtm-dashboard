import { describe, expect, it } from "vitest";
import { activityLine, tidyTitle } from "./text";

describe("tidyTitle", () => {
  it("drops repeated reply and forward prefixes", () => {
    expect(tidyTitle("Re: Re: RE: Fwd: Pricing for Harbor Inn")).toBe("Pricing for Harbor Inn");
    expect(tidyTitle("FW: Re[2]: Demo follow-up")).toBe("Demo follow-up");
    expect(tidyTitle(">> MSA Follow Up")).toBe("MSA Follow Up");
    expect(tidyTitle("Re: >> Re: Pricing")).toBe("Pricing");
  });

  it("keeps a word that only starts like a prefix", () => {
    expect(tidyTitle("Revenue review")).toBe("Revenue review");
    expect(tidyTitle("Forward plan")).toBe("Forward plan");
  });

  it("removes email addresses and the brackets around them", () => {
    expect(tidyTitle("Intro: Jane Doe <jane.doe@harbor-inn.com> and Sam")).toBe("Intro: Jane Doe and Sam");
    expect(tidyTitle("Call with (ops@lafayette.co.uk)")).toBe("Call with");
  });

  it("collapses line breaks and spaces to one line", () => {
    expect(tidyTitle("Proposal\n\n  for   Lenox Hotel ")).toBe("Proposal for Lenox Hotel");
  });

  it("empty or missing gives an empty string", () => {
    expect(tidyTitle(null)).toBe("");
    expect(tidyTitle("Re: ")).toBe("");
  });
});

describe("activityLine", () => {
  it("describes a call by direction, outcome and length", () => {
    expect(activityLine({ type: "call", direction: "OUTBOUND", disposition: "f240bbac-87c9-4f6e-bf70-924b57d47db7", durationMs: 372_000 })).toBe("Call, outbound, connected, 6:12");
    expect(activityLine({ type: "call" })).toBe("Call");
  });

  it("gives an email or meeting its tidied title", () => {
    expect(activityLine({ type: "email", title: "RE: Re: Contract <sales@dextr.ai>" })).toBe("Email: Contract");
    expect(activityLine({ type: "meeting", title: null })).toBe("Meeting");
  });
});
