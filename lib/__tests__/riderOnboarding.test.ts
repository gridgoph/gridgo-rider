import {
  addedCount,
  applyScreenFor,
  documentsFooterNote,
  firstName,
  formatLicenseExpiry,
  licenseExpiryProblem,
  okCards,
  parseLicenseExpiry,
  perkExampleLine,
  reuploadRequests,
  reuploadTitle,
  sentAtLabel,
  showsWelcomePerk,
  type CommissionFree,
  type RiderApplication,
  type RiderDocument,
} from "@/lib/riderOnboarding";
import { keepsDraft } from "@/store/riderApply";

function doc(kind: string, extra: Partial<RiderDocument> = {}): RiderDocument {
  return {
    id: `doc-${kind}`,
    kind,
    fileId: `file-${kind}`,
    expiresOn: kind === "drivers_license" ? "2030-03-14" : null,
    description: kind === "motorcycle_photo" ? "Black motorcycle, with top box" : null,
    reuploadReason: null,
    uploadedAt: "2026-11-27T10:00:00.000Z",
    ...extra,
  };
}

const ALL = ["drivers_license", "drivers_license_back", "or_cr", "motorcycle_photo", "resume"].map((kind) => doc(kind));

function application(status: string | null): RiderApplication {
  return {
    approvalCase: { id: "case-1", status: "pending", version: 3, submittedAt: null },
    onboardingIncomplete: status === "intake",
    documents: [],
    riderVerification: status
      ? {
          status: status as never,
          consentVersion: 1,
          consentWording: "I agree.",
          consent: null,
          requiredDocuments: [],
        }
      : null,
    documentStatus: null,
    starter: null,
    missingDocuments: [],
    riderPayoutAccount: null,
    capabilities: null,
  };
}

describe("where a signed-in rider belongs", () => {
  it("maps the review state to a screen, and says nothing once it is decided", () => {
    expect(applyScreenFor(application("intake"))).toBe("documents");
    expect(applyScreenFor(application("under_review"))).toBe("under_review");
    expect(applyScreenFor(application("needs_reupload"))).toBe("needs_reupload");
    expect(applyScreenFor(application("approved"))).toBeNull();
    expect(applyScreenFor(application("rejected"))).toBeNull();
    // An account from before document review carries no review state.
    expect(applyScreenFor(application(null))).toBeNull();
    expect(applyScreenFor(null)).toBeNull();
  });
});

describe("Your documents", () => {
  it("counts four cards, the license needing both sides", () => {
    expect(addedCount([])).toBe(0);
    expect(addedCount([doc("drivers_license")])).toBe(0);
    expect(addedCount([doc("drivers_license"), doc("drivers_license_back")])).toBe(1);
    expect(addedCount(ALL)).toBe(4);
  });

  it("names the first missing document above Next, and nothing once all four are in", () => {
    expect(documentsFooterNote(ALL.filter((d) => d.kind !== "resume"))).toBe(
      "3 of 4 added · add your resume to continue",
    );
    expect(documentsFooterNote([])).toBe("0 of 4 added · add your license to continue");
    expect(documentsFooterNote(ALL)).toBeNull();
  });

  it("does not count a document Operations sent back", () => {
    const sentBack = ALL.map((d) => (d.kind === "or_cr" ? { ...d, reuploadReason: "Blurry." } : d));
    expect(addedCount(sentBack)).toBe(3);
  });
});

describe("Needs re-upload", () => {
  it("lists the documents sent back with their reasons, in screen order", () => {
    const documents = ALL.map((d) =>
      d.kind === "resume" || d.kind === "or_cr" ? { ...d, reuploadReason: `Retake the ${d.kind}.` } : d,
    );
    expect(reuploadRequests(documents).map((d) => d.kind)).toEqual(["or_cr", "resume"]);
    expect(reuploadTitle(1)).toBe("One document needs a new photo");
    expect(reuploadTitle(2)).toBe("2 documents need a new photo");
  });

  it("marks OK only the cards nothing was asked of", () => {
    expect(okCards(ALL, ["or_cr"]).map((card) => card.title)).toEqual([
      "Driver's license",
      "Motorcycle photo",
      "Resume",
    ]);
    expect(okCards(ALL, ["drivers_license_back"]).map((card) => card.title)).toEqual([
      "OR/CR",
      "Motorcycle photo",
      "Resume",
    ]);
  });
});

describe("license expiry", () => {
  const now = new Date("2026-11-27T02:00:00.000Z");

  it("reads the date the way the screen prints it, and the way licenses print it", () => {
    expect(parseLicenseExpiry("Mar 14, 2030")).toBe("2030-03-14");
    expect(parseLicenseExpiry("march 14 2030")).toBe("2030-03-14");
    expect(parseLicenseExpiry("2030-03-14")).toBe("2030-03-14");
    expect(parseLicenseExpiry("03/14/2030")).toBe("2030-03-14");
    expect(parseLicenseExpiry("Feb 30, 2030")).toBeNull();
    expect(parseLicenseExpiry("soon")).toBeNull();
    expect(formatLicenseExpiry("2030-03-14")).toBe("Mar 14, 2030");
  });

  it("refuses a license that has expired by Manila's calendar", () => {
    expect(licenseExpiryProblem("", now)).toBe("Enter the expiry date on your license.");
    expect(licenseExpiryProblem("14/14/2030", now)).toBe("Enter the date like Mar 14, 2030.");
    expect(licenseExpiryProblem("Nov 27, 2026", now)).toBe("This license has expired. Renew it before you apply.");
    expect(licenseExpiryProblem("Nov 28, 2026", now)).toBeNull();
  });
});

describe("times and the welcome perk", () => {
  const now = new Date("2026-11-27T10:43:00.000Z"); // 6:43 PM in Manila

  it("says when the application was sent, in Manila time", () => {
    expect(sentAtLabel("2026-11-27T10:42:00.000Z", now)).toBe("Today, 6:42 PM");
    expect(sentAtLabel("2026-11-26T10:42:00.000Z", now)).toBe("Nov 26, 6:42 PM");
  });

  const before: CommissionFree = {
    enabled: true,
    state: "before_first_delivery",
    commissionFreeStartDate: null,
    commissionFreeEndDate: null,
    totalDays: 7,
    day: 0,
  };

  it("only speaks of the perk while the API says it is on and not used up", () => {
    expect(showsWelcomePerk(before)).toBe(true);
    expect(showsWelcomePerk({ ...before, enabled: false })).toBe(false);
    expect(showsWelcomePerk({ ...before, state: "ended" })).toBe(false);
    expect(showsWelcomePerk(null)).toBe(false);
  });

  it("counts the seven days from the first delivery, the first and last both included", () => {
    expect(perkExampleLine(before, now)).toBe("First delivery Nov 27 → free until Dec 4, 11:59 PM");
    expect(
      perkExampleLine({ ...before, state: "active", commissionFreeStartDate: "2026-11-29", day: 2 }, now),
    ).toBe("First delivery Nov 29 → free until Dec 6, 11:59 PM");
  });

  it("greets the rider by first name", () => {
    expect(firstName("Juan Dela Cruz")).toBe("Juan");
    expect(firstName("")).toBe("");
    expect(firstName(null)).toBe("");
  });
});

describe("whose draft this is", () => {
  const user = { id: "user_a", email: "Rider.A@example.com" };

  it("keeps an account's own draft, and an anonymous one typed with its email", () => {
    expect(keepsDraft("user_a", "", user)).toBe(true);
    expect(keepsDraft(null, " rider.a@example.com ", user)).toBe(true);
  });

  it("clears a draft that belongs to anyone else", () => {
    expect(keepsDraft("user_b", "rider.a@example.com", user)).toBe(false);
    expect(keepsDraft(null, "someone.else@example.com", user)).toBe(false);
    expect(keepsDraft(null, "", user)).toBe(false);
  });
});
