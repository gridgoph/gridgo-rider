import { act, renderHook, waitFor } from "@testing-library/react-native";

import { useDocumentUpload } from "@/hooks/useDocumentUpload";
import * as api from "@/lib/api";
import { startUpload } from "@/lib/upload/send";
import { useRiderApply } from "@/store/riderApply";

jest.mock("@/lib/upload/send", () => ({ startUpload: jest.fn(), newUploadKey: () => "key-picked-once" }));
jest.mock("@/lib/api", () => ({ ...jest.requireActual("@/lib/api"), attachRiderDocument: jest.fn() }));
jest.mock("@/lib/riderDocumentUpload", () => ({
  ...jest.requireActual("@/lib/riderDocumentUpload"),
  pickRiderDocument: jest.fn(async () => ({
    ok: true,
    file: { uri: "file:///plate.jpg", name: "plate.jpg", mimeType: "image/jpeg", size: 3_000_000 },
  })),
}));

const send = jest.mocked(startUpload);
const attach = jest.mocked(api.attachRiderDocument);

function sends(...results: ({ fileId: string } | Error)[]) {
  for (const result of results) {
    send.mockImplementationOnce((_asset, _purpose, _progress, options) => ({
      key: options?.idempotencyKey ?? "",
      done: result instanceof Error ? Promise.reject(result) : Promise.resolve(result),
      cancel: jest.fn(),
    }));
  }
}

beforeEach(() => {
  send.mockReset();
  attach.mockReset();
  jest.spyOn(useRiderApply.getState(), "load").mockResolvedValue(null);
});

async function pickPlate() {
  const view = await renderHook(() => useDocumentUpload());
  await act(async () => view.result.current.open("plate_photo"));
  await act(async () => {
    await view.result.current.pick("file");
  });
  return view;
}

it("keeps the photo and its key after a failure, so Try again sends the same file", async () => {
  sends(new api.ApiError(0, { error: "upload_network" }), { fileId: "file_plate" });
  attach.mockResolvedValue(undefined as never);
  const view = await pickPlate();

  const failed = view.result.current.uploads.plate_photo!;
  expect(failed.error).toBeTruthy();
  expect(failed.file.uri).toBe("file:///plate.jpg");
  expect(view.result.current.sending).toBe(false);

  await act(async () => view.result.current.retry("plate_photo"));
  await waitFor(() => expect(view.result.current.uploads.plate_photo).toBeUndefined());
  expect(send).toHaveBeenCalledTimes(2);
  expect(send.mock.calls[1][3]).toEqual({ idempotencyKey: "key-picked-once" });
  expect(send.mock.calls[1][0]).toMatchObject({ uri: "file:///plate.jpg" });
  expect(attach).toHaveBeenCalledWith("file_plate", expect.objectContaining({ riderDocumentType: "plate_photo" }));
});

it("only binds again when GRIDGO stored the file but the bind failed", async () => {
  sends({ fileId: "file_plate" });
  attach.mockRejectedValueOnce(new api.ApiError(503, { error: "storage_unavailable" })).mockResolvedValueOnce(undefined as never);
  const view = await pickPlate();
  expect(view.result.current.uploads.plate_photo?.fileId).toBe("file_plate");

  await act(async () => view.result.current.retry("plate_photo"));
  await waitFor(() => expect(view.result.current.uploads.plate_photo).toBeUndefined());
  expect(send).toHaveBeenCalledTimes(1);
  expect(attach).toHaveBeenCalledTimes(2);
});

it("forgets a stored file GRIDGO says it cannot use again", async () => {
  sends({ fileId: "file_plate" });
  attach.mockRejectedValueOnce(new api.ApiError(409, { error: "file_already_attached" }));
  const view = await pickPlate();
  expect(view.result.current.uploads.plate_photo?.fileId).toBeNull();
  expect(view.result.current.uploads.plate_photo?.error).toBeTruthy();
});
