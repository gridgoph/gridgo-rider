import { readFileSync } from "fs";
import { join } from "path";

/**
 * The "You're online" service (gridgo-rider#260) asks Android for nothing but
 * a foreground service: no location, no new permission, and the special-use
 * subtype Play reads for its foreground-service declaration.
 */
const root = join(__dirname, "..");
const manifest = readFileSync(join(root, "modules/online-keepalive/android/src/main/AndroidManifest.xml"), "utf8");
const permissions = [...manifest.matchAll(/<uses-permission android:name="([^"]+)"/g)].map((m) => m[1]);

it("declares one non-exported special-use foreground service with its Play subtype", () => {
  expect(manifest).toMatch(/android:name="\.OnlineKeepAliveService"/);
  expect(manifest).toMatch(/android:exported="false"/);
  expect(manifest).toMatch(/android:foregroundServiceType="specialUse"/);
  expect(manifest).toMatch(/android\.app\.PROPERTY_SPECIAL_USE_FGS_SUBTYPE/);
});

it("asks only for the foreground-service permissions, which the app already holds", () => {
  expect(permissions.sort()).toEqual([
    "android.permission.FOREGROUND_SERVICE",
    "android.permission.FOREGROUND_SERVICE_SPECIAL_USE",
  ]);
  const bubble = readFileSync(join(root, "modules/trip-bubble/android/src/main/AndroidManifest.xml"), "utf8");
  for (const permission of permissions) expect(bubble).toContain(permission);
  expect(manifest).not.toMatch(/LOCATION/);
});

it("is Android only, so iOS builds carry nothing new", () => {
  const config = JSON.parse(readFileSync(join(root, "modules/online-keepalive/expo-module.config.json"), "utf8")) as {
    platforms: string[];
  };
  expect(config.platforms).toEqual(["android"]);
});
