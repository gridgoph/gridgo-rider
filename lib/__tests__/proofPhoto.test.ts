import * as ImagePicker from "expo-image-picker";
import { copyAsync } from "expo-file-system/legacy";

import { captureProofPhoto, persistCaptureUri } from "@/lib/proofPhoto";

const files = new Set<string>();
const copyCalls: { from: string; to: string }[] = [];
const deleteCalls: string[] = [];
let mockCopyImpl: (from: string, to: string) => Promise<void>;

jest.mock("expo-file-system", () => ({
  Paths: { cache: "file:///cache" },
  File: class MockFile {
    uri: string;
    constructor(...parts: string[]) {
      this.uri = parts.length === 1 ? parts[0]! : `${parts[0]!.replace(/\/$/, "")}/${parts.slice(1).join("/")}`;
    }
    get exists(): boolean {
      return files.has(this.uri);
    }
    get size(): number {
      return files.has(this.uri) ? 4096 : 0;
    }
    delete(): void {
      deleteCalls.push(this.uri);
      files.delete(this.uri);
    }
    copy(dest: { uri: string }): Promise<void> {
      copyCalls.push({ from: this.uri, to: dest.uri });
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
  files.clear();
  copyCalls.length = 0;
  deleteCalls.length = 0;
  mockedCopyAsync.mockReset();
  mockedRequestCamera.mockReset();
  mockedLaunchCamera.mockReset();
  mockCopyImpl = async (_from, to) => {
    // Async resolution mirrors Expo SDK 57 File.copy(): Promise<void>.
    await Promise.resolve();
    if (files.has(to)) throw new Error("Destination already exists");
    files.add(to);
  };
});

describe("persistCaptureUri", () => {
  it("awaits async File.copy before checking cache and does not race copyAsync", async () => {
    files.add("file:///tmp/photo.jpg");

    const result = await persistCaptureUri("file:///tmp/photo.jpg", "packing-photo-1.jpg");

    expect(result).toBe("file:///cache/packing-photo-1.jpg");
    expect(copyCalls).toEqual([{ from: "file:///tmp/photo.jpg", to: "file:///cache/packing-photo-1.jpg" }]);
    expect(mockedCopyAsync).not.toHaveBeenCalled();
  });

  it("catches async File.copy rejection without unhandled rejection and falls back to copyAsync", async () => {
    files.add("file:///tmp/photo.jpg");
    mockCopyImpl = async (_from, to) => {
      await Promise.resolve();
      files.add(to);
      throw new Error("Destination already exists");
    };
    mockedCopyAsync.mockImplementation(async ({ to }) => {
      if (files.has(to)) throw new Error("Destination already exists");
      files.add(to);
    });

    const result = await persistCaptureUri("file:///tmp/photo.jpg", "packing-photo-2.jpg");

    expect(result).toBe("file:///cache/packing-photo-2.jpg");
    expect(deleteCalls).toContain("file:///cache/packing-photo-2.jpg");
    expect(mockedCopyAsync).toHaveBeenCalledTimes(1);
    expect(mockedCopyAsync).toHaveBeenCalledWith({
      from: "file:///tmp/photo.jpg",
      to: "file:///cache/packing-photo-2.jpg",
    });
  });

  it("uses copyAsync directly for Android content:// URIs where File.exists is false", async () => {
    mockedCopyAsync.mockImplementation(async ({ to }) => {
      files.add(to);
    });

    const result = await persistCaptureUri("content://media/external/images/42", "packing-photo-3.jpg");

    expect(result).toBe("file:///cache/packing-photo-3.jpg");
    expect(copyCalls).toHaveLength(0);
    expect(mockedCopyAsync).toHaveBeenCalledTimes(1);
  });

  it("serializes concurrent retries targeting the same destination without Destination already exists", async () => {
    files.add("file:///tmp/first.jpg");
    files.add("file:///tmp/second.jpg");
    let releaseFirst!: () => void;
    let attempt = 0;
    mockCopyImpl = async (_from, to) => {
      attempt += 1;
      if (attempt === 1) {
        await new Promise<void>((resolve) => {
          releaseFirst = resolve;
        });
      }
      if (files.has(to)) throw new Error("Destination already exists");
      files.add(to);
    };

    const first = persistCaptureUri("file:///tmp/first.jpg", "packing-photo-same.jpg");
    const second = persistCaptureUri("file:///tmp/second.jpg", "packing-photo-same.jpg");
    await Promise.resolve();
    await Promise.resolve();
    releaseFirst();

    const [a, b] = await Promise.all([first, second]);
    expect(a).toBe("file:///cache/packing-photo-same.jpg");
    expect(b).toBe("file:///cache/packing-photo-same.jpg");
    expect(mockedCopyAsync).not.toHaveBeenCalled();
  });

  it("cleans up and throws unreadable_capture when both copy paths fail", async () => {
    files.add("file:///tmp/broken.jpg");
    mockCopyImpl = async (_from, to) => {
      files.add(to);
      throw new Error("copy_failed");
    };
    mockedCopyAsync.mockImplementation(async ({ to }) => {
      files.add(to);
      throw new Error("resolver_failed");
    });

    await expect(persistCaptureUri("file:///tmp/broken.jpg", "packing-photo-fail.jpg")).rejects.toThrow(
      "unreadable_capture",
    );
    expect(files.has("file:///cache/packing-photo-fail.jpg")).toBe(false);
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
