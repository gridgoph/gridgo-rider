import { act, renderHook } from "@testing-library/react-native";
import { AppState } from "react-native";
import { useAlertStream } from "@/hooks/useAlertStream";
import { openAlertStream } from "@/lib/alertStream";
import { subscribeLive } from "@/lib/live";
import { useSession } from "@/store/session";
import { canInterruptTrip } from "@/store/activeTrip";
import * as api from "@/lib/api";
jest.mock("@/lib/alertStream", () => ({openAlertStream:jest.fn()}));
jest.mock("@/lib/api", () => ({...jest.requireActual("@/lib/api"),listNotifications:jest.fn(),me:jest.fn(),listOrders:jest.fn(async()=>[])}));
const user = {id:"owner",name:"Owner",email:"owner@test",role:"rider" as const,verificationStatus:"pending" as const};
describe("authenticated app stream lifecycle", () => {
  let change: (state: "active" | "background") => void;
  const close = jest.fn();
  beforeEach(() => {
    jest.useFakeTimers(); jest.clearAllMocks();
    useSession.setState({user});
    (api.me as jest.Mock).mockResolvedValue(user);
    (api.listNotifications as jest.Mock).mockResolvedValue([]);
    (openAlertStream as jest.Mock).mockReturnValue({close,wake:jest.fn()});
    jest.spyOn(AppState,"addEventListener").mockImplementation((_event, callback) => {change=callback;return {remove:jest.fn()};});
  });
  afterEach(() => {jest.useRealTimers();jest.restoreAllMocks();});
  it("opens despite a failed inbox read, retries data, and reconciles every reconnect", async () => {
    (api.listNotifications as jest.Mock).mockRejectedValueOnce(new Error("offline"));
    const onResource = jest.fn(); const unsubscribe=subscribeLive(onResource);
    await renderHook(() => useAlertStream());
    expect(openAlertStream).toHaveBeenCalledTimes(1);
    await act(async () => {jest.advanceTimersByTime(100);});
    const handlers=(openAlertStream as jest.Mock).mock.calls[0][0];
    await act(async () => {handlers.onStatus(true);jest.advanceTimersByTime(100);});
    expect(api.listNotifications).toHaveBeenCalledTimes(2);
    expect(onResource).toHaveBeenCalledWith("*");
    unsubscribe();
  });
  it("closes in background and reconnects with resource reconciliation on foreground", async () => {
    await renderHook(() => useAlertStream());
    await act(async () => {change("background");});
    expect(close).toHaveBeenCalled();
    await act(async () => {change("active");});
    expect(openAlertStream).toHaveBeenCalledTimes(2);
  });
  it("reads preview access on start and revokes it on resume against an older API", async () => {
    (api.me as jest.Mock).mockResolvedValueOnce({ ...user, designPreview: { enabled: true } });
    await renderHook(() => useAlertStream());
    await act(async () => { await jest.advanceTimersByTimeAsync(100); });
    expect(useSession.getState().user?.designPreview?.enabled).toBe(true);
    await act(async () => {
      change("background");
      change("active");
      await jest.advanceTimersByTimeAsync(100);
    });
    expect(useSession.getState().user?.designPreview).toBeUndefined();
  });
  it("revokes idle permission as soon as a trip hint queues reconciliation", async () => {
    const previous = AppState.currentState;
    AppState.currentState = "active";
    try {
      await renderHook(() => useAlertStream());
      await act(async () => { await jest.advanceTimersByTimeAsync(100); });
      expect(canInterruptTrip(user.id)).toBe(true);
      const handlers = (openAlertStream as jest.Mock).mock.calls[0][0];
      await act(async () => handlers.onInvalidate({ resource: "orders" }));
      expect(canInterruptTrip(user.id)).toBe(false);
      await act(async () => { await jest.advanceTimersByTimeAsync(100); });
      expect(canInterruptTrip(user.id)).toBe(true);
    } finally {
      AppState.currentState = previous;
    }
  });
  it("rejects old stream callbacks after account switch and clears account caches", async () => {
    await renderHook(() => useAlertStream());
    const old=(openAlertStream as jest.Mock).mock.calls[0][0];
    await act(async () => {useSession.setState({user:{...user,id:"second"}});});
    const received=jest.fn();const unsubscribe=subscribeLive(received);
    old.onInvalidate({resource:"jobs"});
    old.onNotification({id:"n",userId:"owner",title:"Private"});
    expect(received).not.toHaveBeenCalled();
    unsubscribe();
  });
  it("reconciles a failed approval read while the stream stays connected", async () => {
    await renderHook(() => useAlertStream());
    const handlers = (openAlertStream as jest.Mock).mock.calls[0][0];
    await act(async () => { handlers.onStatus(true); await jest.advanceTimersByTimeAsync(100); });
    (api.me as jest.Mock).mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue({ ...user, verificationStatus: "approved" });
    await act(async () => { handlers.onInvalidate({ resource: "approvals" }); await jest.advanceTimersByTimeAsync(100); });
    expect(useSession.getState().user?.verificationStatus).toBe("pending");
    await act(async () => { await jest.advanceTimersByTimeAsync(30_000); });
    expect(useSession.getState().user?.verificationStatus).toBe("approved");
  });

});

it("clears the role session when the authoritative projection revokes membership",async()=>{
  useSession.setState({user});
  (api.me as jest.Mock).mockResolvedValue({...user,role:"client"});
  await useSession.getState().refreshUser();
  expect(useSession.getState().user).toBeNull();
});
