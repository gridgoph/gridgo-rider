import * as DocumentPicker from "expo-document-picker";
import * as ImagePicker from "expo-image-picker";

import { pickRiderDocument } from "@/lib/riderDocumentUpload";

jest.mock("react-native", () => ({ Platform: { OS: "android" } }));
jest.mock("expo-document-picker", () => ({ getDocumentAsync: jest.fn() }));
jest.mock("expo-image-picker", () => ({
  launchImageLibraryAsync: jest.fn(),
  launchCameraAsync: jest.fn(),
  requestCameraPermissionsAsync: jest.fn(),
}));
jest.mock("@/lib/api", () => ({}));
jest.mock("@/lib/chatImages", () => ({}));
jest.mock("@/lib/webFilePick", () => ({ canPickOnWeb: () => false, pickFileOnWeb: jest.fn() }));

const getDocument = DocumentPicker.getDocumentAsync as jest.Mock;
const library = ImagePicker.launchImageLibraryAsync as jest.Mock;

/** On a phone, a PDF resume or OR/CR is chosen like any other file. */
describe("choosing a rider document on a phone", () => {
  beforeEach(() => {
    getDocument.mockReset();
    library.mockReset();
  });

  it("opens the document picker for a slot that takes a PDF", async () => {
    getDocument.mockResolvedValue({
      canceled: false,
      assets: [{ uri: "file:///cache/resume.pdf", name: "resume.pdf", mimeType: "application/pdf", size: 18_000 }],
    });
    const picked = await pickRiderDocument("resume", "file");
    expect(getDocument).toHaveBeenCalledWith(expect.objectContaining({
      type: expect.arrayContaining(["application/pdf", "image/jpeg"]),
      copyToCacheDirectory: true,
    }));
    expect(library).not.toHaveBeenCalled();
    expect(picked).toEqual({
      ok: true,
      file: { uri: "file:///cache/resume.pdf", name: "resume.pdf", mimeType: "application/pdf", size: 18_000 },
    });
  });

  it("keeps the photo library for the photo-only slots", async () => {
    library.mockResolvedValue({ canceled: false, assets: [{ uri: "file:///p.jpg", fileName: "p.jpg", mimeType: "image/jpeg", fileSize: 900 }] });
    const picked = await pickRiderDocument("motorcycle_photo", "file");
    expect(getDocument).not.toHaveBeenCalled();
    expect(picked.ok).toBe(true);
  });

  it("refuses a file over the API's 20 MiB limit and treats a close as nothing", async () => {
    getDocument.mockResolvedValueOnce({
      canceled: false,
      assets: [{ uri: "file:///big.pdf", name: "big.pdf", mimeType: "application/pdf", size: 21 * 1024 * 1024 }],
    });
    expect(await pickRiderDocument("or_cr", "file")).toEqual({ ok: false, reason: "too_large" });
    getDocument.mockResolvedValueOnce({ canceled: true, assets: null });
    expect(await pickRiderDocument("or_cr", "file")).toEqual({ ok: false, reason: "cancelled" });
  });
});
