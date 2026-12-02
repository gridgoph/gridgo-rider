/**
 * Make a big photo smaller on the phone before it is sent.
 *
 * Which files and how far is `photoPlan` (`lib/upload/policy.ts`); this only
 * does the work. Anything that goes wrong here sends the file as picked: a
 * photo that could not be shrunk is still a photo GRIDGO can take.
 *
 * `expo-image-manipulator` is probed, never imported at the top: a USB
 * development build made before it was added has no native module, and a
 * static import would throw on the launch path. The browser sends as picked.
 */

import { Platform } from "react-native";

import type { UploadAsset } from "@/lib/api";
import { jpegName, photoPlan, resizeTarget } from "@/lib/upload/policy";
import { localFileSize } from "@/lib/upload/size";

export type PreparedAsset = UploadAsset;

type ImageManipulatorModule = typeof import("expo-image-manipulator");

let manipulatorModule: ImageManipulatorModule | null | undefined;

function inJest(): boolean {
  return typeof process !== "undefined" && Boolean(process.env.JEST_WORKER_ID);
}

function imageManipulator(): ImageManipulatorModule | null {
  if (manipulatorModule !== undefined) return manipulatorModule;
  manipulatorModule = null;
  if (Platform.OS === "web") return null;
  try {
    if (!inJest()) {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { requireOptionalNativeModule } = require("expo-modules-core") as {
        requireOptionalNativeModule: (name: string) => unknown;
      };
      if (!requireOptionalNativeModule("ExpoImageManipulator")) return null;
    }
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    manipulatorModule = require("expo-image-manipulator") as ImageManipulatorModule;
  } catch {
    manipulatorModule = null;
  }
  return manipulatorModule;
}

/** A retry holds on to the picked asset and the JPEG prepared for it. */
let prepared = new WeakMap<PreparedAsset, PreparedAsset>();

export async function preparePhoto(asset: PreparedAsset, purpose: string): Promise<PreparedAsset> {
  const plan = photoPlan(purpose, asset);
  if (!plan) return asset;
  const cached = prepared.get(asset);
  if (cached) return cached;
  const manipulator = imageManipulator();
  if (!manipulator) return asset;
  try {
    const { ImageManipulator, SaveFormat } = manipulator;
    const original = await ImageManipulator.manipulate(asset.uri).renderAsync();
    const target = resizeTarget(original.width, original.height, plan.longEdge);
    const image = target ? await ImageManipulator.manipulate(asset.uri).resize(target).renderAsync() : original;
    const saved = await image.saveAsync({ compress: plan.quality, format: SaveFormat.JPEG });
    const result: PreparedAsset = {
      uri: saved.uri,
      name: jpegName(asset.name),
      mimeType: "image/jpeg",
      // The smaller copy's own size sets the total time budget.
      size: localFileSize(saved.uri),
    };
    prepared.set(asset, result);
    return result;
  } catch {
    return asset;
  }
}

/** Test hook: forget the smaller copies made so far and probe the module again. */
export function forgetPreparedPhotos(): void {
  prepared = new WeakMap();
  manipulatorModule = undefined;
}
