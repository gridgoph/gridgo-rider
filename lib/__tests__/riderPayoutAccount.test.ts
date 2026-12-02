import { ApiError } from "@/lib/api";
import {
  draftFromAccount,
  payoutBlockReason,
  payoutChanged,
  payoutProblems,
  saveRefusal,
} from "@/lib/riderPayoutAccount";
import {
  jpegName,
  resizeTarget,
  shouldShrink,
  uploadStage,
  uploadStageLine,
  uploadTotalTimeoutMs,
} from "@/lib/photoUpload";

const account = {
  accountName: "Juan D.",
  holder: "mine" as const,
  version: 3,
  updatedAt: null,
  qr: { fileId: "file_qr" },
  consent: { accepted: true, wording: "I authorize GRIDGO." },
};

describe("payout account draft", () => {
  it("starts from GRIDGO's copy with the consent unticked", () => {
    expect(draftFromAccount(account)).toEqual({ accountName: "Juan D.", holder: "mine", qrFileId: "file_qr", consented: false });
    expect(draftFromAccount(null)).toEqual({ accountName: "", holder: null, qrFileId: null, consented: false });
  });

  it("changed only when the QR, name or holder differs", () => {
    const draft = draftFromAccount(account);
    expect(payoutChanged(account, draft)).toBe(false);
    expect(payoutChanged(account, { ...draft, consented: true })).toBe(false);
    expect(payoutChanged(account, { ...draft, qrFileId: "file_new" })).toBe(true);
    expect(payoutChanged(account, { ...draft, accountName: " Juan D. " })).toBe(false);
    expect(payoutChanged(account, { ...draft, holder: "family" })).toBe(true);
  });

  it("names what still stops a save, QR first", () => {
    const empty = draftFromAccount(null);
    expect(Object.keys(payoutProblems(empty)).sort()).toEqual(["accountName", "consent", "holder", "qr"]);
    expect(payoutBlockReason(empty, false)).toBe("Add a picture of your payout QR.");
    expect(payoutBlockReason(empty, true)).toBe("Wait for the picture to be ready.");
    expect(payoutBlockReason({ ...draftFromAccount(account), consented: true }, false)).toBeNull();
  });

  it("refusals say what to do, never the code", () => {
    expect(saveRefusal(new ApiError(409, { error: "payout_account_stale" }))).toMatchObject({ reload: true, field: null });
    expect(saveRefusal(new ApiError(409, { error: "file_already_attached" })).field).toBe("qr");
    expect(saveRefusal(new ApiError(400, { error: "payout_consent_required" })).field).toBe("consent");
    expect(saveRefusal(new ApiError(500, { error: "boom" })).message).not.toMatch(/boom/);
  });
});

describe("photo upload policy", () => {
  it("shrinks big or wide photos and every HEIC, never a small screenshot", () => {
    expect(shouldShrink({ mimeType: "image/jpeg", name: "a.jpg", size: 4_000_000, width: 4000, height: 3000 })).toBe(true);
    expect(shouldShrink({ mimeType: "image/png", name: "qr.png", size: 200_000, width: 1080, height: 2400 })).toBe(true);
    expect(shouldShrink({ mimeType: "image/png", name: "qr.png", size: 200_000, width: 1080, height: 1920 })).toBe(false);
    expect(shouldShrink({ mimeType: "image/heic", name: "a.heic", size: 100, width: 10, height: 10 })).toBe(true);
    expect(shouldShrink({ mimeType: "application/pdf", name: "a.pdf", size: 9_000_000 })).toBe(false);
  });

  it("resizes the long edge to 2048 and renames to JPEG", () => {
    expect(resizeTarget(4000, 3000)).toEqual({ width: 2048 });
    expect(resizeTarget(1080, 2400)).toEqual({ height: 2048 });
    expect(resizeTarget(1000, 1000)).toBeNull();
    expect(jpegName("IMG_1.HEIC")).toBe("IMG_1.jpg");
  });

  it("stages: never 100%, checking once every byte is out", () => {
    expect(uploadStage(0.5)).toBe("sending");
    expect(uploadStage(1)).toBe("checking");
    expect(uploadStage(null, true)).toBe("preparing");
    expect(uploadStageLine("sending", 0.999)).toBe("Sending · 99%");
    expect(uploadStageLine("checking", 1)).toBe("Checking photo…");
    expect(uploadTotalTimeoutMs(null)).toBe(90_000);
    expect(uploadTotalTimeoutMs(20 * 1024 * 1024)).toBeGreaterThan(90_000);
  });
});
