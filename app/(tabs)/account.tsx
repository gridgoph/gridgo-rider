import { useDesignPreview } from "@/hooks/useDesignPreview";
import { useUser } from "@clerk/expo";
import {
  Bell,
  ChevronRight,
  FileText,
  History,
  LockKeyhole,
  Settings2,
} from "lucide-react-native";
import { useCallback } from "react";
import { ScrollView, Text, View } from "react-native";
import { Pressable } from "@/components/Pressable";
import { useRouter, useFocusEffect } from "expo-router";

import { DestinationRow } from "@/components/DestinationRow";
import { RiderPortrait } from "@/components/RiderPortrait";
import { Screen } from "@/components/Screen";
import { ScreenHeader } from "@/components/ScreenHeader";
import { SecondaryButton } from "@/components/SecondaryButton";
import { StatusChip } from "@/components/StatusChip";
import { useConfirmedSignOut } from "@/hooks/useConfirmedSignOut";
import { useThemeColors } from "@/hooks/useTheme";
import { clerkDisplayName } from "@/lib/clerkAuth";
import { useApproval } from "@/hooks/useApproval";
import { useNotifications } from "@/store/notifications";
import { useSession } from "@/store/session";

/**
 * Who this phone is signed in as, and the way to everything that is not a
 * daily destination.
 *
 * The identity card is also the way into correcting it. This is where a rider
 * reads their own name, so it is where a wrong one is noticed. The chevron is
 * the same one every destination below uses, so the card reads as a way through
 * rather than a panel that happens to respond to a tap.
 */
export default function AccountScreen() {
  const preview = useDesignPreview();
  const router = useRouter();
  const colors = useThemeColors();
  const user = useSession((s) => s.user);
  const refreshUser = useSession((s) => s.refreshUser);
  const { user: clerkUser } = useUser();
  const unread = useNotifications((s) => s.unread);
  const signOut = useConfirmedSignOut();
  const approval = useApproval();
  const personName = clerkDisplayName(clerkUser) || user?.name || "Signed out";

  useFocusEffect(
    useCallback(() => {
      void refreshUser();
    }, [refreshUser]),
  );

  return (
    <Screen edges={preview ? ["top", "left", "right"] : ["top"]}>
      <ScrollView className="flex-1" contentContainerClassName={preview ? "gg-page gap-4 pb-8 pt-3" : "gg-page gap-6 pb-10 pt-3"}>
        <ScreenHeader title="Account" />

        <Pressable
          onPress={() => router.push("/rider-details")}
          accessibilityRole="button"
          accessibilityLabel={preview ? `Edit details for ${personName}` : "Your details"}
          accessibilityHint="Change your photo, name, number, vehicle, plate and licence"
          className={preview ? "rounded-card bg-action-yellow p-4" : "gg-card gap-3"}
          style={({ pressed }) => (pressed ? { opacity: 0.7 } : undefined)}
        >
          <View className="flex-row items-center gap-3">
            <RiderPortrait imageUrl={clerkUser?.imageUrl} name={personName} size={56} />
            <View className="min-w-0 flex-1 gap-0.5">
              <Text className={preview ? "text-h3 text-action-yellow-on" : "text-h3 text-text-primary"} numberOfLines={1}>
                {personName}
              </Text>
              {preview ? (
                <Text className="text-body text-action-yellow-on">
                  {[user?.riderProfile?.vehicleType, approval.chip].filter(Boolean).join(" · ")}
                </Text>
              ) : <>
              <Text className="text-body text-text-secondary" numberOfLines={1}>
                {user?.email ?? "—"}
              </Text>
              <Text className="text-caption text-text-muted">GRIDGO rider</Text>
              </>}
            </View>
            <View accessibilityElementsHidden>
              <ChevronRight size={20} color={preview ? colors.actionYellowOn : colors.textMuted} />
            </View>
          </View>
        </Pressable>

        {/*
          Accreditation is the one thing about a rider account that changes
          without them doing anything, and the one thing that decides whether
          the rest of the app works. It belongs on the identity screen — with
          Operations' own words when they left any.
        */}
        <View className="gg-card gap-2">
          <View className="flex-row items-center justify-between gap-3">
            <Text className="text-overline text-text-muted">ACCREDITATION</Text>
            <StatusChip
              tone={
                approval.tone === "success"
                  ? "success"
                  : approval.tone === "error"
                    ? "error"
                    : approval.tone === "warning"
                      ? "warning"
                      : "info"
              }
              label={approval.chip}
              icon={approval.icon}
            />
          </View>
          <Text className="text-body text-text-secondary">{approval.body}</Text>
          {user?.riderProfile ? (
            <Text className="text-caption text-text-muted">
              {user.riderProfile.vehicleType} · {user.riderProfile.vehiclePlate} · licence{" "}
              {user.riderProfile.licenseNumber}
            </Text>
          ) : null}
        </View>

        <View className="gg-card-flush">
          {preview ? (
            <DestinationRow icon={FileText} sticker="id" label="Your details" onPress={() => router.push("/rider-details")} />
          ) : null}
          <DestinationRow
            sticker="h-bell"
            icon={Bell}
            label="Alerts"
            compact={preview}
            detail="Everything dispatch has sent you"
            value={unread > 0 ? `${unread} unread` : null}
            onPress={() => router.push("/alerts")}
          />
          <DestinationRow
            icon={History} sticker="h-alljobs"
            label="Past jobs"
            compact={preview}
            detail="Jobs you already carried, and their trail"
            onPress={() => router.push("/past-jobs")}
          />
          <DestinationRow
            icon={Settings2} sticker="priorities"
            label="Settings"
            compact={preview}
            detail="Theme, and the introduction slides"
            onPress={() => router.push("/settings")}
            last
          />
        </View>

        {/*
          The documents GRIDGO works by and what a rider can ask about their
          own data — read from the API, so a newly published version is here
          without an app update. Deleting the account is one of the asks on
          Your data, still behind a check that it is really the account holder.
        */}
        <View className="gap-2">
          <Text className="text-overline text-text-muted">PRIVACY</Text>
          <View className="gg-card-flush">
            <DestinationRow
              icon={FileText} sticker="shield"
              label="Legal & Privacy"
              compact={preview}
              detail="Rider Agreement, Terms of Service, Privacy Notice and GRIDGO's policies"
              onPress={() => router.push("/legal")}
            />
            <DestinationRow
              icon={LockKeyhole} sticker="h-details"
              label="Your data"
              compact={preview}
              detail="See, correct or delete the personal data GRIDGO holds about you"
              onPress={() => router.push("/privacy")}
              last
            />
          </View>
        </View>

        <SecondaryButton label="Sign out" onPress={() => void signOut()} />
      </ScrollView>
    </Screen>
  );
}
