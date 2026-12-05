import { listRiderPickupShops } from "@/lib/api";

const originalFetch = global.fetch;
const fetchMock = jest.fn();
beforeEach(() => { global.fetch = fetchMock; fetchMock.mockReset(); });
afterEach(() => { global.fetch = originalFetch; });

function page(supplierId: string, nextCursor: string | null) {
  const body = { shops: [{ supplierId, shopName: "Shop", shop: null }], nextCursor };
  return { ok: true, status: 200, text: async () => JSON.stringify(body) };
}

it("requests the rider map and follows every page on an older catalog API", async () => {
  fetchMock.mockResolvedValueOnce(page("first", "next+/=")).mockResolvedValueOnce(page("second", null));
  expect((await listRiderPickupShops()).map(shop => shop.supplierId)).toEqual(["first", "second"]);
  expect(fetchMock.mock.calls.map(([url]) => new URL(url).search)).toEqual([
    "?view=rider-map", "?view=rider-map&cursor=next%2B%2F%3D",
  ]);
});

it("rejects a looping cursor without replacing the map with an incomplete directory", async () => {
  fetchMock.mockResolvedValue(page("first", "stuck"));
  await expect(listRiderPickupShops()).rejects.toThrow(/repeated cursor/);
  expect(fetchMock).toHaveBeenCalledTimes(2);
});
