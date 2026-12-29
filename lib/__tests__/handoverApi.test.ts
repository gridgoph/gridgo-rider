import { redelivery } from "@/test/redelivery";
import { cashAcceptance } from "@/lib/cash";
import { acceptOffer, ApiError, getHandover, recordDelivery } from "@/lib/api";

const originalFetch = global.fetch;
const fetchMock = jest.fn();
beforeEach(() => { global.fetch = fetchMock; fetchMock.mockReset(); });
afterEach(() => { global.fetch = originalFetch; });
function respond(body: unknown, status = 200) {
  fetchMock.mockResolvedValue({ ok: status === 200, status, text: async () => JSON.stringify(body) });
}

it("reads otpRequired without exposing credentials, and preserves explicit no-code", async () => {
  respond({ handover: { otpRequired: true, otp: "012345", qrToken: "private" } });
  expect(await getHandover("ord_1")).toEqual({ otpRequired: true });
  respond({ handover: null });
  expect(await getHandover("ord_1")).toBeNull();
});

it.each([{}, { handover: {} }, { handover: { otp: "012345" } }])(
  "does not turn an unexpected response into an evidence-only delivery: %p", async (body) => {
    respond(body);
    await expect(getHandover("ord_1")).rejects.toThrow(/needs a handover code/);
  },
);

it("does not treat a missing route as permission to omit a code", async () => {
  respond({ error: "not_found" }, 404);
  await expect(getHandover("ord_1")).rejects.toBeInstanceOf(ApiError);
});

it.each(["photo", "signature"] as const)("sends a leading-zero code with attached %s evidence", async (evidenceType) => {
  respond({ order: { id: "ord_1", state: "issue_window_open" } });
  await expect(recordDelivery("ord_1", { evidenceType, evidenceFileId: "fil_1", otp: "012345" }))
    .resolves.toMatchObject({ state: "issue_window_open" });
  expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ evidenceType, evidenceFileId: "fil_1", otp: "012345" });
});

it("keeps cash accept retries keyed but confirms a shop advance only on the original leg", async () => {
  respond({ order: { id: "ord_1", state: "rider_assigned" } });
  await acceptOffer("ord_1", "first", cashAcceptance({ cash: { ...redelivery.cash, status: "due" } }, "first"));
  await acceptOffer("ord_1", "second", cashAcceptance(redelivery, "second"));
  const [first, second] = fetchMock.mock.calls.map(([, request]) => request);
  expect(JSON.parse(first.body)).toEqual({ offerId: "first", shopCashConfirmed: true });
  expect(JSON.parse(second.body)).toEqual({ offerId: "second" });
  expect(second.headers["Idempotency-Key"]).toBe("rider-accept-second");
});
