import { Linking, Platform } from "react-native";
import * as Notifications from "expo-notifications";
import {act,renderHook} from "@testing-library/react-native";
import {offerAlertAtLaunch, usePushNotifications} from "@/hooks/usePushNotifications";
import {forgetOfferRead} from "@/lib/offerRead";
import {useOfferOpening} from "@/store/offerOpening";
import {useSession} from "@/store/session";
import {invalidate} from "@/lib/live";
import * as api from "@/lib/api";
let mockReady=false;
const mockPush=jest.fn();
const mockLast=jest.fn();
jest.mock("expo-router",()=>({useRouter:()=>({push:mockPush}),useRootNavigationState:()=>mockReady?{key:"root"}:undefined}));
jest.mock("expo-notifications",()=>({
  setNotificationHandler:jest.fn(),getLastNotificationResponseAsync:()=>mockLast(),getLastNotificationResponse:jest.fn(()=>null),clearLastNotificationResponseAsync:jest.fn(async()=>{}),
  addNotificationResponseReceivedListener:jest.fn(()=>({remove:jest.fn()})),addNotificationReceivedListener:jest.fn(()=>({remove:jest.fn()})),addPushTokenListener:jest.fn(()=>({remove:jest.fn()}))
}));
jest.mock("@/store/push",()=>({cancelDeviceRegistrations:jest.fn(),subscribePushTokenRotation:jest.fn(()=>()=>undefined),usePush:{getState:()=>({registerIfGranted:jest.fn(),adoptToken:jest.fn()})}}));
jest.mock("@/lib/api",()=>({...jest.requireActual("@/lib/api"),listNotifications:jest.fn(),getOrder:jest.fn(),readNotification:jest.fn(),listDispatchOffers:jest.fn()}));
const user={id:"owner",role:"rider" as const,name:"Owner",email:"owner@test",verificationStatus:"pending" as const};
const response={notification:{request:{identifier:"push_one",content:{data:{notificationId:"n",orderId:"o"}}}}};
beforeEach(()=>{
  jest.useFakeTimers();jest.clearAllMocks();mockReady=false;forgetOfferRead();useOfferOpening.getState().clear();
  useSession.setState({user,loading:false,sessionWait:null});
  mockLast.mockResolvedValue(response);
  (api.listNotifications as jest.Mock).mockResolvedValue([{id:"n",userId:"owner",title:"Decision",orderId:"o"}]);
});
afterEach(()=>jest.useRealTimers());
it("waits for a real navigator then opens a pending applicant's authorized decision once",async()=>{
  const view=await renderHook(()=>usePushNotifications());
  await act(async()=>{jest.advanceTimersByTime(100);});
  expect(mockPush).not.toHaveBeenCalled();
  mockReady=true;await view.rerender(undefined);
  await act(async()=>{jest.advanceTimersByTime(100);});
  expect(mockPush).toHaveBeenCalledTimes(1);
  expect(mockPush).toHaveBeenCalledWith("/(tabs)/map");
});
it("retains an offline tap and retries after reconnect",async()=>{
  mockReady=true;
  (api.listNotifications as jest.Mock).mockRejectedValueOnce(new Error("offline"));
  await renderHook(()=>usePushNotifications());
  await act(async()=>{jest.advanceTimersByTime(100);});
  expect(mockPush).not.toHaveBeenCalled();
  await act(async()=>{invalidate("*");});
  expect(mockPush).toHaveBeenCalledTimes(1);
});
it("routes an older notification absent from the inbox page to the authorized inbox",async()=>{
  mockReady=true;(api.listNotifications as jest.Mock).mockResolvedValue([]);
  await renderHook(()=>usePushNotifications());
  await act(async()=>{jest.advanceTimersByTime(100);});
  expect(mockPush).toHaveBeenCalledWith("/alerts");
});

it("waits for session hydration to finish after the navigator is ready",async()=>{
  mockReady=true;useSession.setState({loading:true});
  await renderHook(()=>usePushNotifications());
  await act(async()=>{jest.advanceTimersByTime(100);});
  expect(mockPush).not.toHaveBeenCalled();
  await act(async()=>{useSession.setState({loading:false});});
  await act(async()=>{jest.advanceTimersByTime(100);});
  expect(mockPush).toHaveBeenCalledTimes(1);
});


it.each(["cold start", "background"])("opens the exact authorized offer from %s once", async (mode) => {
  mockReady = true;
  const offerResponse = {notification:{request:{identifier:"offer-tap",content:{data:{notificationId:"offer-notice",orderId:"untrusted",type:"announcement"}}}}};
  (api.listNotifications as jest.Mock).mockResolvedValue([{id:"offer-notice",orderId:"actual-job",type:"dispatch_available"}]);
  mockLast.mockResolvedValue(mode === "cold start" ? offerResponse : null);
  await renderHook(() => usePushNotifications());
  if (mode === "background") {
    const onTap = (Notifications.addNotificationResponseReceivedListener as jest.Mock).mock.calls.at(-1)[0];
    await act(async () => { onTap(offerResponse); onTap(offerResponse); });
  }
  await act(async () => { jest.advanceTimersByTime(100); });
  expect(mockPush).toHaveBeenCalledTimes(1);
  expect(mockPush).toHaveBeenCalledWith("/(tabs)/map?offer=actual-job");
});


const setOS=(os:string)=>Object.defineProperty(Platform,"OS",{value:os,configurable:true});
const initialOS=Platform.OS;
afterEach(()=>{setOS(initialOS);delete process.env.EXPO_PUBLIC_APP_DISTRIBUTION;});

it.each(["cold start", "background"])("opens release download while signed out from %s", async mode => {
  setOS("android");
  const open = jest.spyOn(Linking, "openURL").mockResolvedValue(undefined);
  useSession.setState({ user: null });
  const release = { notification: { request: { identifier: "release-tap", content: {
    title: "GRIDGO Rider 1.0.123 is ready", data: { type: "announcement" },
  } } } };
  mockLast.mockResolvedValue(mode === "cold start" ? release : null);
  const view = await renderHook(() => usePushNotifications());
  if (mode === "background") {
    const onTap = jest.requireMock("expo-notifications").addNotificationResponseReceivedListener.mock.calls.at(-1)[0];
    await act(async () => { onTap(release); onTap(release); });
  }
  await act(async () => { jest.advanceTimersByTime(100); });
  expect(open).toHaveBeenCalledWith("https://gridgo.talasora.com/downloads/gridgo-rider.apk");
  expect(open).toHaveBeenCalledTimes(1);
  expect(jest.requireMock("expo-notifications").clearLastNotificationResponseAsync).toHaveBeenCalledTimes(1);
  expect(mockPush).not.toHaveBeenCalled();
  await view.unmount();
  open.mockRestore();
});

const storeTap=(releaseChannel:string,storeTarget:string,title:string)=>({notification:{request:{identifier:`release-${releaseChannel}`,content:{
  title,data:{notificationId:`release-${releaseChannel}`,type:"announcement",releaseChannel,storeTarget},
}}}});

it.each([
  ["a Play install","android","play",storeTap("play","play_store","GRIDGO Rider 1.0.123 is on the Play Store"),"market://details?id=ph.gridgo.rider"],
  ["a TestFlight install","ios",undefined,storeTap("ios","testflight","GRIDGO Rider 1.0.123 is in TestFlight"),"itms-beta://"],
])("opens the store on %s, never the APK download",async(_label,os,distribution,tap,store)=>{
  setOS(os);
  if(distribution)process.env.EXPO_PUBLIC_APP_DISTRIBUTION=distribution;
  const open=jest.spyOn(Linking,"openURL").mockResolvedValue(undefined);
  mockLast.mockResolvedValue(tap);
  const view=await renderHook(()=>usePushNotifications());
  await act(async()=>{jest.advanceTimersByTime(100);});
  expect(open).toHaveBeenCalledTimes(1);
  expect(open).toHaveBeenCalledWith(store);
  expect(mockPush).not.toHaveBeenCalled();
  await view.unmount();
  open.mockRestore();
});

it("falls back to the Play Store web page when the Play app does not take the link",async()=>{
  setOS("android");process.env.EXPO_PUBLIC_APP_DISTRIBUTION="play";
  const open=jest.spyOn(Linking,"openURL").mockRejectedValueOnce(new Error("no handler")).mockResolvedValue(undefined);
  mockLast.mockResolvedValue(storeTap("play","play_store","GRIDGO Rider 1.0.123 is on the Play Store"));
  const view=await renderHook(()=>usePushNotifications());
  await act(async()=>{jest.advanceTimersByTime(100);});
  expect(open.mock.calls).toEqual([["market://details?id=ph.gridgo.rider"],["https://play.google.com/store/apps/details?id=ph.gridgo.rider"]]);
  await view.unmount();
  open.mockRestore();
});

it("never opens the APK download from an APK notice on a Play install",async()=>{
  setOS("android");process.env.EXPO_PUBLIC_APP_DISTRIBUTION="play";mockReady=true;
  const open=jest.spyOn(Linking,"openURL").mockResolvedValue(undefined);
  (api.listNotifications as jest.Mock).mockResolvedValue([]);
  mockLast.mockResolvedValue(storeTap("apk","apk_download","GRIDGO Rider 1.0.123 is ready"));
  const view=await renderHook(()=>usePushNotifications());
  await act(async()=>{jest.advanceTimersByTime(100);});
  expect(open).not.toHaveBeenCalled();
  expect(mockPush).toHaveBeenCalledWith("/alerts");
  await view.unmount();
  open.mockRestore();
});

const THREAD="0b9a1f2c-3d4e-4f5a-8b6c-7d8e9f0a1b2c";
const supportTap=(identifier:string)=>({notification:{request:{identifier,content:{data:{notificationId:"support-notice",type:"support_message",at:"2026-10-14T01:00:00.000Z"}}}}});

it.each(["cold start", "background"])("opens the exact support thread from the owner's notification on %s", async (mode) => {
  mockReady = true;
  (api.readNotification as jest.Mock).mockResolvedValue({id:"support-notice",type:"support_message",threadId:THREAD,read:true});
  mockLast.mockResolvedValue(mode === "cold start" ? supportTap("cold") : null);
  await renderHook(() => usePushNotifications());
  if (mode === "background") {
    const onTap = (Notifications.addNotificationResponseReceivedListener as jest.Mock).mock.calls.at(-1)[0];
    await act(async () => { onTap(supportTap("bg")); });
  }
  await act(async () => { jest.advanceTimersByTime(100); });
  expect(api.readNotification).toHaveBeenCalledWith("support-notice");
  expect(mockPush).toHaveBeenCalledTimes(1);
  expect(mockPush).toHaveBeenCalledWith(`/chat/${THREAD}`);
});

it("opens one screen for one notification, even reported under two response ids", async () => {
  mockReady = true;
  (api.readNotification as jest.Mock).mockResolvedValue({id:"support-notice",type:"support_message",threadId:THREAD,read:true});
  mockLast.mockResolvedValue(supportTap("launch-id"));
  await renderHook(() => usePushNotifications());
  const onTap = (Notifications.addNotificationResponseReceivedListener as jest.Mock).mock.calls.at(-1)[0];
  await act(async () => { onTap(supportTap("tray-id")); });
  await act(async () => { jest.advanceTimersByTime(100); });
  expect(mockPush).toHaveBeenCalledTimes(1);
});

it("lands a deleted support notification on chat history and spends the launch tap", async () => {
  mockReady = true;
  (api.readNotification as jest.Mock).mockRejectedValue(new api.ApiError(404, {error:"notification_not_found"}));
  mockLast.mockResolvedValue(supportTap("gone"));
  await renderHook(() => usePushNotifications());
  await act(async () => { jest.advanceTimersByTime(100); });
  expect(mockPush).toHaveBeenCalledWith("/chat");
  expect(jest.requireMock("expo-notifications").clearLastNotificationResponseAsync).toHaveBeenCalled();
});

it("opens chat history when the notification names no thread (older API)", async () => {
  mockReady = true;
  (api.readNotification as jest.Mock).mockResolvedValue({id:"support-notice",type:"support_message",read:true});
  mockLast.mockResolvedValue(supportTap("old"));
  await renderHook(() => usePushNotifications());
  await act(async () => { jest.advanceTimersByTime(100); });
  expect(mockPush).toHaveBeenCalledWith("/chat");
});

it.each([
  ["delivery_message", "/trip/messages?orderId=job-1"],
  ["pickup_chat_message", "/trip/shop-messages?orderId=job-1"],
])("opens the %s conversation for the authorized order", async (type, route) => {
  mockReady = true;
  (api.listNotifications as jest.Mock).mockResolvedValue([{id:"chat-notice",orderId:"job-1",type}]);
  mockLast.mockResolvedValue({notification:{request:{identifier:`tap-${type}`,content:{data:{notificationId:"chat-notice",type,orderId:"job-1"}}}}});
  await renderHook(() => usePushNotifications());
  await act(async () => { jest.advanceTimersByTime(100); });
  expect(mockPush).toHaveBeenCalledWith(route);
});

it("opens the Play tester steps for the owner's play_optin push, approved or still waiting", async () => {
  mockReady = true;
  (api.listNotifications as jest.Mock).mockResolvedValue([{id:"optin-notice",orderId:null,type:"play_optin"}]);
  mockLast.mockResolvedValue({notification:{request:{identifier:"tap-optin",content:{data:{notificationId:"optin-notice",type:"play_optin"}}}}});
  await renderHook(() => usePushNotifications());
  await act(async () => { jest.advanceTimersByTime(100); });
  expect(mockPush).toHaveBeenCalledWith("/play-optin?from=push");
});


describe("a job-offer alert",()=>{
  const approved={...user,verificationStatus:"approved" as const};
  const offerTap={notification:{request:{identifier:"offer-tap",content:{data:{notificationId:"offer-notice",orderId:"ord_live",type:"dispatch_available"}}}}};
  const liveOffer=(id:string)=>({id,state:"ready_for_dispatch",riderId:null,updatedAt:"2026-12-01T03:13:07.743Z",
    dispatchOffer:{id:"dof_1",status:"offered",riderId:"owner",timeoutSeconds:30,offeredAt:"2026-12-01T03:13:07.743Z",expiresAt:"2099-01-01T00:00:00.000Z"}});
  beforeEach(()=>{
    mockReady=true;useSession.setState({user:approved});
    mockLast.mockResolvedValue(offerTap);
    (api.listDispatchOffers as jest.Mock).mockResolvedValue({offers:[liveOffer("ord_live")],serverTime:null});
  });

  it("opens the offer from one authorized offer read, with no inbox round trip first",async()=>{
    await renderHook(()=>usePushNotifications());
    await act(async()=>{jest.advanceTimersByTime(100);});
    expect(api.listDispatchOffers).toHaveBeenCalledTimes(1);
    expect(api.listNotifications).not.toHaveBeenCalled();
    expect(mockPush).toHaveBeenCalledTimes(1);
    expect(mockPush).toHaveBeenCalledWith("/(tabs)/map?offer=ord_live");
    // Still opening until the map draws the card.
    expect(useOfferOpening.getState()).toMatchObject({orderId:"ord_live",status:"opening"});
  });

  it("says it is opening as soon as the tap is captured, before a session is ready",async()=>{
    useSession.setState({loading:true});
    await renderHook(()=>usePushNotifications());
    await act(async()=>{jest.advanceTimersByTime(100);});
    expect(useOfferOpening.getState().status).toBe("opening");
    expect(api.listDispatchOffers).not.toHaveBeenCalled();
  });

  it("makes no second offer read while the first is still on its way",async()=>{
    let answer:(value:unknown)=>void=()=>undefined;
    (api.listDispatchOffers as jest.Mock).mockReturnValue(new Promise((resolve)=>{answer=resolve;}));
    await renderHook(()=>usePushNotifications());
    await act(async()=>{jest.advanceTimersByTime(100);});
    await act(async()=>{invalidate("*");invalidate("dispatch");});
    expect(api.listDispatchOffers).toHaveBeenCalledTimes(1);
    await act(async()=>{answer({offers:[liveOffer("ord_live")],serverTime:null});});
    await act(async()=>{jest.advanceTimersByTime(100);});
    expect(api.listDispatchOffers).toHaveBeenCalledTimes(1);
    expect(mockPush).toHaveBeenCalledTimes(1);
  });

  it("tells the map an offer that has gone is gone, confirmed by the inbox",async()=>{
    (api.listDispatchOffers as jest.Mock).mockResolvedValue({offers:[],serverTime:null});
    (api.listNotifications as jest.Mock).mockResolvedValue([{id:"offer-notice",orderId:"ord_live",type:"dispatch_available"}]);
    await renderHook(()=>usePushNotifications());
    await act(async()=>{jest.advanceTimersByTime(100);});
    expect(mockPush).toHaveBeenCalledWith("/(tabs)/map");
    expect(useOfferOpening.getState().status).toBe("gone");
  });

  it("treats an expired offer still in the read as gone",async()=>{
    const expired={...liveOffer("ord_live"),dispatchOffer:{...liveOffer("ord_live").dispatchOffer,expiresAt:"2000-01-01T00:00:00.000Z"}};
    (api.listDispatchOffers as jest.Mock).mockResolvedValue({offers:[expired],serverTime:null});
    (api.listNotifications as jest.Mock).mockResolvedValue([{id:"offer-notice",orderId:"ord_live",type:"dispatch_available"}]);
    await renderHook(()=>usePushNotifications());
    await act(async()=>{jest.advanceTimersByTime(100);});
    expect(mockPush).toHaveBeenCalledWith("/(tabs)/map");
    expect(useOfferOpening.getState().status).toBe("gone");
  });

  it("never trusts the alert's job id: an offer that is not in the rider's read and not in the inbox opens Alerts",async()=>{
    (api.listDispatchOffers as jest.Mock).mockResolvedValue({offers:[liveOffer("someone_elses")],serverTime:null});
    (api.listNotifications as jest.Mock).mockResolvedValue([]);
    await renderHook(()=>usePushNotifications());
    await act(async()=>{jest.advanceTimersByTime(100);});
    expect(mockPush).toHaveBeenCalledWith("/alerts");
    expect(useOfferOpening.getState().status).toBeNull();
  });

  it("says the offer has not opened when GRIDGO cannot be reached, and retries",async()=>{
    (api.listDispatchOffers as jest.Mock).mockRejectedValueOnce(new Error("offline"));
    await renderHook(()=>usePushNotifications());
    await act(async()=>{jest.advanceTimersByTime(100);});
    expect(useOfferOpening.getState().status).toBe("failed");
    expect(mockPush).not.toHaveBeenCalled();
    await act(async()=>{invalidate("*");});
    await act(async()=>{jest.advanceTimersByTime(100);});
    expect(mockPush).toHaveBeenCalledWith("/(tabs)/map?offer=ord_live");
  });

  it("leaves an unapproved rider's offer alert on the inbox path, with no dispatch read",async()=>{
    useSession.setState({user});
    (api.listNotifications as jest.Mock).mockResolvedValue([{id:"offer-notice",orderId:"ord_live",type:"dispatch_available"}]);
    await renderHook(()=>usePushNotifications());
    await act(async()=>{jest.advanceTimersByTime(100);});
    expect(api.listDispatchOffers).not.toHaveBeenCalled();
    expect(useOfferOpening.getState().status).toBeNull();
  });
});

describe("offerAlertAtLaunch",()=>{
  const sync=()=>jest.requireMock("expo-notifications").getLastNotificationResponse as jest.Mock;
  it("names the job when an offer alert launched the app",()=>{
    sync().mockReturnValueOnce({notification:{request:{identifier:"x",content:{data:{type:"dispatch_available",orderId:"ord_live"}}}}});
    expect(offerAlertAtLaunch()).toBe("ord_live");
  });
  it("is null for any other launch, and never throws",()=>{
    expect(offerAlertAtLaunch()).toBeNull();
    sync().mockReturnValueOnce({notification:{request:{identifier:"x",content:{data:{type:"announcement"}}}}});
    expect(offerAlertAtLaunch()).toBeNull();
    sync().mockImplementationOnce(()=>{throw new Error("no native module");});
    expect(offerAlertAtLaunch()).toBeNull();
  });
});
