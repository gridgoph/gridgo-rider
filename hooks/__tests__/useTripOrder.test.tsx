import { act, renderHook } from "@testing-library/react-native";

import { useTripOrder, type TripOrderRead } from "@/hooks/useTripOrder";
import * as api from "@/lib/api";
import { setLiveOwner } from "@/lib/live";

jest.mock("@/hooks/useLiveRefresh", () => ({ useLiveRefresh: () => undefined }));
jest.mock("@/lib/api", () => ({ ...jest.requireActual("@/lib/api"), getOrder: jest.fn() }));

const getOrder = api.getOrder as jest.Mock;
const order = { id: "ord_1", state: "out_for_delivery" } as api.Order;

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** Start a read and record how it settles, without awaiting it. */
function track(read: Promise<TripOrderRead>) {
  const seen: { value: TripOrderRead | "pending" } = { value: "pending" };
  void read.then((value) => {
    seen.value = value;
  });
  return seen;
}

async function mounted() {
  getOrder.mockResolvedValueOnce(order);
  const hook = await renderHook(() => useTripOrder("ord_1"));
  await act(async () => undefined);
  return hook;
}

describe("useTripOrder reads (gridgo-rider#249)", () => {
  let owner = 0;
  beforeEach(() => {
    getOrder.mockReset();
    setLiveOwner(`owner_${++owner}`);
  });

  it("answers a superseded read with the newer read of the same job and account, while it is still pending", async () => {
    const { result } = await mounted();
    const first = deferred<api.Order>();
    getOrder.mockReturnValueOnce(first.promise).mockResolvedValueOnce(order);
    let a!: ReturnType<typeof track>;
    await act(async () => {
      a = track(result.current.reload("refresh"));
      await result.current.reload("refresh");
    });
    expect(a.value).toBe("adopted");
    await act(async () => first.resolve({ ...order, state: "cancelled" } as api.Order));
    expect(result.current.order?.state).toBe("out_for_delivery");
  });

  it("settles at once when the account changed and no other read replaces it", async () => {
    const { result } = await mounted();
    const first = deferred<api.Order>();
    getOrder.mockReturnValueOnce(first.promise);
    let a!: ReturnType<typeof track>;
    await act(async () => {
      a = track(result.current.reload("refresh"));
    });
    // The old request is still stalled: the change of account alone settles it.
    await act(async () => setLiveOwner("someone_else"));
    expect(a.value).toBe("failed");

    // Its late answer changes nothing.
    await act(async () => first.resolve({ ...order, state: "cancelled" } as api.Order));
    expect(a.value).toBe("failed");
    expect(result.current.order?.state).toBe("out_for_delivery");
  });

  it("never answers an old account's read with a read made for the new one", async () => {
    const { result } = await mounted();
    const first = deferred<api.Order>();
    getOrder.mockReturnValueOnce(first.promise);
    let a!: ReturnType<typeof track>;
    await act(async () => {
      a = track(result.current.reload("refresh"));
    });
    await act(async () => setLiveOwner("someone_else"));
    expect(a.value).toBe("failed");
    getOrder.mockResolvedValueOnce(order);
    let b!: ReturnType<typeof track>;
    await act(async () => {
      b = track(result.current.reload("refresh"));
    });
    expect(b.value).toBe("adopted");
    expect(a.value).toBe("failed");
  });

  it("calls a refusal that asking again cannot change refused, and anything else failed", async () => {
    const { result } = await mounted();
    getOrder.mockRejectedValueOnce(new api.ApiError(426, { error: "app_update_required" }));
    let read: TripOrderRead | undefined;
    await act(async () => {
      read = await result.current.reload("refresh");
    });
    expect(read).toBe("refused");

    getOrder.mockRejectedValueOnce(new TypeError("Network request failed"));
    await act(async () => {
      read = await result.current.reload("refresh");
    });
    expect(read).toBe("failed");
  });
});
