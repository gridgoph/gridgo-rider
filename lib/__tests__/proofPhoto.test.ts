import * as ImagePicker from "expo-image-picker";
import { copyAsync } from "expo-file-system/legacy";

import { captureProofPhoto, persistCaptureUri, signatureEvidence } from "@/lib/proofPhoto";

const mockFiles = new Map<string, string>();
const mockCopyCalls: { from: string; to: string }[] = [];
const mockDeleteCalls: string[] = [];
let mockCopyImpl: (from: string, to: string) => Promise<void>;

jest.mock("expo-file-system", () => ({
  Paths: { cache: "file:///cache" },
  File: class MockFile {
    uri: string;
    constructor(...parts: string[]) {
      this.uri = parts.length === 1 ? parts[0]! : `${parts[0]!.replace(/\/$/, "")}/${parts.slice(1).join("/")}`;
    }
    get exists(): boolean {
      return mockFiles.has(this.uri);
    }
    get size(): number {
      return mockFiles.has(this.uri) ? 4096 : 0;
    }
    delete(): void {
      mockDeleteCalls.push(this.uri);
      mockFiles.delete(this.uri);
    }
    copy(dest: { uri: string }): Promise<void> {
      mockCopyCalls.push({ from: this.uri, to: dest.uri });
      return mockCopyImpl(this.uri, dest.uri);
    }
  },
}));

jest.mock("expo-file-system/legacy", () => ({
  copyAsync: jest.fn(),
}));

jest.mock("expo-image-picker", () => ({
  requestCameraPermissionsAsync: jest.fn(),
  launchCameraAsync: jest.fn(),
}));

const mockedCopyAsync = jest.mocked(copyAsync);
const mockedRequestCamera = jest.mocked(ImagePicker.requestCameraPermissionsAsync);
const mockedLaunchCamera = jest.mocked(ImagePicker.launchCameraAsync);

beforeEach(() => {
  mockFiles.clear();
  mockCopyCalls.length = 0;
  mockDeleteCalls.length = 0;
  mockedCopyAsync.mockReset();
  mockedRequestCamera.mockReset();
  mockedLaunchCamera.mockReset();
  mockCopyImpl = async (from, to) => {
    // Async resolution mirrors Expo SDK 57 File.copy(): Promise<void>.
    await Promise.resolve();
    if (mockFiles.has(to)) throw new Error("Destination already exists");
    mockFiles.set(to, mockFiles.get(from) ?? `copied:${from}`);
  };
});

describe("persistCaptureUri", () => {
  it("awaits async File.copy before checking cache and does not race copyAsync", async () => {
    mockFiles.set("file:///tmp/photo.jpg", "photo-bytes");

    const result = await persistCaptureUri("file:///tmp/photo.jpg", "packing-photo-1.jpg");

    expect(result).toBe("file:///cache/packing-photo-1.jpg");
    expect(mockFiles.get(result)).toBe("photo-bytes");
    expect(mockCopyCalls).toEqual([{ from: "file:///tmp/photo.jpg", to: "file:///cache/packing-photo-1.jpg" }]);
    expect(mockedCopyAsync).not.toHaveBeenCalled();
  });

  it("catches async File.copy rejection without unhandled rejection, cleans partial output, and falls back to copyAsync", async () => {
    mockFiles.set("file:///tmp/photo.jpg", "photo-bytes");
    mockCopyImpl = async (_from, to) => {
      await Promise.resolve();
      mockFiles.set(to, "partial");
      throw new Error("Destination already exists");
    };
    mockedCopyAsync.mockImplementation(async ({ from, to }) => {
      if (mockFiles.has(to)) throw new Error("Destination already exists");
      mockFiles.set(to, mockFiles.get(from) ?? "resolver-bytes");
    });

    const result = await persistCaptureUri("file:///tmp/photo.jpg", "packing-photo-2.jpg");

    expect(result).toBe("file:///cache/packing-photo-2.jpg");
    expect(mockFiles.get(result)).toBe("photo-bytes");
    expect(mockDeleteCalls).toEqual(["file:///cache/packing-photo-2.jpg"]);
    expect(mockedCopyAsync).toHaveBeenCalledTimes(1);
    expect(mockedCopyAsync).toHaveBeenCalledWith({
      from: "file:///tmp/photo.jpg",
      to: "file:///cache/packing-photo-2.jpg",
    });
  });

  it("uses copyAsync directly for Android content:// URIs where File.exists is false", async () => {
    mockedCopyAsync.mockImplementation(async ({ to }) => {
      mockFiles.set(to, "content-bytes");
    });

    const result = await persistCaptureUri("content://media/external/images/42", "packing-photo-3.jpg");

    expect(result).toBe("file:///cache/packing-photo-3.jpg");
    expect(mockCopyCalls).toHaveLength(0);
    expect(mockedCopyAsync).toHaveBeenCalledTimes(1);
  });

  it("gives concurrent same-name captures distinct cache URIs without overwriting or deleting the first", async () => {
    mockFiles.set("file:///tmp/first.jpg", "first-bytes");
    mockFiles.set("file:///tmp/second.jpg", "second-bytes");
    let releaseFirst!: () => void;
    let attempt = 0;
    mockCopyImpl = async (from, to) => {
      attempt += 1;
      if (attempt === 1) {
        await new Promise<void>((resolve) => {
          releaseFirst = resolve;
        });
      }
      if (mockFiles.has(to)) throw new Error("Destination already exists");
      mockFiles.set(to, mockFiles.get(from) ?? from);
    };

    const first = persistCaptureUri("file:///tmp/first.jpg", "packing-photo-same.jpg");
    const second = persistCaptureUri("file:///tmp/second.jpg", "packing-photo-same.jpg");
    await Promise.resolve();
    await Promise.resolve();
    releaseFirst();

    const [firstUri, secondUri] = await Promise.all([first, second]);
    expect(firstUri).not.toBe(secondUri);
    expect(mockFiles.get(firstUri)).toBe("first-bytes");
    expect(mockFiles.get(secondUri)).toBe("second-bytes");
    expect(mockDeleteCalls).toHaveLength(0);
    expect(mockedCopyAsync).not.toHaveBeenCalled();
  });

  it("never deletes or alters an earlier valid capture when a second same-name capture fails", async () => {
    mockFiles.set("file:///tmp/first.jpg", "first-valid");
    mockFiles.set("file:///tmp/broken.jpg", "broken");

    const firstUri = await persistCaptureUri("file:///tmp/first.jpg", "packing-photo-dup.jpg");
    expect(mockFiles.get(firstUri)).toBe("first-valid");

    mockCopyImpl = async (_from, to) => {
      mockFiles.set(to, "partial-second");
      throw new Error("copy_failed");
    };
    mockedCopyAsync.mockImplementation(async ({ to }) => {
      mockFiles.set(to, "partial-second-fallback");
      throw new Error("resolver_failed");
    });

    await expect(persistCaptureUri("file:///tmp/broken.jpg", "packing-photo-dup.jpg")).rejects.toThrow(
      "unreadable_capture",
    );
    // First valid capture stays intact and untouched; only the failed second file was cleaned up.
    expect(mockFiles.get(firstUri)).toBe("first-valid");
    expect(mockDeleteCalls).not.toContain(firstUri);
    expect(mockFiles.size).toBe(3); // first.jpg, broken.jpg, and firstUri only
  });

  it("keeps signature and photo metadata valid while isolating same-timestamp captures", async () => {
    mockFiles.set("file:///tmp/sig1.png", "sig-one");
    mockFiles.set("file:///tmp/sig2.png", "sig-two");
    const ts = 1754784000000;

    const first = await signatureEvidence("file:///tmp/sig1.png", ts, "pickup");
    const second = await signatureEvidence("file:///tmp/sig2.png", ts, "pickup");

    expect(first.fileName).toBe(`pickup-signature-${ts}.png`);
    expect(second.fileName).toBe(`pickup-signature-${ts}.png`);
    expect(first.mimeType).toBe("image/png");
    expect(second.mimeType).toBe("image/png");
    expect(first.uri).not.toBe(second.uri);
    expect(mockFiles.get(first.uri)).toBe("sig-one");
    expect(mockFiles.get(second.uri)).toBe("sig-two");
  });

  it("returns unreadable outcome from captureProofPhoto when persistence fails", async () => {
    mockedRequestCamera.mockResolvedValue({ granted: true } as ImagePicker.PermissionResponse);
    mockedLaunchCamera.mockResolvedValue({
      canceled: false,
      assets: [{ uri: "content://broken/1", fileName: "shot.jpg", mimeType: "image/jpeg" }],
    } as ImagePicker.ImagePickerResult);
    mockedCopyAsync.mockRejectedValue(new Error("permission_revoked"));

    const outcome = await captureProofPhoto("packing");

    expect(outcome).toEqual({ ok: false, reason: "unreadable" });
  });
});
