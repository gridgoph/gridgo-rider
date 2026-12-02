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
const asset = { uri: "file:///licence.jpg", name: "licence.jpg", mimeType: "image/jpeg" };

async function settle() {
  for (let i = 0; i < 8; i += 1) await Promise.resolve();
}

function header(xhr: Xhr, name: string): string | undefined {
  return xhr.setRequestHeader.mock.calls.find(([key]) => key === name)?.[1];
}

beforeEach(() => {
  Xhr.all = [];
  global.XMLHttpRequest = Xhr as unknown as typeof XMLHttpRequest;
  setLiveOwner("rider-a");
  api.setToken("tok_test");
  jest.useFakeTimers();
});

afterEach(() => {
  jest.useRealTimers();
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

it("counts against the file's own size when Android reports no total, so Checking still comes", async () => {
  const progress = jest.fn();
  const upload = api.uploadFile({ ...asset, size: 1000 }, "rider_verification_document", progress, { stallMs: 30_000, totalMs: 90_000 });
  await settle();
  Xhr.all[0].upload.onprogress?.({ lengthComputable: true, loaded: 400, total: -1 } as ProgressEvent);
  expect(progress).toHaveBeenLastCalledWith(0.4);
  // The multipart framing makes the last report a little over the file size.
  Xhr.all[0].upload.onprogress?.({ lengthComputable: true, loaded: 1180, total: -1 } as ProgressEvent);
  expect(progress).toHaveBeenLastCalledWith(1);
  // Every byte is out: GRIDGO checking it is not a stall.
  jest.advanceTimersByTime(60_000);
  expect(Xhr.all[0].abort).not.toHaveBeenCalled();
  Xhr.all[0].answer(201, { file: { fileId: "file_9" } });
  await expect(upload.done).resolves.toMatchObject({ fileId: "file_9" });
});

it("still says only Sending when neither the platform nor the picker knows the size", async () => {
  const progress = jest.fn();
  api.uploadFile(asset, "rider_verification_document", progress);
  await settle();
  Xhr.all[0].upload.onprogress?.({ lengthComputable: true, loaded: 400, total: -1 } as ProgressEvent);
  expect(progress).toHaveBeenLastCalledWith(null);
});
