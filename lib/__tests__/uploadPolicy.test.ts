import { COMPRESS_MIN_BYTES, jpegName, photoPlan, resizeTarget, uploadStage, uploadStageLine, uploadTotalTimeoutMs } from "@/lib/upload/policy";

describe("upload stages", () => {
  it("goes Sending % to Checking once every byte is out, and never says 100%", () => {
    expect(uploadStage(0.42)).toBe("sending");
    expect(uploadStageLine("sending", 0.42)).toBe("Sending · 42%");
    expect(uploadStageLine("sending", 0.999)).toBe("Sending · 99%");
    expect(uploadStage(1)).toBe("checking");
    expect(uploadStageLine("checking", 1, { noun: "photo" })).toBe("Checking photo…");
    expect(uploadStageLine("checking", 1, { slow: true })).toBe("Still checking… this can take a moment");
    expect(uploadStageLine("sending", null)).toBe("Sending…");
    expect(uploadStage(0, true)).toBe("preparing");
    for (const progress of [0, 0.5, 0.99, 1, null]) {
      expect(uploadStageLine(uploadStage(progress), progress)).not.toMatch(/100/);
    }
  });

  it("gives every upload at least 90 s and a big file on a slow line more", () => {
    expect(uploadTotalTimeoutMs(null)).toBe(90_000);
    expect(uploadTotalTimeoutMs(500_000)).toBe(90_000);
    expect(uploadTotalTimeoutMs(20 * 1024 * 1024)).toBe(960_000);
  });
});

describe("photoPlan", () => {
  const big = COMPRESS_MIN_BYTES + 1;

  it("shrinks a big document photo or payout QR to a 2048 px long edge at JPEG 0.8", () => {
    expect(photoPlan("rider_verification_document", { mimeType: "image/jpeg", size: big })).toEqual({ longEdge: 2048, quality: 0.8 });
    expect(photoPlan("rider_payout_qr", { mimeType: "image/png", size: big })).toEqual({ longEdge: 2048, quality: 0.8 });
  });

  it("sends a small photo, a PDF, a signature or an unknown size as picked", () => {
    expect(photoPlan("rider_verification_document", { mimeType: "image/jpeg", size: 400_000 })).toBeNull();
    expect(photoPlan("rider_verification_document", { mimeType: "image/jpeg", size: null })).toBeNull();
    expect(photoPlan("rider_verification_document", { mimeType: "application/pdf", size: 9_000_000 })).toBeNull();
    expect(photoPlan("handoff_signature", { mimeType: "image/png", size: 9_000_000 })).toBeNull();
  });

  it("always re-encodes HEIC, which GRIDGO refuses", () => {
    expect(photoPlan("rider_verification_document", { mimeType: "image/heic", size: 200_000 })).not.toBeNull();
    expect(photoPlan("rider_payout_qr", { mimeType: null, name: "IMG_1.HEIC", size: null })).not.toBeNull();
  });

  it("scales only the long edge of a bigger image and names the JPEG", () => {
    expect(resizeTarget(4000, 3000, 2048)).toEqual({ width: 2048 });
    expect(resizeTarget(3000, 4000, 2048)).toEqual({ height: 2048 });
    expect(resizeTarget(1080, 2048, 2048)).toBeNull();
    expect(jpegName("IMG_0412.HEIC")).toBe("IMG_0412.jpg");
    expect(jpegName("")).toBe("photo.jpg");
  });
});
