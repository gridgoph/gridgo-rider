import { renderHook } from "@testing-library/react-native";

import { useNewestRead } from "@/hooks/useReadVersion";

it("keeps an older answer until a newer one is adopted, never after it", async () => {
  const { result } = await renderHook(() => useNewestRead());
  const first = result.current.begin();
  const second = result.current.begin();
  expect(first.adopt()).toBe(true);
  expect(second.adopt()).toBe(true);
  // Landing late, the first answer may not replace the second.
  expect(first.adopt()).toBe(false);
});

it("drops anything read before the rider acted", async () => {
  const { result } = await renderHook(() => useNewestRead());
  const before = result.current.begin();
  result.current.barrier();
  const after = result.current.begin();
  expect(before.adopt()).toBe(false);
  expect(before.latest()).toBe(false);
  expect(after.adopt()).toBe(true);
});

it("reports an error only from the latest read", async () => {
  const { result } = await renderHook(() => useNewestRead());
  const first = result.current.begin();
  const second = result.current.begin();
  expect(first.latest()).toBe(false);
  expect(second.latest()).toBe(true);
});

it("adopts nothing after the screen has gone", async () => {
  const view = await renderHook(() => useNewestRead());
  const read = view.result.current.begin();
  await view.unmount();
  expect(read.adopt()).toBe(false);
});
