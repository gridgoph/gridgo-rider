import { fireEvent, render, screen } from "@testing-library/react-native";

import { ApiError } from "@/lib/api";

import PayoutDetailsScreen from "@/app/wallet/payout-details";

jest.mock("expo-router", () => ({
  router: { back: jest.fn(), push: jest.fn() },
  useRouter: () => jest.requireMock("expo-router").router,
}));

jest.mock("expo-image-picker", () => ({
  launchImageLibraryAsync: jest.fn(),
  launchCameraAsync: jest.fn(),
  requestCameraPermissionsAsync: jest.fn(async () => ({ granted: true })),
}));

jest.mock("@/lib/photoUpload", () => ({
  ...jest.requireActual("@/lib/photoUpload"),
  preparePhoto: jest.fn(async (photo: unknown) => photo),
  uploadPhoto: jest.fn(),
}));

jest.mock("@/lib/api", () => ({
  ...jest.requireActual("@/lib/api"),
  getRiderPayoutAccount: jest.fn(),
  saveRiderPayoutAccount: jest.fn(),
  getDownloadUrl: jest.fn(async () => ({ url: "https://files.example.test/qr.png", expiresAt: null })),
}));

const api = jest.requireMock("@/lib/api") as Record<"getRiderPayoutAccount" | "saveRiderPayoutAccount", jest.Mock>;
const upload = jest.requireMock("@/lib/photoUpload") as { uploadPhoto: jest.Mock };
const picker = jest.requireMock("expo-image-picker") as { launchImageLibraryAsync: jest.Mock };

const WORDING = "I authorize GRIDGO to send rider payouts to this QR account.";

const saved = {
  accountName: "Juan D.",
  holder: "mine" as const,
  version: 1,
  updatedAt: "2026-12-02T08:00:00.000Z",
  qr: { fileId: "file_new" },
  consent: { accepted: true, wording: WORDING },
};

describe("Payout details", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    api.getRiderPayoutAccount.mockResolvedValue({ payoutAccount: null, consentWording: WORDING });
    picker.launchImageLibraryAsync.mockResolvedValue({
      canceled: false,
      assets: [{ uri: "file:///qr.png", fileName: "qr.png", mimeType: "image/png", fileSize: 120_000, width: 1080, height: 1080 }],
    });
  });

  it("first QR: sent on pick, Ready, then saved with version 0 and GRIDGO's consent", async () => {
    upload.uploadPhoto.mockResolvedValue("file_new");
    api.saveRiderPayoutAccount.mockResolvedValue({ payoutAccount: saved, consentWording: WORDING });
    await render(<PayoutDetailsScreen />);
    expect(await screen.findByText("No QR yet")).toBeTruthy();

    await fireEvent.press(screen.getByText("Choose screenshot"));
    expect(await screen.findByText("Ready. Save below to use it.")).toBeTruthy();
    const options = upload.uploadPhoto.mock.calls[0]![1] as { purpose: string; idempotencyKey: string };
    expect(options.purpose).toBe("rider_payout_qr");
    expect(options.idempotencyKey).toMatch(/^rider-payout-qr-/);

    await fireEvent.press(screen.getByLabelText("Mine"));
    await fireEvent.changeText(screen.getByLabelText("Account name"), "Juan D.");
    await fireEvent.press(screen.getByLabelText(WORDING));
    await fireEvent.press(screen.getByText("Save payout QR"));

    expect(api.saveRiderPayoutAccount).toHaveBeenCalledWith({
      expectedVersion: 0,
      accountName: "Juan D.",
      holder: "mine",
      qrFileId: "file_new",
      consent: { accepted: true, wording: WORDING },
    });
    expect(await screen.findByText("Payout details saved")).toBeTruthy();
  });

  it("a failed upload keeps the picture and Try again sends it under the same key", async () => {
    upload.uploadPhoto.mockRejectedValueOnce(new Error("The photo did not reach GRIDGO. Move to a spot with signal and try again."));
    upload.uploadPhoto.mockResolvedValueOnce("file_new");
    await render(<PayoutDetailsScreen />);
    await screen.findByText("No QR yet");
    await fireEvent.press(screen.getByText("Choose screenshot"));
    expect(await screen.findByTestId("payout-qr-failed")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("Try sending the picture again"));
    expect(await screen.findByText("Ready. Save below to use it.")).toBeTruthy();
    const [first, second] = upload.uploadPhoto.mock.calls.map((call) => (call[1] as { idempotencyKey: string }).idempotencyKey);
    expect(second).toBe(first);
  });

  it("nothing to save until something changes; a stale save offers the latest", async () => {
    api.getRiderPayoutAccount.mockResolvedValue({ payoutAccount: saved, consentWording: WORDING });
    api.saveRiderPayoutAccount.mockRejectedValue(new ApiError(409, { error: "payout_account_stale" }));
    await render(<PayoutDetailsScreen />);
    expect(await screen.findByText("Back to wallet")).toBeTruthy();
    expect(screen.queryByText("Save payout details")).toBeNull();

    await fireEvent.press(screen.getByLabelText("Family"));
    await fireEvent.press(screen.getByLabelText(WORDING));
    await fireEvent.press(screen.getByText("Save payout details"));
    expect(await screen.findByText(/changed on another phone/)).toBeTruthy();
    expect(screen.getByText("Load the latest")).toBeTruthy();
    expect(api.saveRiderPayoutAccount).toHaveBeenCalledWith(expect.objectContaining({ expectedVersion: 1, holder: "family", qrFileId: "file_new" }));
  });
});
