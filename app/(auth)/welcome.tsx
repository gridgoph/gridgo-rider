import { Redirect, useRouter } from "expo-router";
import { Bike, FileText, FileUser, IdCard, RectangleHorizontal, type LucideIcon } from "lucide-react-native";
import { Pressable, ScrollView, Text, View } from "react-native";

import { GridgoLogo } from "@/components/GridgoLogo";
import { PrimaryButton } from "@/components/PrimaryButton";
import { Screen } from "@/components/Screen";
import { SessionWait } from "@/components/SessionWait";
import { useThemeColors } from "@/hooks/useTheme";
import { useRiderAuthHold } from "@/hooks/useRiderAuthHold";
import { useSession } from "@/store/session";

/** What to have in hand before starting — the five things the steps ask for. */
const HAVE_READY: readonly { icon: LucideIcon; label: string }[] = [
  { icon: IdCard, label: "Driver's license (front and back)" },
  { icon: RectangleHorizontal, label: "Plate number" },
  { icon: Bike, label: "Motorcycle photo + short description" },
  { icon: FileText, label: "OR/CR" },
  { icon: FileUser, label: "Resume (PDF or photo)" },
];

/**
 * First screen a rider sees (issue report 3D146B7C): the invitation and the
 * five things to have ready, on the inverse panel in both themes.
 *
 * The report's welcome offer — "Keep 100% for your first 7 days" — is not on
 * this screen yet. Whether that period is on is a Super Admin setting the API
 * only tells a signed-in rider (`GET /me/rider-commission-free`), and it is
 * off in production until turned on; a signed-out screen cannot know, so it
 * does not promise. Under review and Approved say it when the API does.
 */
export default function WelcomeScreen() {
  const router = useRouter();
  const colors = useThemeColors();
  const user = useSession((state) => state.user);
  const hold = useRiderAuthHold();

  if (user) return <Redirect href="/(tabs)/map" />;
  if (hold) return <SessionWait tone={hold} role="rider" />;

  return (
    <Screen background="inverseSurface">
      <View className="flex-1">
        <ScrollView className="flex-1" contentContainerClassName="gg-page gap-6 pb-4 pt-8">
          <GridgoLogo role="rider" inverse />
          <Text className="text-display text-inverse-ink" accessibilityRole="header">
            Ride with GRIDGO.
          </Text>
          <View className="gap-4 rounded-card bg-inverse-raised p-5">
            <Text className="text-overline font-bold text-inverse-label">HAVE THESE READY · 5 MIN</Text>
            {HAVE_READY.map(({ icon: Icon, label }) => (
              <View key={label} className="flex-row items-center gap-3">
                <Icon size={20} color={colors.inverseLabel} strokeWidth={2} />
                <Text className="min-w-0 flex-1 text-body-lg text-inverse-ink">{label}</Text>
              </View>
            ))}
          </View>
        </ScrollView>

        <View className="gg-page gap-2 pb-4 pt-2">
          <PrimaryButton label="Start sign-up" onPress={() => router.push("/apply/about")} size="large" />
          <Pressable
            onPress={() => router.push("/(auth)/login")}
            accessibilityRole="button"
            className="min-h-11 items-center justify-center"
          >
            <Text className="text-button text-inverse-ink underline">I already have an account</Text>
          </Pressable>
        </View>
      </View>
    </Screen>
  );
}
