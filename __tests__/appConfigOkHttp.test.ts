import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { ConfigContext, ExpoConfig } from "expo/config";

import appConfig from "../app.config";

/**
 * The Android cure for "Cannot reach GRIDGO right now" until a restart: a dead
 * pooled HTTP/2 connection that nothing in the process noticed. The fix is an
 * OkHttp factory with a ping, written into MainApplication at prebuild, since
 * `android/` is generated. This proves the plugin is registered and that its
 * mod writes the factory into the exact MainApplication.kt prebuild starts from.
 */

// eslint-disable-next-line @typescript-eslint/no-require-imports
const plugin = require("../plugins/withOkHttpKeepAlive") as ((config: ExpoConfig) => ExpoConfig) & {
  addOkHttpClientFactory: (source: string) => string;
};

const root = join(__dirname, "..");
const appJson = JSON.parse(readFileSync(join(root, "app.json"), "utf8")) as {
  expo: Partial<ExpoConfig>;
};

/** The MainApplication.kt `npx expo prebuild` copies from expo's template. */
const templateMainApplication = () =>
  execFileSync(
    "tar",
    [
      "-xzOf",
      join(root, "node_modules/expo/template.tgz"),
      "package/android/app/src/main/java/com/helloworld/MainApplication.kt",
    ],
    { encoding: "utf8" },
  );

type ModConfig = ExpoConfig & {
  modResults: { language: string; contents: string };
  modRequest: Record<string, unknown>;
};
type Mod = (config: ModConfig) => Promise<ModConfig>;

async function runMainApplicationMod(contents: string, language = "kt") {
  const config = plugin({ name: "gridgo", slug: "gridgo" }) as ExpoConfig & {
    mods: { android: { mainApplication: Mod } };
  };
  const result = await config.mods.android.mainApplication({
    ...config,
    modResults: { language, contents },
    modRequest: { platform: "android", modName: "mainApplication", projectRoot: root },
  });
  return result.modResults.contents;
}

describe("Android OkHttp ping (withOkHttpKeepAlive)", () => {
  it("is registered with the app config", () => {
    const resolved = appConfig({
      projectRoot: root,
      staticConfigPath: null,
      packageJsonPath: null,
      config: appJson.expo,
    } as ConfigContext);
    expect(resolved.plugins).toContain("./plugins/withOkHttpKeepAlive");
  });

  it("installs the factory in onCreate, right after super.onCreate()", async () => {
    const out = await runMainApplicationMod(templateMainApplication());

    expect(out).toContain("import com.facebook.react.modules.network.OkHttpClientProvider");
    expect(out).toContain("import java.util.concurrent.TimeUnit");
    expect(out).toContain("OkHttpClientProvider.setOkHttpClientFactory {");
    // React Native's own builder: its cookie jar and cache stay.
    expect(out).toContain("OkHttpClientProvider.createClientBuilder(applicationContext)");
    expect(out).toContain(".pingInterval(30, TimeUnit.SECONDS)");
    expect(out).toContain(".connectTimeout(15, TimeUnit.SECONDS)");
    // The live notification stream is a long read.
    expect(out).not.toMatch(/readTimeout/);

    // Before React Native loads, so no client is built without it.
    const onCreate = out.slice(out.indexOf("override fun onCreate()"));
    const factoryAt = onCreate.indexOf("setOkHttpClientFactory");
    expect(onCreate.indexOf("super.onCreate()")).toBeLessThan(factoryAt);
    expect(factoryAt).toBeLessThan(onCreate.indexOf("loadReactNative(this)"));
  });

  it("changes nothing on a second prebuild", async () => {
    const once = await runMainApplicationMod(templateMainApplication());
    expect(plugin.addOkHttpClientFactory(once)).toBe(once);
  });

  it("fails the build rather than ship without the cure", async () => {
    await expect(runMainApplicationMod("class MainApplication : Application()")).rejects.toThrow(
      /withOkHttpKeepAlive/,
    );
    await expect(runMainApplicationMod(templateMainApplication(), "java")).rejects.toThrow(
      /Kotlin/,
    );
  });
});
