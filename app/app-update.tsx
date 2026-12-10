import { CircleCheck } from "lucide-react-native";
import { useEffect, useRef, useState } from "react";
import { Linking, Text, View } from "react-native";

import { InlineNotice } from "@/components/InlineNotice";
import { PrimaryButton } from "@/components/PrimaryButton";
import { SecondaryButton } from "@/components/SecondaryButton";
import { SheetSurface } from "@/components/SheetSurface";
import { SpecRow } from "@/components/SpecRow";
import { useSheetExit } from "@/hooks/useSheetExit";
import { useThemeColors } from "@/hooks/useTheme";
import { APP_UPDATE_COPY as COPY, APP_UPDATE_SOURCE } from "@/lib/appUpdate";
import { rootStackOwner } from "@/lib/riderApproval";
import { settleUpdateSheet, useAppUpdate, type UpdateOutcome } from "@/store/appUpdate";
import { offerArriving, useLiveOffer } from "@/store/liveOffer";
import { useSession } from "@/store/session";

/**
 * A newer GRIDGO is published, or one just landed.
 *
 * A sheet rather than a screen because it never blocks: dragging it down, the
 * back gesture and "Later" all mean the same thing, and the job underneath is
 * exactly where the rider left it. "Update now" hands the APK link to the
 * phone; Android's installer takes over from there, which is why "Update
 * completed" is said on the next launch rather than here.
 *
 * `hooks/useAppUpdateCheck.ts` decides when this opens. A job offer that
 * arrives while it is up closes it unanswered, so it comes back once the offer
 * has gone (gridgo-rider#248).
 */
export default function AppUpdateSheet() {
  // Pinned to the finding it opened with: the content holds still while the
  // sheet animates away, and closing it can never settle the one after it.
  const [sheet] = useState(() => useAppUpdate.getState().open);
  // The stack this sheet was pushed onto. The root layout re-keys the stack
  // when its owner changes, which unmounts this route with nobody answering.
  const [owner] = useState(() => rootStackOwner(useSession.getState().user));
  const colors = useThemeColors();
  const [opening, setOpening] = useState(false);
  const [openFailed, setOpenFailed] = useState(false);
  const offerArrived = useLiveOffer(offerArriving);
  // This route, once: never a blind back (see the hook).
  const { dismiss } = useSheetExit();
  const yielded = useRef(false);

  useEffect(() => {
    // Reached with nothing to say (a stale deep link): leave at once.
    if (!sheet) dismiss();
  }, [sheet, dismiss]);

  useEffect(() => {
    if (!sheet) return;
    // Every way out that is not a button still has to be recorded — except
    // the stack being replaced under it, or a job offer it stepped aside
    // for, neither of which is anybody's "Later".
    return () => {
      const replaced = rootStackOwner(useSession.getState().user) !== owner;
      settleUpdateSheet(replaced || yielded.current ? "interrupted" : "later", { sheet });
    };
  }, [sheet, owner]);

  // An offer's clock is running: step aside for it, unanswered. The finding
  // stays open until the sheet has actually gone, then is settled on unmount.
  useEffect(() => {
    if (!sheet || !offerArrived) return;
    yielded.current = true;
    dismiss();
  }, [sheet, offerArrived, dismiss]);

  if (!sheet) return null;

  const shown = sheet;
  function leave(outcome: UpdateOutcome) {
    // An answer that lands after the sheet stepped aside answers nothing —
    // except Done on "Update completed": it only says the rider has read it,
    // so the notice is never shown again for a tap that already closed it.
    if (yielded.current && outcome !== "done") return;
    settleUpdateSheet(outcome, { sheet: shown });
    dismiss();
  }

  async function update() {
    setOpening(true);
    setOpenFailed(false);
    try {
      await Linking.openURL(APP_UPDATE_SOURCE.downloadUrl);
      leave("update");
    } catch {
      setOpenFailed(true);
    } finally {
      setOpening(false);
    }
  }

  if (sheet.kind === "completed") {
    return (
      <SheetSurface
        title={COPY.completedTitle}
        body={COPY.completedBody(sheet.installed.versionName)}
        cancelLabel={COPY.done}
        footer={<SecondaryButton label={COPY.done} size="large" onPress={() => leave("done")} />}
      >
        <View className="flex-row items-center gap-2">
          <CircleCheck size={18} color={colors.success} strokeWidth={2} />
          <Text className="text-body text-text-secondary">
            Installed and running on this phone
          </Text>
        </View>
      </SheetSurface>
    );
  }

  return (
    <SheetSurface
      title={COPY.availableTitle}
      body={COPY.availableBody}
      cancelLabel={COPY.later}
      footer={
        <>
          <PrimaryButton
            label={opening ? "Opening…" : COPY.update}
            size="large"
            disabled={opening}
            onPress={() => void update()}
          />
          <SecondaryButton
            label={COPY.later}
            size="large"
            disabled={opening}
            onPress={() => leave("later")}
          />
        </>
      }
    >
      <View className="gap-4">
        <View className="rounded-card border border-outline px-4">
          <SpecRow label={COPY.installedLabel} value={sheet.installed.versionName} />
          <SpecRow label={COPY.latestLabel} value={sheet.latest.versionName} last />
        </View>
        {openFailed ? (
          <InlineNotice
            tone="error"
            icon="circle-x"
            title={COPY.openFailedTitle}
            body={COPY.openFailedBody}
          />
        ) : null}
      </View>
    </SheetSurface>
  );
}
