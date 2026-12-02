import { Platform } from "react-native";

import * as api from "@/lib/api";
import { setLiveOwner } from "@/lib/live";

// On Android `POST /files` goes through Expo's native uploader: React Native's
// Android XHR counts each byte twice and rarely reports the last one, so the
// card would sit on "Sending…" until the answer. Same clocks, same key.

type Progress = (event: { bytesSent: number; totalBytes: number }) => void;
type Task = {
  url: string;
  uri: string;
  options: { headers: Record<string, string>; parameters: Record<string, string>; fieldName: string };
  progress: Progress;
  finish: (result: { status: number; body: string } | undefined) => void;
  fail: () => void;
  cancelAsync: jest.Mock;
};

const mockTasks: Task[] = [];

jest.mock("expo-file-system", () => ({
  UploadType: { MULTIPART: 1 },
  File: class {
    uri: string;
    constructor(uri: string) { this.uri = uri; }
    createUploadTask(url: string, options: Task["options"] & { onProgress: Progress }) {
      const { onProgress, ...headersAndParts } = options;
      let finish: Task["finish"] = () => undefined;
      let fail: Task["fail"] = () => undefined;
      const done = new Promise<{ status: number; body: string } | undefined>((resolve, reject) => {
        finish = resolve;
        fail = () => reject(new Error("network"));
      });
      const task: Task = {
        url,
        uri: this.uri,
        options: headersAndParts,
        progress: onProgress,
        finish,
        fail,
        cancelAsync: jest.fn(fail),
      };
      mockTasks.push(task);
      return { uploadAsync: () => done, cancel: task.cancelAsync };
    }
  },
}));

const originalOS = Platform.OS;
const asset = { uri: "file:///cache/licence.jpg", name: "licence.jpg", mimeType: "image/jpeg" };

async function settle() {
  for (let i = 0; i < 8; i += 1) await Promise.resolve();
}

beforeEach(() => {
  mockTasks.length = 0;
  Platform.OS = "android";
  setLiveOwner("rider-a");
  api.setToken("tok_test");
  jest.useFakeTimers();
});

afterEach(() => {
  jest.useRealTimers();
  Platform.OS = originalOS;
  setLiveOwner(null);
  api.setToken(null);
});

it("streams the file from its URI with the key, the role and the purpose", async () => {
  const upload = api.uploadFile(asset, "rider_verification_document", undefined, { idempotencyKey: "key-1" });
  await settle();
  const [task] = mockTasks;
  expect(task.url).toMatch(/\/files$/);
  expect(task.uri).toBe(asset.uri);
  expect(task.options.fieldName).toBe("file");
  expect(task.options.parameters).toEqual({ purpose: "rider_verification_document" });
  expect(task.options.headers).toMatchObject({ "Idempotency-Key": "key-1", "X-GRIDGO-Role": "rider", Authorization: "Bearer tok_test" });
  task.finish({ status: 201, body: JSON.stringify({ file: { fileId: "file_1" } }) });
  await expect(upload.done).resolves.toEqual({ fileId: "file_1" });
});

it("reports Sending % and then every byte out, which the card shows as Checking", async () => {
  const progress = jest.fn();
  const upload = api.uploadFile(asset, "rider_verification_document", progress, { stallMs: 30_000, totalMs: 90_000 });
  await settle();
  mockTasks[0].progress({ bytesSent: 250, totalBytes: 1000 });
  expect(progress).toHaveBeenLastCalledWith(0.25);
  mockTasks[0].progress({ bytesSent: 1000, totalBytes: 1000 });
  expect(progress).toHaveBeenLastCalledWith(1);
  // GRIDGO checking the file is not a stall.
  jest.advanceTimersByTime(60_000);
  expect(mockTasks[0].cancelAsync).not.toHaveBeenCalled();
  mockTasks[0].finish({ status: 201, body: JSON.stringify({ file: { fileId: "file_2" } }) });
  await expect(upload.done).resolves.toEqual({ fileId: "file_2" });
});

it("calls a quiet line stalled and cancels the native task", async () => {
  const upload = api.uploadFile(asset, "rider_verification_document", undefined, { stallMs: 30_000, totalMs: 90_000 });
  await settle();
  mockTasks[0].progress({ bytesSent: 10, totalBytes: 1000 });
  jest.advanceTimersByTime(30_000);
  expect(mockTasks[0].cancelAsync).toHaveBeenCalled();
  await expect(upload.done).rejects.toMatchObject({ body: { error: "upload_stalled" } });
});

it("says the answer went missing, not the file, when the line drops after every byte", async () => {
  const upload = api.uploadFile(asset, "rider_verification_document");
  await settle();
  mockTasks[0].progress({ bytesSent: 1000, totalBytes: 1000 });
  mockTasks[0].fail();
  await expect(upload.done).rejects.toMatchObject({ body: { error: "upload_unconfirmed" } });
});

it("is a cancel when the rider cancels", async () => {
  const upload = api.uploadFile(asset, "rider_verification_document");
  await settle();
  upload.cancel();
  await expect(upload.done).rejects.toMatchObject({ body: { error: "upload_cancelled" } });
});

it("passes a refusal through with GRIDGO's answer", async () => {
  const upload = api.uploadFile(asset, "rider_verification_document");
  await settle();
  mockTasks[0].finish({ status: 413, body: JSON.stringify({ error: "file_too_large" }) });
  await expect(upload.done).rejects.toMatchObject({ status: 413, body: { error: "file_too_large" } });
});

it("keeps two device uploads isolated when one is cancelled", async () => {
  const firstProgress = jest.fn();
  const secondProgress = jest.fn();
  const first = api.uploadFile(asset, "packing_photo", firstProgress, { idempotencyKey: "first" });
  const second = api.uploadFile({ ...asset, uri: "file:///other.jpg" }, "packing_photo", secondProgress, { idempotencyKey: "second" });
  const stopped = expect(first.done).rejects.toMatchObject({ body: { error: "upload_cancelled" } });
  await settle();
  mockTasks[0].progress({ bytesSent: 30, totalBytes: 100 });
  first.cancel();
  mockTasks[0].progress({ bytesSent: 99, totalBytes: 100 });
  mockTasks[1].progress({ bytesSent: 100, totalBytes: 100 });
  mockTasks[1].finish({ status: 201, body: JSON.stringify({ file: { fileId: "other" } }) });
  await stopped;
  await expect(second.done).resolves.toEqual({ fileId: "other" });
  expect(firstProgress.mock.calls).toEqual([[0.3]]);
  expect(secondProgress.mock.calls).toEqual([[1]]);
  expect(mockTasks[1].cancelAsync).not.toHaveBeenCalled();
});
