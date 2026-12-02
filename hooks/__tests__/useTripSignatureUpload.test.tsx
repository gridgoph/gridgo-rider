import { act, renderHook } from "@testing-library/react-native";

import { useTripSignatureUpload } from "@/hooks/useTripSignatureUpload";
import { HANDOFF_SIGNATURE_TARGETS, uploadEvidence } from "@/lib/attachments";
import type { ProofEvidence } from "@/lib/proofEvidence";

jest.mock("@/lib/attachments", () => ({
  ...jest.requireActual("@/lib/attachments"),
  uploadEvidence: jest.fn(),
}));

const photo: ProofEvidence = {
  kind: "signature",
  uri: "file:///signature.png",
  fileName: "signature.png",
  mimeType: "image/png",
  capturedAt: "2026-11-09T12:00:00.000Z",
  sizeBytes: 1024,
};

it("retries the captured PNG and its checkpoint until the signer changes the ink", async () => {
  const upload = jest.mocked(uploadEvidence);
  const checkpoint = { scopeKey: "signature", uploaded: {}, attached: {}, keys: { handoff_signature: "key" } };
  const done = { handoff_signature: "file_1" };
  upload.mockImplementationOnce(() => ({
    checkpoint, result: Promise.reject(new Error("connection lost")), cancel: jest.fn(),
  }));
  upload.mockImplementation(() => ({ checkpoint, result: Promise.resolve(done), cancel: jest.fn() }));
  const { result } = await renderHook(() => useTripSignatureUpload("ord_1", "pickup", HANDOFF_SIGNATURE_TARGETS));
  const render = jest.fn(async () => photo);
  const report = jest.fn();
  await act(async () => {
    await expect(result.current.save("ord_1", render, report)).rejects.toThrow("connection lost");
    await expect(result.current.save("ord_1", render, report)).resolves.toEqual(done);
  });
  expect(render).toHaveBeenCalledTimes(1);
  expect(upload.mock.calls[1]?.[0]).toMatchObject({ evidence: photo, resume: checkpoint });
  await act(async () => {
    result.current.reset();
    await result.current.save("ord_1", render, report);
  });
  expect(render).toHaveBeenCalledTimes(2);
  expect(upload.mock.calls[2]?.[0].resume).toBeUndefined();
});
