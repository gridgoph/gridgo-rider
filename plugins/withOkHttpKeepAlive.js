/**
 * Android: give every OkHttp client React Native and Expo build a ping and a
 * connect timeout, so a dead pooled connection is noticed and dropped instead
 * of hanging every later request until the app is restarted.
 *
 * Why. `expo/fetch` (the global `fetch`, which Clerk also uses) keeps one
 * OkHttpClient for the life of the process, and React Native's default builder
 * gives it no timeouts and no ping. GRIDGO's API and Clerk both answer over
 * HTTP/2, so every call to a host is a stream on one shared connection. When
 * that connection goes silent (a NAT or Wi-Fi drop while the app sat in the
 * background), nothing in the process notices: each call, each Try again and
 * each token re-mint becomes a new stream on it, and hangs. Only killing the
 * app made a new pool. On HTTP/2, a ping with no pong fails the connection and
 * every stream on it, so the next call opens a fresh one.
 *
 * How. React Native's `OkHttpClientProvider.createClient(...)` asks an
 * installed `OkHttpClientFactory` first, and every client that matters is
 * made through it: expo/fetch (`ExpoFetchModule`), XMLHttpRequest (uploads and
 * the live notification stream, `NetworkingModule`), images (`FrescoModule`)
 * and WebSocket (`WebSocketModule`). The factory starts from React Native's
 * own builder, so the cookie jar (expo/fetch casts it to `CookieJarContainer`)
 * and the HTTP cache stay exactly as before.
 *
 * - `pingInterval(30 s)` is the cure: a dead connection fails within about a
 *   minute (one unanswered ping, then the next). Not 15 s: on a weak uplink a
 *   ping waits behind upload bytes on the same socket, and a pong late by 15 s
 *   would fail an upload that was still moving.
 * - `connectTimeout(15 s)` stops a black-holed connect from hanging.
 * - No read timeout: the live notification stream is a long read that its own
 *   45 s heartbeat watchdog covers, and a large upload may wait on the server.
 *
 * `android/` is generated, so this is the only place the change can live. iOS
 * is untouched: URLSession has its own request timeout and drops dead
 * connections itself.
 */
const { withMainApplication } = require("expo/config-plugins");

const MARKER = "GRIDGO: OkHttp ping";

const IMPORTS = [
  "import com.facebook.react.modules.network.OkHttpClientProvider",
  "import java.util.concurrent.TimeUnit",
];

const FACTORY = `    // ${MARKER} (plugins/withOkHttpKeepAlive.js). Before any network call.
    OkHttpClientProvider.setOkHttpClientFactory {
      OkHttpClientProvider.createClientBuilder(applicationContext)
        .pingInterval(30, TimeUnit.SECONDS)
        .connectTimeout(15, TimeUnit.SECONDS)
        .build()
    }`;

/** Adds the factory to a Kotlin MainApplication; unchanged if already there. */
function addOkHttpClientFactory(source) {
  if (source.includes(MARKER)) return source;

  const onCreate = /(override fun onCreate\(\)[^{]*\{\s*\n\s*super\.onCreate\(\)[^\n]*\n)/;
  if (!onCreate.test(source)) {
    throw new Error(
      "withOkHttpKeepAlive: MainApplication.kt has no onCreate() calling super.onCreate(); the OkHttp factory cannot be installed.",
    );
  }
  let out = source.replace(onCreate, `$1${FACTORY}\n`);

  const missing = IMPORTS.filter((line) => !out.includes(line));
  if (missing.length) {
    out = out.replace(/^(package [^\n]+\n)/m, `$1\n${missing.join("\n")}\n`);
  }
  return out;
}

const withOkHttpKeepAlive = (config) =>
  withMainApplication(config, (config) => {
    if (config.modResults.language !== "kt") {
      throw new Error(
        "withOkHttpKeepAlive: expected a Kotlin MainApplication; the OkHttp factory cannot be installed.",
      );
    }
    config.modResults.contents = addOkHttpClientFactory(config.modResults.contents);
    return config;
  });

module.exports = withOkHttpKeepAlive;
module.exports.addOkHttpClientFactory = addOkHttpClientFactory;
