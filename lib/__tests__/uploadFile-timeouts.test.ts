import { Platform } from "react-native";

import * as api from "@/lib/api";
import { setLiveOwner } from "@/lib/live";

// Two clocks on `POST /files`: a line that goes quiet while sending is
// stalled; GRIDGO taking its time once every byte is out is checking.

class Xhr {
  static all: Xhr[] = [];
  status = 0;
  responseText = "";
  upload = { onprogress: null as ((event: ProgressEvent) => void) | null };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  open = jest.fn();
  setRequestHeader = jest.fn();
  getResponseHeader = (_name: string): string | null => null;
  send = jest.fn();
  abort = jest.fn(() => this.onabort?.());
  constructor() {
    Xhr.all.push(this);
  }
  progress(loaded: number, total: number) {
    this.upload.onprogress?.({ lengthComputable: true, loaded, total } as ProgressEvent);
  }
  answer(status: number, body: unknown) {
    this.status = status;
    this.responseText = JSON.stringify(body);
    this.onload?.();
  }
}

const originalXhr = global.XMLHttpRequest;
const originalOS = Platform.OS;
const asset = { uri: "blob:fixture", name: "licence.jpg", mimeType: "image/jpeg", file: {} as Blob };
let form: typeof FormData;
let originalLocation: Location;


async function settle() {
  for (let i = 0; i < 8; i += 1) await Promise.resolve();
}

function header(xhr: Xhr, name: string): string | undefined {
  return xhr.setRequestHeader.mock.calls.find(([key]) => key === name)?.[1];
}

beforeEach(() => {
  Xhr.all = [];
  Platform.OS = "web";
  originalLocation = window.location;
  Object.defineProperty(window, "location", { value: { hostname: "localhost" }, configurable: true });
  form = global.FormData;
  global.FormData = class { append() {} } as unknown as typeof FormData;
  global.XMLHttpRequest = Xhr as unknown as typeof XMLHttpRequest;
  setLiveOwner("rider-a");
  api.setToken("tok_test");
  jest.useFakeTimers();
});

afterEach(() => {
  jest.useRealTimers();
  Platform.OS = originalOS;
  global.FormData = form;
  Object.defineProperty(window, "location", { value: originalLocation, configurable: true });
  global.XMLHttpRequest = originalXhr;
  setLiveOwner(null);
  api.setToken(null);
});

it("sends the idempotency key and the rider role", async () => {
  const upload = api.uploadFile(asset, "rider_verification_document", undefined, { idempotencyKey: "key-1" });
  await settle();
  expect(header(Xhr.all[0], "Idempotency-Key")).toBe("key-1");
  expect(header(Xhr.all[0], "X-GRIDGO-Role")).toBe("rider");
  Xhr.all[0].answer(201, { file: { fileId: "file_1" } });
  await expect(upload.done).resolves.toMatchObject({ fileId: "file_1" });
});

it("calls a line with no progress for the stall time stalled", async () => {
  const upload = api.uploadFile(asset, "rider_verification_document", undefined, { stallMs: 30_000, totalMs: 90_000 });
  await settle();
  Xhr.all[0].progress(10, 100);
  jest.advanceTimersByTime(29_000);
  Xhr.all[0].progress(20, 100);
  jest.advanceTimersByTime(29_000);
  expect(Xhr.all[0].abort).not.toHaveBeenCalled();
  jest.advanceTimersByTime(1_001);
  await expect(upload.done).rejects.toMatchObject({ status: 0, body: { error: "upload_stalled" } });
});

it("never calls GRIDGO checking a sent file a stall; only the total budget ends it", async () => {
  const upload = api.uploadFile(asset, "rider_verification_document", undefined, { stallMs: 30_000, totalMs: 90_000 });
  await settle();
  Xhr.all[0].progress(100, 100);
  jest.advanceTimersByTime(60_000);
  expect(Xhr.all[0].abort).not.toHaveBeenCalled();
  jest.advanceTimersByTime(30_001);
  await expect(upload.done).rejects.toMatchObject({ status: 0, body: { error: "upload_timeout" } });
});

it("tells a line lost after every byte went from one lost while sending", async () => {
  const sent = api.uploadFile(asset, "rider_verification_document", undefined, { stallMs: 30_000, totalMs: 90_000 });
  await settle();
  Xhr.all[0].progress(100, 100);
  Xhr.all[0].onerror?.();
  await expect(sent.done).rejects.toMatchObject({ body: { error: "upload_unconfirmed" } });

  const sending = api.uploadFile(asset, "rider_verification_document", undefined, { stallMs: 30_000, totalMs: 90_000 });
  await settle();
  Xhr.all[1].progress(40, 100);
  Xhr.all[1].onerror?.();
  await expect(sending.done).rejects.toMatchObject({ body: { error: "upload_network" } });
});

it("accepts a matching ready replay and rejects a different purpose", async () => {
  const start = () => api.uploadFile(asset, "rider_verification_document", undefined, { idempotencyKey: "retry-key" });
  const replay = start();
  await settle();
  Xhr.all[0].answer(200, { file: { fileId: "file_1", purpose: "rider_verification_document", state: "ready" } });
  await expect(replay.done).resolves.toEqual({ fileId: "file_1" });

  const mismatch = start();
  await settle();
  Xhr.all[1].answer(200, { file: { fileId: "file_2", purpose: "rider_payout_qr", state: "ready" } });
  await expect(mismatch.done).rejects.toMatchObject({ body: { error: "upload_unconfirmed" } });
});

it("returns the pending-key response's Retry-After to the sender", async () => {
  const upload = api.uploadFile(asset, "rider_verification_document");
  await settle();
  Xhr.all[0].getResponseHeader = (name: string) => name === "Retry-After" ? "3" : null;
  Xhr.all[0].answer(409, { error: "upload_in_progress" });
  await expect(upload.done).rejects.toMatchObject({ retryAfterMs: 3000 });
});

it("keeps a checking deadline separate from the transfer budget", async () => {
  const upload = api.uploadFile(asset, "packing_photo", undefined, { stallMs: 30_000, totalMs: 90_000, checkingMs: 120_000 });
  await settle();
  for (let elapsed = 0; elapsed < 80_000; elapsed += 20_000) {
    Xhr.all[0].progress(elapsed + 100, 100_000);
    jest.advanceTimersByTime(20_000);
  }
  Xhr.all[0].progress(100_000, 100_000);
  const checked = expect(upload.done).rejects.toMatchObject({ body: { error: "upload_unconfirmed" } });
  jest.advanceTimersByTime(119_999);
  expect(Xhr.all[0].abort).not.toHaveBeenCalled();
  jest.advanceTimersByTime(1);
  await checked;
});
