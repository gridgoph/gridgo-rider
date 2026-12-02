import { useEffect, useState } from "react";
import { View, type LayoutChangeEvent } from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";

import { useReducedMotion } from "@/hooks/useReducedMotion";
import { UPLOAD_SLOW_CHECK_MS, type UploadStage } from "@/lib/upload/policy";

/** One pass of the checking band: the same pace as the skeleton sweep. */
const CHECK_SWEEP_MS = 1100;

/**
 * The one upload bar. Monochrome on purpose — yellow is reserved for the
 * action the client can take, and a bar is not one.
 *
 * Sending fills with the bytes sent. Once every byte is out, the same bar
 * changes to a travelling band: GRIDGO is checking the file, which has no
 * percentage, and a bar parked full for several seconds reads as stuck.
 * Reduce motion keeps a still, half-strength bar; the line beside it says
 * "Checking" either way, so nothing is said by motion alone.
 */
export function UploadBar({
  stage,
  progress,
  height = "h-1",
}: {
  stage: UploadStage;
  progress: number | null | undefined;
  /** Height utility: `h-1` in a row, `h-1.5` on a card. */
  height?: string;
}) {
  const checking = stage === "checking";
  const percent =
    progress == null ? null : Math.round(Math.min(0.99, Math.max(0, progress)) * 100);
  return (
    <View
      className={`${height} w-full overflow-hidden rounded-pill bg-surface-variant`}
      accessibilityRole="progressbar"
      accessibilityLabel={checking ? "Checking file" : stage === "preparing" ? "Preparing file" : "Sending file"}
      accessibilityValue={
        checking || stage === "preparing" || percent == null
          ? { text: checking ? "Checking" : "Sending" }
          : { now: percent, min: 0, max: 100 }
      }
    >
      {checking || stage === "preparing" ? (
        <CheckingBand />
      ) : (
        // Width is a runtime value, so it cannot be a class.
        <View className="h-full rounded-pill bg-accent" style={{ width: `${percent ?? 5}%` }} />
      )}
    </View>
  );
}

function CheckingBand() {
  const reducedMotion = useReducedMotion();
  const [width, setWidth] = useState(0);
  const travel = useSharedValue(0);

  useEffect(() => {
    if (reducedMotion) {
      cancelAnimation(travel);
      return;
    }
    travel.value = withRepeat(withTiming(1, { duration: CHECK_SWEEP_MS, easing: Easing.inOut(Easing.ease) }), -1);
    return () => cancelAnimation(travel);
  }, [travel, reducedMotion]);

  const band = useAnimatedStyle(() => ({
    transform: [{ translateX: -width * 0.35 + travel.value * width * 1.35 }],
  }));

  if (reducedMotion) return <View className="h-full w-full rounded-pill bg-accent opacity-40" />;
  return (
    <View
      className="absolute inset-0"
      pointerEvents="none"
      onLayout={(event: LayoutChangeEvent) => setWidth(event.nativeEvent.layout.width)}
    >
      <Animated.View
        className="h-full rounded-pill bg-accent"
        style={[{ position: "absolute", top: 0, bottom: 0, width: width * 0.35 }, band]}
      />
    </View>
  );
}

/**
 * True once an upload has been checking for {@link UPLOAD_SLOW_CHECK_MS}: the
 * line then says "Still checking…" rather than leaving the same words up.
 * Never a failure — the answer is still on its way.
 */
export function useSlowCheck(checking: boolean): boolean {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!checking) return;
    const timer = setTimeout(() => setSlow(true), UPLOAD_SLOW_CHECK_MS);
    return () => {
      clearTimeout(timer);
      setSlow(false);
    };
  }, [checking]);
  return checking && slow;
}
