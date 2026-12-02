import { File as LocalFile } from "expo-file-system";
import { Platform } from "react-native";

import type { UploadAsset } from "@/lib/api";

export function localFileSize(uri: string): number | null {
  if (Platform.OS === "web") return null;
  try {
    const { exists, size } = new LocalFile(uri).info();
    return exists ? size ?? null : null;
  } catch {
    return null;
  }
}

/** Read picker metadata or stat the local URI without loading the file. */
export function uploadAssetSize(asset: UploadAsset): number | null {
  const size = asset.file?.size ?? asset.size;
  return typeof size === "number" && Number.isSafeInteger(size) && size >= 0
    ? size
    : localFileSize(asset.uri);
}
