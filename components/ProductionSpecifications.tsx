import { memo } from "react";
import { Text, useWindowDimensions, View } from "react-native";
import { SpecRow } from "@/components/SpecRow";
import { useDesignPreview } from "@/hooks/useDesignPreview";
import type { Order } from "@/lib/api";
import { orderProductionItems, productionSpecRows, showsConfirmedCount } from "@/lib/productionSpecs";

/** The saved specification for every item, shared by job detail and counter QC. */
export const ProductionSpecifications = memo(function ProductionSpecifications({ order }: { order: Order }) {
  const preview = useDesignPreview();
  const { width, fontScale } = useWindowDimensions();
  const narrow = width / fontScale < 300;
  return <View className="gap-3">{orderProductionItems(order).map((item) => (
    <View key={item.id} className="gap-2">
      <Text className="text-body font-medium text-text-primary">{item.itemName}</Text>
      <View className="gg-card-flush px-4">
        {productionSpecRows(item, { preview, pickupCountItems: order.pickupCountItems }).map((row, index) => (
          <SpecRow key={`${row.label}:${index}`} label={row.label} value={row.value} stacked={narrow && showsConfirmedCount(item, preview)} />
        ))}
      </View>
    </View>
  ))}</View>;
});
