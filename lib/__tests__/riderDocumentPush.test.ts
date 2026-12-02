import { parsePushData, pushTargetRoute } from "@/lib/push";

it("opens the documents screen from a document reminder, which names no job", () => {
  for (const type of ["rider_starter_documents_reminder", "rider_documents_reminder"]) {
    expect(pushTargetRoute(parsePushData({ type, notificationId: "n1" }))).toBe("/apply/documents");
  }
  expect(pushTargetRoute(parsePushData({ type: "announcement", notificationId: "n2" }))).toBe("/alerts");
});
