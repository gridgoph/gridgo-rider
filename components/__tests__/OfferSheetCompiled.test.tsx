import * as babel from "@babel/core";
import { act, render, screen } from "@testing-library/react-native";
import path from "path";
import type { ComponentType } from "react";

import type { Order } from "@/lib/api";
import { useSession } from "@/store/session";

/*
  The offer sheet as a release build runs it (review of gridgo-rider#254).

  `app.json` turns the React Compiler on, and it memoises the pay line on its
  inputs. Jest's own transform does not run the compiler, so a clock read
  inside the calculation passed here and froze on a phone: a countdown render
  of the same offer reused a line that had stopped being true. These tests run
  the sheet and its status hook through the production transform — the Expo
  Babel preset, a production Metro caller, the compiler on — and mount that.
*/

jest.mock("@/lib/api", () => ({
  ...jest.requireActual("@/lib/api"),
  getRiderCommissionFree: jest.fn(),
}));
jest.mock("@/hooks/useRoute", () => ({ useRoute: () => ({ route: null, loading: false }) }));

const api = jest.requireMock("@/lib/api") as Record<string, jest.Mock>;
const ROOT = path.resolve(__dirname, "../..");

function compile(file: string, platform: "android" | "ios"): string {
  const out = babel.transformFileSync(path.join(ROOT, file), {
    babelrc: false,
    configFile: false,
    cwd: ROOT,
    presets: [require.resolve("babel-preset-expo")],
    caller: {
      name: "metro",
      bundler: "metro",
      platform,
      isDev: false,
      isServer: false,
      supportsReactCompiler: true,
      supportsStaticESM: false,
    } as babel.TransformCaller,
  });
  if (!out?.code) throw new Error(`${file} did not compile`);
  return out.code;
}

function load<T>(code: string, resolve: (id: string) => unknown): T {
  const module = { exports: {} as T };
  new Function("require", "module", "exports", code)(resolve, module, module.exports);
  return module.exports;
}

type Hook = typeof import("@/hooks/useCommissionFree");
type Sheet = typeof import("@/components/OfferSheet");

const offer = {
  id: "ord_week",
  state: "ready_for_dispatch",
  riderId: null,
  title: "Storefront tarpaulin",
  quantity: 1,
  address: "Matina Crossing, Davao City",
  deliveryFeeMinor: 8900,
  riderCommissionBps: 8000,
  riderPayoutMinor: 7120,
  timeline: [],
} as unknown as Order;

const activeWeek = {
  enabled: true,
  state: "active",
  commissionFreeStartDate: "2026-11-27",
  commissionFreeEndDate: "2026-12-04T15:59:59.999Z",
  totalDays: 7,
  day: 7,
  riderCommissionBps: 10000,
};

describe.each(["android", "ios"] as const)("the offer sheet under the production React Compiler (%s)", (platform) => {
  let OfferSheet: Sheet["OfferSheet"];
  let resetHook: Hook["resetCommissionFreeForTests"];

  beforeAll(() => {
    const sheetCode = compile("components/OfferSheet.tsx", platform);
    const hookCode = compile("hooks/useCommissionFree.ts", platform);
    // Proof the compiler ran, rather than a plain transform.
    expect(sheetCode).toContain("react/compiler-runtime");
    const hook = load<Hook>(hookCode, require);
    // Jest's own require, so the sheet shares this test's mocks and stores.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const sheet = load<Sheet>(sheetCode, (id) => (id === "@/hooks/useCommissionFree" ? hook : require(id)));
    OfferSheet = sheet.OfferSheet;
    resetHook = hook.resetCommissionFreeForTests;
  });

  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    resetHook();
    useSession.setState({ user: { id: "user_rider", role: "rider" } } as never);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  /** The compiled sheet with the same offer, at a given second of its countdown. */
  function Compiled({ secondsLeft }: { secondsLeft: number }) {
    const Sheet = OfferSheet as ComponentType<Parameters<Sheet["OfferSheet"]>[0]>;
    return (
      <Sheet
        offer={offer}
        secondsLeft={secondsLeft}
        fractionLeft={secondsLeft / 30}
        busy={null}
        error={null}
        onAccept={jest.fn()}
        onDecline={jest.fn()}
      />
    );
  }

  /** One countdown second: the clock moves and the same offer renders again. */
  async function tick(view: Awaited<ReturnType<typeof render>>, secondsLeft: number) {
    await act(async () => {
      jest.advanceTimersByTime(1_000);
    });
    await view.rerender(<Compiled secondsLeft={secondsLeft} />);
  }

  const flush = async (ms: number) => {
    await act(async () => {
      jest.advanceTimersByTime(ms);
    });
    for (let i = 0; i < 10; i += 1) {
      await act(async () => {
        await Promise.resolve();
      });
    }
  };

  it("drops the share and shows the floor when a cached 'off' answer passes its freshness limit, same offer", async () => {
    jest.setSystemTime(new Date("2026-12-03T04:00:00.000Z"));
    // One 'off' answer; any later read never comes back, so nothing but the
    // answer's age can change the line.
    api.getRiderCommissionFree
      .mockResolvedValueOnce({ ...activeWeek, enabled: false })
      .mockReturnValue(new Promise(() => undefined));
    const first = await render(<Compiled secondsLeft={30} />);
    await flush(10);
    expect(screen.getByText("80% of the ₱89.00 delivery fee")).toBeTruthy();
    await first.unmount();

    // 55 s later another sheet opens on the cached answer, then counts down.
    await flush(54_990);
    const view = await render(<Compiled secondsLeft={30} />);
    expect(screen.getByText("80% of the ₱89.00 delivery fee")).toBeTruthy();
    for (let left = 29; left >= 24; left -= 1) await tick(view, left);

    // The answer is now 61 s old.
    expect(screen.getByText("You earn at least")).toBeTruthy();
    expect(screen.getByText("Of the ₱89.00 delivery fee")).toBeTruthy();
    expect(screen.queryByText(/80%/)).toBeNull();
    expect(screen.getByText("₱71.20")).toBeTruthy();
  });

  it("states the normal share once the week ends at midnight, same offer", async () => {
    jest.setSystemTime(new Date("2026-12-04T15:59:54.000Z")); // 11:59:54 PM Manila
    api.getRiderCommissionFree.mockResolvedValueOnce(activeWeek).mockReturnValue(new Promise(() => undefined));
    const view = await render(<Compiled secondsLeft={30} />);
    await flush(10);
    expect(screen.getByText("You earn at least")).toBeTruthy();

    for (let left = 29; left >= 24; left -= 1) await tick(view, left);
    // 12:00:00.010 AM Manila.
    await act(async () => {
      jest.advanceTimersByTime(50);
    });
    await view.rerender(<Compiled secondsLeft={24} />);

    expect(screen.getByText("You earn")).toBeTruthy();
    expect(screen.getByText("80% of the ₱89.00 delivery fee")).toBeTruthy();
  });
});
