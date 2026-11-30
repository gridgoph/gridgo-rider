import { useRouter } from "expo-router";
import { Check } from "lucide-react-native";
import { useEffect } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";

import { PerkCard } from "@/components/apply/PerkCard";
import { Screen } from "@/components/Screen";
import { useThemeColors } from "@/hooks/useTheme";
import { firstName, perkExampleLine, showsWelcomePerk } from "@/lib/riderOnboarding";
import { useRiderApply } from "@/store/riderApply";
import { setRiderOnline } from "@/store/riderOnline";
import { useSession } from "@/store/session";

/**
 * Approved (issue report 3D146B7C): the one screen in the app that is yellow
 * edge to edge, because it is the moment the rider has been waiting for. It
 * shows once — to a rider this phone watched wait on Operations — and "Go
 * online" turns the map's online switch on and takes them there.
 *
 * The commission-free card appears only while the API says the period is on
 * (`showsWelcomePerk`); its example starts from today, because the week runs
 * from the first delivery, not from this screen.
 */
export default function ApprovedScreen() {
  const router = useRouter();
  const colors = useThemeColors();
  const user = useSession((s) => s.user);
  const perk = useRiderApply((s) => s.perk);

  useEffect(() => {
    void useRiderApply.getState().loadPerk();
  }, []);

  function goOnline() {
    if (!user) return;
    setRiderOnline(user.id, true);
    useRiderApply.getState().finishApproval(user.id);
    router.replace("/(tabs)/map");
  }

  const name = firstName(user?.name);

  return (
    <Screen background="actionYellow">
      <View className="flex-1">
        <ScrollView className="flex-1" contentContainerClassName="gg-page gap-6 pb-4 pt-10">
          <View className="h-16 w-16 items-center justify-center rounded-pill bg-action-yellow-on">
            <Check size={30} color={colors.actionYellow} strokeWidth={3} />
          </View>
          <View className="gap-3">
            <Text className="text-display text-action-yellow-on" accessibilityRole="header">
              {name ? `You're approved, ${name}!` : "You're approved!"}
            </Text>
            <Text className="text-body-lg text-action-yellow-on">
              Welcome to GRIDGO. Go online to start getting delivery jobs.
            </Text>
          </View>
          {perk && showsWelcomePerk(perk) ? (
            <PerkCard
              title="7 days commission-free"
              body="Keep 100% of the delivery fee. Starts on the day of your first delivery and runs 7 days."
            >
              <View className="gap-1 rounded-field bg-inverse-raised p-4">
                <Text className="text-caption text-inverse-ink-muted">
                  {perk.state === "active" ? "Your week" : "Example"}
                </Text>
                <Text className="text-body-lg font-bold text-inverse-ink">{perkExampleLine(perk)}</Text>
              </View>
            </PerkCard>
          ) : null}
        </ScrollView>
        <View className="gg-page pb-4 pt-2">
          <Pressable
            onPress={goOnline}
            accessibilityRole="button"
            className="min-h-14 items-center justify-center rounded-field bg-action-yellow-on px-4"
          >
            {({ pressed }) => (
              <>
                <Text className="text-body-lg font-bold text-action-yellow">Go online</Text>
                {pressed ? <View className="gg-pressed absolute inset-0 rounded-field" /> : null}
              </>
            )}
          </Pressable>
        </View>
      </View>
    </Screen>
  );
}
