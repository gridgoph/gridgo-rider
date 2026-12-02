import { fireEvent, render, screen } from "@testing-library/react-native";

import { StarterBanner } from "@/components/StarterBanner";
import type { StarterBanner as Banner } from "@/lib/riderStarter";

const mockPush = jest.fn();
jest.mock("expo-router", () => ({ useRouter: () => ({ push: mockPush }) }));

const standing = { offersOpen: true, jobsUsed: 2, jobsLimit: 5, jobsLeft: 3 };

beforeEach(() => mockPush.mockClear());

it("says the count in words and on the meter, and opens the documents", async () => {
  const banner: Banner = {
    title: "Starter rider: 3 of 5 orders left.",
    body: "Upload your OR/CR, motorcycle photo and resume to unlock more orders.",
    tone: "info",
    action: { label: "Upload documents", route: "/apply/documents" },
    quote: null,
    standing,
  };
  await render(<StarterBanner banner={banner} />);
  expect(screen.getByText("Starter rider: 3 of 5 orders left.")).toBeTruthy();
  expect(screen.getByText("2 of 5 used")).toBeTruthy();
  expect(screen.getByLabelText("3 of 5 starter orders left")).toBeTruthy();
  await fireEvent.press(screen.getByText("Upload documents"));
  expect(mockPush).toHaveBeenCalledWith("/apply/documents");
});

it("quotes Operations on a re-upload and shows no button while Ops checks", async () => {
  await render(
    <StarterBanner
      banner={{ title: "Re-upload requested", body: "GRIDGO needs a new photo: Plate photo.", tone: "warning", action: null, quote: "The plate is cut off.", standing }}
    />,
  );
  expect(screen.getByText("FROM GRIDGO OPS")).toBeTruthy();
  expect(screen.getByText('"The plate is cut off."')).toBeTruthy();
  expect(screen.queryByRole("button")).toBeNull();
});
