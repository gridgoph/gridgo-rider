import * as api from "@/lib/api";
import { forgetPreparedPhotos } from "@/lib/upload/compress";
import { newUploadKey, startUpload } from "@/lib/upload/send";

jest.mock("@/lib/api", () => ({ ...jest.requireActual("@/lib/api"), uploadFile: jest.fn() }));

const mockRender = jest.fn();
const mockResize = jest.fn();
const mockSave = jest.fn();
jest.mock("expo-image-manipulator", () => ({
  SaveFormat: { JPEG: "jpeg" },
  ImageManipulator: {
    manipulate: () => ({
      renderAsync: () => mockRender(),
      resize: (size: unknown) => {
        mockResize(size);
        return { renderAsync: () => mockRender() };
      },
    }),
  },
}));

const uploadFile = jest.mocked(api.uploadFile);
const pdf = { uri: "file:///licence.pdf", name: "licence.pdf", mimeType: "application/pdf" };

function answers(...results: ({ fileId: string } | Error)[]) {
  for (const result of results) {
    uploadFile.mockImplementationOnce(() => ({
      done: result instanceof Error ? Promise.reject(result) : Promise.resolve(result),
      cancel: jest.fn(),
    }));
  }
}

beforeEach(() => {
  uploadFile.mockReset();
  mockRender.mockReset();
  mockResize.mockReset();
  mockSave.mockReset();
  forgetPreparedPhotos();
  mockRender.mockResolvedValue({ width: 4000, height: 3000, saveAsync: (options: unknown) => mockSave(options) });
  mockSave.mockResolvedValue({ uri: "file:///cache/small.jpg", width: 2048, height: 1536 });
});

it("sends with an idempotency key and both clocks", async () => {
  answers({ fileId: "file_1" });
  const handle = startUpload(pdf, "rider_verification_document");
  await expect(handle.done).resolves.toEqual({ fileId: "file_1" });
  expect(handle.key).toMatch(/^[0-9a-f-]{36}$/);
  expect(uploadFile).toHaveBeenCalledWith(expect.objectContaining({ uri: pdf.uri }), "rider_verification_document", undefined, {
    idempotencyKey: handle.key,
    stallMs: 30_000,
    totalMs: 90_000,
  });
});

it("tries a stalled line once more with the same file and the same key", async () => {
  answers(new api.ApiError(0, { error: "upload_stalled" }), { fileId: "file_2" });
  const progress = jest.fn();
  const handle = startUpload(pdf, "rider_verification_document", progress);
  await expect(handle.done).resolves.toEqual({ fileId: "file_2" });
  expect(uploadFile).toHaveBeenCalledTimes(2);
  expect(uploadFile.mock.calls[1][3]).toMatchObject({ idempotencyKey: handle.key });
  expect(uploadFile.mock.calls[1][0]).toEqual(uploadFile.mock.calls[0][0]);
  expect(progress).toHaveBeenCalledWith(0);
});

it("does not retry a timeout on its own: GRIDGO may have the file", async () => {
  answers(new api.ApiError(0, { error: "upload_timeout" }));
  const handle = startUpload(pdf, "rider_verification_document");
  await expect(handle.done).rejects.toMatchObject({ body: { error: "upload_timeout" } });
  expect(uploadFile).toHaveBeenCalledTimes(1);
});

it("Try again passes the first try's key back in", async () => {
  answers(new api.ApiError(503, { error: "storage_unavailable" }), { fileId: "file_3" });
  const first = startUpload(pdf, "rider_verification_document");
  await expect(first.done).rejects.toBeTruthy();
  const again = startUpload(pdf, "rider_verification_document", undefined, { idempotencyKey: first.key });
  await expect(again.done).resolves.toEqual({ fileId: "file_3" });
  expect(again.key).toBe(first.key);
  expect(uploadFile.mock.calls[1][3]).toMatchObject({ idempotencyKey: first.key });
});

it("shrinks a big licence photo to a 2048 px JPEG before sending it", async () => {
  answers({ fileId: "file_4" });
  const handle = startUpload(
    { uri: "file:///cache/IMG_1.png", name: "IMG_1.png", mimeType: "image/png", size: 3_900_000 },
    "rider_verification_document",
  );
  await expect(handle.done).resolves.toEqual({ fileId: "file_4" });
  expect(mockResize).toHaveBeenCalledWith({ width: 2048 });
  expect(mockSave).toHaveBeenCalledWith({ compress: 0.8, format: "jpeg" });
  expect(uploadFile.mock.calls[0][0]).toMatchObject({ uri: "file:///cache/small.jpg", name: "IMG_1.jpg", mimeType: "image/jpeg" });
});

it("never touches a PDF, and sends a photo as picked when shrinking fails", async () => {
  answers({ fileId: "file_5" }, { fileId: "file_6" });
  await startUpload({ ...pdf, size: 9_000_000 }, "rider_verification_document").done;
  expect(mockRender).not.toHaveBeenCalled();
  expect(uploadFile.mock.calls[0][0]).toMatchObject({ uri: pdf.uri });

  mockRender.mockRejectedValueOnce(new Error("decode failed"));
  await startUpload({ uri: "file:///qr.jpg", name: "qr.jpg", mimeType: "image/jpeg", size: 5_000_000 }, "rider_payout_qr").done;
  expect(uploadFile.mock.calls[1][0]).toMatchObject({ uri: "file:///qr.jpg", name: "qr.jpg" });
});

it("makes keys from a secure random source only, never Math.random", () => {
  const random = jest.spyOn(Math, "random");
  const a = newUploadKey();
  const b = newUploadKey();
  expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  expect(b).not.toBe(a);
  expect(random).not.toHaveBeenCalled();
  random.mockRestore();
});
