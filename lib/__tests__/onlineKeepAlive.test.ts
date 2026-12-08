import { ONLINE_NOTICE, tripOwnsForeground, wantsOnlineKeepAlive, type KeepAliveInput } from "@/lib/onlineKeepAlive";

const base: KeepAliveInput = { userId: "r1", held: false, canWork: true, online: true, order: null };

describe("wantsOnlineKeepAlive", () => {
  it("runs while an approved rider is online with no job", () => {
    expect(wantsOnlineKeepAlive(base)).toBe(true);
  });

  it("stops when the rider goes offline, signs out, is held or cannot work", () => {
    expect(wantsOnlineKeepAlive({ ...base, online: false })).toBe(false);
    expect(wantsOnlineKeepAlive({ ...base, userId: null })).toBe(false);
    expect(wantsOnlineKeepAlive({ ...base, held: true })).toBe(false);
    expect(wantsOnlineKeepAlive({ ...base, canWork: false })).toBe(false);
  });

  it("hands over to the trip service for the tracked job, and back when it ends", () => {
    for (const state of ["rider_assigned", "picked_up", "out_for_delivery"]) {
      expect(wantsOnlineKeepAlive({ ...base, order: { riderId: "r1", state } })).toBe(false);
    }
    for (const state of ["delivered", "completed", "cancelled"]) {
      expect(wantsOnlineKeepAlive({ ...base, order: { riderId: "r1", state } })).toBe(true);
    }
  });

  it("does not step aside for someone else's job", () => {
    expect(tripOwnsForeground({ userId: "r1", order: { riderId: "r2", state: "picked_up" } })).toBe(false);
    expect(wantsOnlineKeepAlive({ ...base, order: { riderId: "r2", state: "picked_up" } })).toBe(true);
  });
});

it("keeps the notice short, plain and without emoji", () => {
  for (const text of Object.values(ONLINE_NOTICE)) {
    expect(text.length).toBeLessThan(70);
    expect(text).not.toMatch(/\p{Extended_Pictographic}/u);
  }
});
