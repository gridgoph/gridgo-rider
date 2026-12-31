import { Text, useWindowDimensions, View } from "react-native";

import { StatusChip } from "@/components/StatusChip";
import type { orderStateChip } from "@/lib/riderOrder";

type Props = {
  title: string;
  chip: ReturnType<typeof orderStateChip> | null;
};

/** The job's name beside its status. At large text the status moves below, so the name keeps the full width. */
export function JobTitle({ title, chip }: Props) {
  const { width, fontScale } = useWindowDimensions();
  const stacked = width / fontScale < 300;

  return (
    <View className={stacked ? "items-start gap-2" : "flex-row items-start justify-between gap-3"}>
      <Text className={stacked ? "text-h3 text-text-primary" : "min-w-0 flex-1 text-h3 text-text-primary"}>{title}</Text>
      {chip ? <StatusChip tone={chip.tone} label={chip.label} icon={chip.icon} /> : null}
    </View>
  );
}
