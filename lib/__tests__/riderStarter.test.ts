import type { User } from "@/lib/api";
import { applyScreenFor, type RiderApplication, type RiderDocument } from "@/lib/riderOnboarding";
import { approvalPresentation } from "@/lib/riderApproval";
import { starterBanner, starterOffersClosedLine, starterStanding } from "@/lib/riderStarter";

function doc(kind: string, extra: Partial<RiderDocument> = {}): RiderDocument {
  return { id: `doc-${kind}`, kind, fileId: `file-${kind}`, expiresOn: null, description: null, reuploadReason: null, uploadedAt: "2026-12-01T10:00:00.000Z", ...extra };
}

const START = ["drivers_license", "drivers_license_back", "plate_photo"].map((kind) => doc(kind));

/** A Starter rider as `GET /auth/me/rider` returns one (gridgo-api#508). */
function starter(patch: Partial<RiderApplication> = {}, jobsUsed = 0): RiderApplication {
  return {
    approvalCase: { id: "case-1", status: "pending", version: 7, submittedAt: null },
    onboardingIncomplete: false,
    documents: START,
    riderVerification: { status: "intake", consentVersion: 1, consentWording: "I agree.", consent: null, requiredDocuments: [] },
    documentStatus: "starter",
    starter: {
      startedAt: "2026-12-01T10:00:00.000Z",
      active: true,
      jobsUsed,
      jobsLimit: 5,
      jobsRemaining: 5 - jobsUsed,
      maxOrderTotalMinor: 150_000,
      missing: [],
    },
    missingDocuments: ["or_cr", "motorcycle_photo", "resume"],
    riderPayoutAccount: { accountName: "Juan Sample", holder: "mine", version: 1, updatedAt: "2026-12-01T10:00:00.000Z", qr: { fileId: "file-qr" } },
    capabilities: { receiveDispatchOffers: jobsUsed < 5, acceptAssignments: true, startTracking: true },
    ...patch,
  };
}

const pendingRider: User = { id: "user_rider", email: "rider@example.test", name: "Juan Sample", role: "rider", verificationStatus: "pending" };

describe("the Home banner", () => {
  it("counts the starter orders left in the issue report's words", () => {
    const banner = starterBanner(starter({}, 2))!;
    expect(banner.title).toBe("Starter rider: 3 of 5 orders left.");
    expect(banner.body).toBe("Upload your OR/CR, motorcycle photo and resume to unlock more orders.");
    expect(banner.action).toEqual({ label: "Upload documents", route: "/apply/documents" });
    expect(banner.tone).toBe("info");
  });

  it("names only what is still missing", () => {
    const banner = starterBanner(starter({ missingDocuments: ["resume"], documents: [...START, doc("or_cr"), doc("motorcycle_photo")] }))!;
    expect(banner.body).toBe("Upload your resume to unlock more orders.");
  });

  it("offers Send for review once every document is in", () => {
    const banner = starterBanner(starter({ missingDocuments: [] }, 1))!;
    expect(banner.action?.label).toBe("Send for review");
  });

  it("says the five are used, and that a job in hand can still be finished", () => {
    const banner = starterBanner(starter({}, 5))!;
    expect(banner.title).toBe("You've used your 5 starter orders.");
    expect(banner.body).toBe("Upload your remaining documents to keep riding.");
    expect(banner.tone).toBe("warning");
    expect(starterBanner(starter({}, 5), true)!.body).toContain("Finish the job you have");
  });

  it("shows Waiting for review with no button while Ops checks", () => {
    const banner = starterBanner(starter({ documentStatus: "waiting_for_review", missingDocuments: [] }, 1))!;
    expect(banner.title).toBe("Waiting for review");
    expect(banner.action).toBeNull();
    expect(banner.body).toContain("4 of 5 starter orders left");
  });

  it("shows Re-upload requested with Ops' note and the document named", () => {
    const banner = starterBanner(
      starter({
        documentStatus: "reupload_requested",
        documents: [...START, doc("or_cr", { reuploadReason: "The OR/CR photo is blurred." })],
      }),
    )!;
    expect(banner.title).toBe("Re-upload requested");
    expect(banner.body).toContain("OR/CR");
    expect(banner.quote).toBe("The OR/CR photo is blurred.");
    expect(banner.action).toEqual({ label: "Fix documents", route: "/apply/status" });
  });

  it("is not shown to a rider who never started, is approved, suspended or refused", () => {
    expect(starterBanner(starter({ starter: null }))).toBeNull();
    expect(starterBanner(starter({ starter: { ...starter().starter!, active: false } }))).toBeNull();
    for (const status of ["approved", "suspended", "rejected"]) {
      expect(starterBanner(starter({ approvalCase: { id: "case-1", status, version: 8, submittedAt: null } }))).toBeNull();
    }
  });
});

describe("offers for a Starter rider", () => {
  it("follow the server's capability, and the online panel says why they stopped", () => {
    expect(starterStanding(starter({}, 4))).toEqual({ offersOpen: true, jobsUsed: 4, jobsLimit: 5, jobsLeft: 1 });
    const used = starterStanding(starter({}, 5))!;
    expect(used.offersOpen).toBe(false);
    expect(starterOffersClosedLine(used)).toBe("No new offers: your 5 starter orders are used.");
    expect(starterOffersClosedLine(starterStanding(starter({}, 1)))).toBeNull();
  });

  it("let a pending Starter work, while a pending rider who never started cannot", () => {
    const presentation = approvalPresentation(pendingRider, starter({}, 1));
    expect(presentation.canWork).toBe(true);
    expect(presentation.chip).toBe("Starter");
    expect(approvalPresentation(pendingRider, starter({ starter: null })).canWork).toBe(false);
    expect(approvalPresentation(pendingRider).canWork).toBe(false);
  });

  it("show a refusal's reason from the case", () => {
    const refused = approvalPresentation(
      { ...pendingRider, verificationStatus: "rejected" },
      starter({ approvalCase: { id: "case-1", status: "rejected", version: 9, submittedAt: null, rejectionReason: "The licence is expired." } }),
    );
    expect(refused.canWork).toBe(false);
    expect(refused.body).toContain("The licence is expired.");
  });

  it("keep a started rider off the sign-up screens", () => {
    expect(applyScreenFor(starter())).toBeNull();
    expect(applyScreenFor(starter({ riderVerification: { ...starter().riderVerification!, status: "needs_reupload" } }))).toBeNull();
  });
});

describe("a Start riding item gone missing", () => {
  it("names it and says offers stop until it is back", () => {
    const application = starter({ starter: { ...starter({}, 1).starter!, missing: ["payout_qr"] }, capabilities: { receiveDispatchOffers: false, acceptAssignments: true, startTracking: true } }, 1);
    const banner = starterBanner(application)!;
    expect(banner.title).toBe("Add your payout QR to keep getting offers.");
    expect(banner.body).toContain("4 of 5 starter orders");
    expect(banner.action).toEqual({ label: "Fix documents", route: "/apply/documents" });
    expect(starterOffersClosedLine(starterStanding(application))).toBe("No new offers until your Start riding documents are current.");
  });
});
