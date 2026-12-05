import { listRiderPickupShops, PICKUP_DIRECTORY_TIMEOUT_MS } from "@/lib/api";

const originalFetch = global.fetch;
const fetchMock = jest.fn();
beforeEach(() => { global.fetch = fetchMock; fetchMock.mockReset(); });
afterEach(() => { global.fetch = originalFetch; });

function page(supplierId: string, nextCursor: string | null) {
  const body = { view: "rider-map", shops: [{ supplierId, shopName: "Shop", shop: null }], nextCursor };
  return { ok: true, status: 200, text: async () => JSON.stringify(body) };
}

it("requests the rider map and follows every page until the end of the directory", async () => {
  fetchMock.mockResolvedValueOnce(page("first", "next+/=")).mockResolvedValueOnce(page("second", null));
  expect((await listRiderPickupShops()).map(shop => shop.supplierId)).toEqual(["first", "second"]);
  expect(fetchMock.mock.calls.map(([url]) => new URL(url).search)).toEqual([
    "?view=rider-map", "?view=rider-map&cursor=next%2B%2F%3D",
  ]);
});

it("follows an empty candidate page to later eligible shops", async () => {
  fetchMock.mockResolvedValueOnce({ ok: true, status: 200, text: async () => JSON.stringify({
    view: "rider-map", shops: [], nextCursor: "more",
  }) }).mockResolvedValueOnce(page("eligible", null));
  expect((await listRiderPickupShops()).map(shop => shop.supplierId)).toEqual(["eligible"]);
});

it("rejects a looping cursor without replacing the map with an incomplete directory", async () => {
  fetchMock.mockResolvedValue(page("first", "stuck"));
  await expect(listRiderPickupShops()).rejects.toThrow(/cursor/);
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it("keeps the generic catalog out of the rider map when the API ignores the view", async () => {
  fetchMock.mockResolvedValue({ ok: true, status: 200, text: async () => '{"shops":[],"nextCursor":null}' });
  await expect(listRiderPickupShops()).rejects.toThrow(/directory unavailable/);
});

it("aborts a later page at the overall deadline even when each page takes less than its request timeout", async () => {
  jest.useFakeTimers();
  const signals: AbortSignal[] = [];
  fetchMock.mockImplementation((_url, init: RequestInit) => {
    signals.push(init.signal!);
    return new Promise(resolve => setTimeout(() => resolve(page("shop", String(signals.length))), 16_000));
  });
  try {
    const rejected = expect(listRiderPickupShops()).rejects.toThrow();
    await jest.advanceTimersByTimeAsync(PICKUP_DIRECTORY_TIMEOUT_MS);
    await rejected;
    expect(signals).toHaveLength(3);
    expect(signals[2].aborted).toBe(true);
  } finally { jest.useRealTimers(); }
});

it("cancels an in-flight page when the screen loses focus", async () => {
  const controller = new AbortController();
  fetchMock.mockImplementation(() => new Promise(() => {}));
  const rejected = expect(listRiderPickupShops(controller.signal)).rejects.toThrow();
  await Promise.resolve();
  controller.abort();
  await rejected;
  expect(fetchMock.mock.calls.length).toBeLessThanOrEqual(1);
});
