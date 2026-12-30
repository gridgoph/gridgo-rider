/**
 * Leaflet map HTML for a react-native-webview.
 *
 * Uses OpenStreetMap raster tiles (light) and Carto dark tiles (night).
 * Attribution is a licence condition — always visible.
 *
 * Injected via template so the host can update route, rider position, and
 * theme without reloading the whole document when possible.
 */

import { riderStickers } from "@/constants/riderStickers";
import { cartoDarkTileUrl } from "@/lib/cartoTiles";
import type { LatLng, LonLat } from "@/lib/geo";
import { FAN_ZOOM, type PinGroups } from "@/lib/pinGroups";

export type MapTheme = "light" | "dark";
export type MapPinKind = "shop" | "client" | "office";

export type MapPlace = {
  id: string;
  name: string;
  lat: number;
  lng: number;
  /** Browse-map pin fill. Trip maps use pickupKind / dropoffKind instead. */
  kind?: MapPinKind;
  /** Orders at this shop for this rider — the offer or the job in hand. */
  badge?: number;
};

export type MapView = {
  lat: number;
  lng: number;
  zoom?: number;
  /** Repeated recenter taps may have identical coordinates. */
  request?: number;
};

export type MapModel = {
  theme: MapTheme;
  preview?: boolean;
  pickup: LatLng | null;
  dropoff: LatLng | null;
  pickupLabel: string;
  dropoffLabel: string;
  pickupKind?: MapPinKind;
  dropoffKind?: MapPinKind;
  /** Which stop the rider is heading to — that pin gets the live ring. */
  focus?: "pickup" | "dropoff" | null;
  /** Refit the office return after the active delivery changed destination. */
  returning?: boolean;
  /** GeoJSON LineString coordinates [lon, lat][]. */
  routeCoordinates: LonLat[];
  /** Route stroke — design system actionYellow. */
  routeColor: string;
  rider: LatLng | null;
  riderAccuracy?: number | null;
  /**
   * Course over ground in degrees from true north, or null while stopped.
   *
   * Null draws a plain dot. The phone reports no course when it is not moving,
   * and pointing anyway would aim the arrow at the last direction of travel —
   * confidently wrong exactly when somebody has stopped to work out where to
   * go next.
   */
  riderHeading?: number | null;
  /**
   * The rider's fix has aged past `STALE_FIX_MS` (or location is off). The dot
   * is drawn hollow and grey, without halo, cone or accuracy ring: it says
   * "last known", never "you are here".
   */
  riderStale?: boolean | null;
  /** Dispatch ticket on the map: "TO THE SHOP". */
  navTitle?: string | null;
  navSummary?: string | null;
  /**
   * Status-bar height, in CSS pixels, when the map runs under it.
   *
   * A full-screen map is drawn edge to edge on purpose, which puts the phone's
   * own clock and battery over the top of anything the map draws there. The
   * host is the only side that knows how deep that is, so it says, and the
   * overlays start below it.
   */
  safeTop?: number | null;
  /**
   * Depth, in CSS pixels, of the panel the host draws over the bottom of the
   * map (the map home's offer sheet or trip panel). The camera centres and
   * fits inside the strip left between `safeTop` and this, so a stop is never
   * framed behind the panel.
   */
  safeBottom?: number | null;
  /** When true, show an on-map note that routing failed. */
  routeUnavailable: boolean;
  /**
   * Supplier / shop pins for the city Map tab. Absent on trip maps.
   */
  places?: readonly MapPlace[] | null;
  selectedPlaceId?: string | null;
  /**
   * Shop pins that would overlap, as one numbered pin per zoom
   * (`lib/pinGroups.ts`), indexed into `places`. A tap on one zooms in, or
   * fans a building out.
   */
  placeGroups?: PinGroups | null;
  /**
   * Depth, in CSS pixels, of everything the host draws over the map's foot
   * (the panel, a shop's card, the locate button). A fan opens only above it.
   * Defaults to `safeBottom`.
   */
  fanInsetBottom?: number | null;
  /** What the offer's pickup and drop-off markers cover, caption included, px [width, height, dy] (`stopSizes`). */
  stopSizes?: { pickup: [number, number, number]; dropoff: [number, number, number] } | null;
  /** The phone asks for less motion: the camera jumps and a fan appears without sliding out. */
  reduceMotion?: boolean;
  /** When set, the camera goes here instead of fitting markers. */
  view?: MapView | null;
  /**
   * Whether the rider can drag the map around.
   *
   * False on a card, where the page underneath owns the vertical drag: a
   * rider trying to look one street ahead would scroll the job instead. Zoom
   * is a separate question because a tap on a button and a two-finger pinch
   * take nothing away from the page.
   */
  pan?: boolean;
  /** Whether the map draws its zoom control and accepts pinch and double-tap. */
  zoom?: boolean;
  /**
   * How far in from the left edge the map's own overlays must start, in CSS
   * pixels.
   *
   * The host draws its close control over this map, and only the host knows
   * where. Without this the strip's arrow tile is drawn underneath it and both
   * disappear into each other.
   */
  chromeLeft?: number | null;
};

const LIGHT_TILES =
  "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png";

/**
 * Build the full HTML document for the WebView.
 * Leaflet is loaded from unpkg CDN (same connectivity bar as OSM tiles).
 */
export function buildMapHtml(model: MapModel): string {
  const sticker = (name: "scooter" | "store" | "pin") => {
    const [size, body] = riderStickers[name];
    return `<svg width="34" height="34" viewBox="0 0 ${size} ${size}">${body}</svg>`;
  };
  const art = model.preview ? { scooter: sticker("scooter"), shop: sticker("store"), client: sticker("pin") } : null;
  const payload = JSON.stringify(model);
  // Escape for embedding inside a <script> as a JSON string assignment.
  const safe = payload.replace(/</g, "\\u003c").replace(/>/g, "\\u003e");

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no" />
  <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" />
  <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
  <style>
    html, body, #map { margin: 0; padding: 0; height: 100%; width: 100%; background: #1a1a1a; }
    .leaflet-control-attribution {
      font-size: 9px !important;
      padding: 1px 6px !important;
      background: rgba(255,255,255,0.88) !important;
      color: #4a4a4a !important;
      max-width: 70%;
    }
    .ticket-map .leaflet-control-attribution {
      max-width: calc(100vw - 12px);
      width: max-content;
    }
    /* In a compact Jobs card the full names are printed directly below. */
    @media (max-height: 180px) {
      .ticket-map .pin-label { display: none; }
    }
    .leaflet-control-attribution a { color: #4a4a4a !important; }
    .dark-attr .leaflet-control-attribution {
      background: rgba(18,18,18,0.9) !important;
      color: #a8a8a8 !important;
    }
    .dark-attr .leaflet-control-attribution a { color: #a8a8a8 !important; }
    /* Leaflet's default control is a white box with a hard border. Match it to
       the rest of the map furniture: same radius, same float, same theme. */
    .leaflet-control-zoom {
      border: none !important;
      border-radius: 11px !important;
      overflow: hidden;
      box-shadow: 0 4px 14px rgba(0,0,0,0.28) !important;
    }
    .leaflet-control-zoom a {
      width: 34px !important; height: 34px !important; line-height: 34px !important;
      font-size: 18px !important;
      background: rgba(255,255,255,0.95) !important;
      color: #1a1a1a !important;
      border-bottom-color: rgba(0,0,0,0.08) !important;
    }
    .dark-attr .leaflet-control-zoom a {
      background: rgba(18,18,18,0.94) !important;
      color: #f0f0f0 !important;
      border-bottom-color: rgba(255,255,255,0.12) !important;
    }
    /*
      A destination is a pin, not a plate.

      A square floating over the tiles is ambiguous about which doorway it
      means, and every stop on this map is a doorway somebody has to walk
      through. One teardrop silhouette that touches its own coordinate, with a
      blurred contact shadow so it stands on the street instead of hovering
      over it. Three fills, one meaning each: yellow is a print shop, paper is
      a client's door, ink and gold is GRIDGO's own counter.
    */
    .pin {
      display: flex; flex-direction: column; align-items: center;
      width: 34px;
    }
    .pin-sticker { position:absolute; bottom:3px; left:0; filter:drop-shadow(0 1px 2px #0004); }
    .rider-sticker { position:absolute; inset:-3px; }
    .pin-stack { position: relative; width: 34px; height: 48px; }
    /* Orders waiting at a shop for this rider: a count on the pin's shoulder. */
    .pin-badge {
      position: absolute; top: -6px; right: -10px; z-index: 2;
      min-width: 22px; height: 22px; padding: 0 6px; box-sizing: border-box;
      border-radius: 999px; border: 2px solid #ffffff;
      background: #1a1a1a; color: #ffffff;
      font: 800 12px/18px system-ui, -apple-system, sans-serif; text-align: center;
    }
    .dark-attr .pin-badge { background: #f0f0f0; color: #000000; border-color: #000000; }
    .pin-head {
      position: relative; z-index: 3;
      display: block; width: 34px; height: 48px;
      filter: drop-shadow(0 2px 3px rgba(0,0,0,0.30));
      transform-origin: 50% 94%;
    }
    /*
      Night tiles are nearly the same ink as GRIDGO's own pin, which would
      leave the counter as an outline with no body. A hairline casing — the
      cartographer's trick — separates every fill from whatever it lands on.
    */
    .dark-attr .pin-head {
      filter: drop-shadow(0 0 1.5px rgba(255,255,255,0.45))
              drop-shadow(0 2px 4px rgba(0,0,0,0.6));
    }
    /* Where the pin meets the ground. */
    .pin-tip {
      position: absolute; z-index: 1;
      left: 50%; bottom: 1px;
      width: 16px; height: 5px; margin-left: -8px;
      border-radius: 999px;
      background: rgba(0,0,0,0.32);
      filter: blur(2px);
    }
    .dark-attr .pin-tip { background: rgba(0,0,0,0.6); }
    /*
      The stop being ridden to, marked on the ground rather than around the
      head.

      A ring drawn around the head cuts through the pin's own shoulders and,
      on GRIDGO's gold-edged counter pin, reads as a second outline. Marking
      the ground instead puts the emphasis where the coordinate actually is:
      the pin, its contact shadow and its pulse all agree about where the
      street is, and the silhouette stays whole.
    */
    .pin-ring {
      position: absolute; z-index: 2;
      left: 50%; bottom: -4px;
      width: 32px; height: 10px; margin-left: -16px;
      border-radius: 999px;
      border: 2px solid #FFDE58;
      opacity: 0;
    }
    .pin.is-focus .pin-ring { opacity: 1; animation: pin-focus 2.2s ease-out infinite; }
    .pin.is-focus .pin-head { transform: scale(1.07); }
    @keyframes pin-focus {
      0% { transform: scale(0.45); opacity: 0.95; }
      75% { transform: scale(1.4); opacity: 0; }
      100% { transform: scale(1.4); opacity: 0; }
    }
    .pin-rider {
      position: relative;
      width: 28px; height: 28px;
    }
    .pin-rider .pin-halo {
      position: absolute; inset: 0;
      border-radius: 999px;
      background: rgba(255, 222, 88, 0.35);
      animation: gps-pulse 1.8s ease-out infinite;
    }
    .pin-rider .pin-mark {
      position: relative;
      width: 14px; height: 14px; border-radius: 999px;
      background: #FFDE58; border: 3px solid #1a1a1a;
      margin: 7px auto 0;
    }
    /*
      The rider, pointing.

      A dot says where somebody is; a rider following a route also needs to
      know which way they are facing, and reads it off the map rather than off
      a compass reading in words. This is the shape every navigation app has
      taught people: a disc with a cone of direction thrown ahead of it.

      Rotation is applied to a wrapper rather than the disc, so the disc itself
      never distorts and the cone is what turns.
    */
    .pin-rider .pin-cone {
      position: absolute;
      left: 50%; top: 50%;
      width: 0; height: 0;
      margin-left: -9px; margin-top: -20px;
      border-left: 9px solid transparent;
      border-right: 9px solid transparent;
      border-bottom: 15px solid rgba(255, 222, 88, 0.9);
      filter: drop-shadow(0 1px 2px rgba(0,0,0,0.45));
      transform-origin: 9px 20px;
    }
    .pin-rider.is-pointing .pin-halo { animation: none; opacity: 0.22; }
    /* Last known, not live: no pulse, no colour, a hollow mark. */
    .pin-rider.is-stale .pin-halo { display: none; }
    .pin-rider.is-stale .pin-mark { background: #ffffff; border: 3px dashed #6b6b6b; }
    @keyframes gps-pulse {
      0% { transform: scale(0.55); opacity: 0.8; }
      100% { transform: scale(2.1); opacity: 0; }
    }
    @media (prefers-reduced-motion: reduce) {
      .pin-rider .pin-halo { animation: none; opacity: 0.35; }
      .pin.is-focus .pin-ring { animation: none; opacity: 0.9; transform: scale(1.15); }
    }
    /* Names a place, never an address — the street lines are on the card. */
    .pin-label {
      margin-top: 6px; padding: 3px 7px;
      font: 700 10px/1.25 system-ui, -apple-system, sans-serif;
      background: rgba(255,255,255,0.96); color: #1a1a1a;
      border: 1px solid rgba(0,0,0,0.08);
      border-radius: 7px; white-space: nowrap;
      max-width: 132px; overflow: hidden; text-overflow: ellipsis;
      box-shadow: 0 3px 8px rgba(0,0,0,0.20);
    }
    .dark-attr .pin-label {
      background: rgba(18,18,18,0.94); color: #f0f0f0;
      border-color: rgba(255,255,255,0.14);
      box-shadow: 0 3px 10px rgba(0,0,0,0.5);
    }
    /*
      Shops whose pins would overlap are one pin: the count in the head, the
      group's words under it, the same yellow teardrop. A building that never
      comes apart fans out round its spot, a thin line back to the door. Hit
      areas reach 44px.
    */
    .pin-group, .pin.is-fanned { position: relative; }
    .pin-group::after, .pin.is-fanned::after {
      content: ''; position: absolute; left: -5px; right: -5px; top: -4px; height: 56px;
    }
    .pfan { position: absolute; left: 0; top: 0; }
    .pfan-line {
      position: absolute; left: 0; top: -0.75px; height: 1.5px; transform-origin: 0 50%;
      background: rgba(26,26,26,0.6); pointer-events: none;
    }
    .dark-attr .pfan-line { background: rgba(240,240,240,0.6); }
    .pfan-dot {
      position: absolute; left: -5px; top: -5px; width: 10px; height: 10px; border-radius: 999px; box-sizing: border-box;
      background: #1a1a1a; border: 2px solid #ffffff; box-shadow: 0 1px 3px rgba(0,0,0,0.3); pointer-events: none;
    }
    .dark-attr .pfan-dot { background: #F0F0F0; border-color: #000000; }
    /* The pin stands with its tip (17, 45) on (dx, dy) from the spot. */
    .pfan-chip {
      position: absolute; left: -17px; top: -45px; transform-origin: 17px 45px;
      transform: translate(var(--dx), var(--dy));
    }
    .pfan.is-new .pfan-chip { animation: pfan-out 200ms ease-out; }
    .pfan.is-new .pfan-line { animation: pfan-line 200ms ease-out; }
    @keyframes pfan-out {
      from { opacity: 0; transform: translate(0, 0) scale(0.6); }
      to { opacity: 1; transform: translate(var(--dx), var(--dy)) scale(1); }
    }
    @keyframes pfan-line { from { opacity: 0; } to { opacity: 1; } }
    @media (prefers-reduced-motion: reduce) {
      .pfan.is-new .pfan-chip, .pfan.is-new .pfan-line { animation: none; }
    }
    /*
      The heading strip.

      Yellow means one thing on this map — the way through the city — so the
      strip that describes the route does not wear it. It floats clear of the
      edges as an ink card and spends its yellow on one arrow tile, and the
      glance target is the distance rather than the destination: mid-ride a
      rider already knows where they are going.
    */
    .nav-chip {
      position: absolute; z-index: 1000;
      left: var(--chrome-left, 10px); right: 10px;
      top: calc(8px + var(--safe-top, 0px));
      display: none;
      align-items: center; gap: 10px;
      padding: 9px 13px 9px 9px;
      border-radius: 14px;
      background: rgba(255,255,255,0.95);
      border: 1px solid rgba(0,0,0,0.10);
      box-shadow: 0 8px 22px rgba(0,0,0,0.20);
      color: #1a1a1a;
      font-family: system-ui, -apple-system, "Segoe UI", sans-serif;
    }
    .dark-attr .nav-chip {
      background: rgba(18,18,18,0.94);
      border-color: rgba(255,255,255,0.14);
      box-shadow: 0 10px 26px rgba(0,0,0,0.55);
      color: #f0f0f0;
    }
    .nav-chip.show { display: flex; }
    .nav-glyph {
      flex: none;
      width: 34px; height: 34px; border-radius: 11px;
      background: #FFDE58;
      display: flex; align-items: center; justify-content: center;
    }
    .nav-glyph svg { width: 17px; height: 17px; display: block; }
    .nav-body { flex: 1; min-width: 0; }
    .nav-eyebrow {
      font-size: 9.5px; font-weight: 800; letter-spacing: 0.16em;
      text-transform: uppercase; color: #6b6b6b;
      white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
    }
    .dark-attr .nav-eyebrow { color: #9a9a9a; }
    .nav-line {
      margin-top: 2px;
      display: flex; align-items: center; gap: 9px;
      white-space: nowrap; overflow: hidden;
    }
    .nav-lead {
      font-size: 17px; font-weight: 800; line-height: 1.1;
      letter-spacing: -0.01em;
    }
    /* Distance and time are two measurements, so a rule divides them. */
    .nav-rule { flex: none; width: 1px; height: 13px; background: currentColor; opacity: 0.22; }
    .nav-rest { font-size: 12.5px; font-weight: 600; opacity: 0.7; }
    /* "Waiting for GPS" is a state, not a measurement — it is not shouted. */
    .nav-state { font-size: 12.5px; font-weight: 600; opacity: 0.75; }
    .route-banner {
      position: absolute; z-index: 1000;
      left: var(--chrome-left, 10px); right: 10px;
      top: calc(8px + var(--safe-top, 0px));
      display: none;
      padding: 8px 12px;
      border-radius: 12px;
      border: 1px solid rgba(0,0,0,0.10);
      border-left: 3px solid #FFDE58;
      background: rgba(255,255,255,0.95);
      color: #1a1a1a;
      box-shadow: 0 6px 18px rgba(0,0,0,0.18);
      font: 600 11.5px/1.35 system-ui, -apple-system, sans-serif;
    }
    .dark-attr .route-banner {
      background: rgba(18,18,18,0.94); color: #f0f0f0;
      border-color: rgba(255,255,255,0.14); border-left-color: #FFDE58;
      box-shadow: 0 8px 22px rgba(0,0,0,0.5);
    }
    .route-banner.show { display: block; }
    .nav-chip.show + .route-banner.show { top: calc(74px + var(--safe-top, 0px)); }
  </style>
</head>
<body>
  <div id="nav-chip" class="nav-chip" role="status">
    <div class="nav-glyph" aria-hidden="true">
      <svg viewBox="0 0 24 24"><path d="M12 2.4 21 21.4 12 16.9 3 21.4Z" fill="#1a1a1a"/></svg>
    </div>
    <div class="nav-body">
      <div class="nav-eyebrow" id="nav-kicker"></div>
      <div class="nav-line" id="nav-line"></div>
    </div>
  </div>
  <div id="route-banner" class="route-banner" role="status">Route unavailable — straight line shown</div>
  <div id="map"></div>
  <script>
    var MODEL = ${safe};
    var ART = ${JSON.stringify(art)};
    var map = null;
    var tileLayer = null;
    var lastTileUrl = '';
    var routeLayer = null;
    var accuracyCircle = null;
    var markers = [];
    // Place pins by key ('p:<id>', 'g:<ids>', 'f:<id>'): a redraw (a GPS
    // tick, a new zoom, a tap) touches only the pins that changed.
    var placeMarkers = {};
    var placeTaps = {};
    // A same-building group spread round its spot: { key, ids, lat, lng }.
    var fan = null;
    // A tap's fan waits for its own camera move to end; one group action per move.
    var pendingFan = null;
    var moving = false;
    var lastZoom = null;
    // Where the last draw put each place pin, and the trip pins and rider, for
    // checking what a fan would cover: { ids, lat, lng, w, h, dy }.
    var drawnBoxes = [];
    var fixedBoxes = [];
    var FAN_ZOOM = ${FAN_ZOOM};
    /*
      Stacking. Leaflet stacks a marker by its screen y plus its offset, and
      two pins only overlap within ~80px of each other, so these gaps hold.
      Shop and group pins sit lowest (a selected one a little higher), then an
      offer's stops (200, 600 in focus) and GRIDGO Office (300), then the
      rider (800). An offer's stops and the Office always stand over a shop
      or group pin, as they did before groups.
    */
    var SELECTED_Z = 100;
    var cameraReady = false;
    var lastViewKey = '';
    var lastTripKey = '';
    var followRider = true;
    var RIDER_ZOOM = 16;
    var framing = false;
    var lastFrame = '';
    var lastStops = '';
    var DARK_TILES = ${JSON.stringify(cartoDarkTileUrl())};
    var LIGHT_TILES = ${JSON.stringify(LIGHT_TILES)};

    function clearMarkers() {
      markers.forEach(function (m) { map.removeLayer(m); });
      markers = [];
    }

    function notifyHost(payload) {
      var raw = JSON.stringify(payload);
      if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
        window.ReactNativeWebView.postMessage(raw);
      } else if (window.parent && window.parent !== window) {
        window.parent.postMessage(raw, '*');
      }
    }

    function escapeHtml(value) {
      return String(value == null ? '' : value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
    }

    /*
      One silhouette for every destination, filled three ways.

      Yellow is a print shop, paper is a client's door, and GRIDGO's own
      counter wears the mark's ink and gold so it can never be mistaken for a
      supplier. The tip is the coordinate: the anchor sits on it, and the
      contact shadow underneath is what makes the pin read as standing on the
      street rather than floating over it.
    */
    var PIN_SKIN = {
      shop:   { cls: 'pin-shop',   fill: '#FFDE58', stroke: '#1a1a1a', ink: '#1a1a1a', width: 2 },
      client: { cls: 'pin-client', fill: '#FFFFFF', stroke: '#1a1a1a', ink: '#1a1a1a', width: 2 },
      office: { cls: 'pin-office', fill: '#1a1a1a', stroke: '#FFDE58', ink: '#FFDE58', width: 2.5 }
    };

    var PIN_PATH = 'M17 45.6C17 45.6 3.2 27.9 3.2 17.6A13.8 13.8 0 1 1 30.8 17.6C30.8 27.9 17 45.6 17 45.6Z';

    function pinSkinFor(kind) {
      if (kind === 'office') return 'office';
      if (kind === 'client' || kind === 'dropoff') return 'client';
      return 'shop';
    }

    /** A pin names a place; the street lines belong on the card below it. */
    function pinCaption(value) {
      var text = String(value == null ? '' : value).trim();
      if (!text) return '';
      var comma = text.indexOf(',');
      return comma > 0 ? text.slice(0, comma).trim() : text;
    }

    function pinHead(skin, glyph) {
      var wide = glyph.length > 1;
      var glyphHtml = glyph
        ? '<text x="17" y="17" dy="0.35em" text-anchor="middle"'
          + ' font-family="system-ui, -apple-system, sans-serif"'
          + ' font-size="' + (wide ? 11 : 14) + '" font-weight="800"'
          + ' letter-spacing="' + (wide ? '0.3' : '0') + '"'
          + ' fill="' + skin.ink + '">' + escapeHtml(glyph) + '</text>'
        : '';
      return '<svg class="pin-head" viewBox="0 0 34 48" xmlns="http://www.w3.org/2000/svg">'
        + '<path d="' + PIN_PATH + '" fill="' + skin.fill + '" stroke="' + skin.stroke
        + '" stroke-width="' + skin.width + '" stroke-linejoin="round"/>'
        + glyphHtml
        + '</svg>';
    }

    function pinIcon(kind, shortLabel, selected, longLabel, badge) {
      if (kind !== 'rider') {
        return L.divIcon({
          className: '',
          html: pinHtml(kind, shortLabel, selected, longLabel, badge, ''),
          iconSize: [34, 48],
          iconAnchor: [17, 45]
        });
      }
      /*
        Pointing only when the phone actually knows the course. Stationary,
        the platform reports none, and an arrow aimed at whichever way the
        rider last moved is worse than no arrow: it is confidently wrong at
        exactly the moment somebody is standing still working out where to go.
      */
      var stale = Boolean(MODEL.riderStale);
      var pointing = !stale && typeof MODEL.riderHeading === 'number';
      var cone = pointing
        ? '<div class="pin-cone" style="transform: rotate(' + MODEL.riderHeading + 'deg)"></div>'
        : '';
      return L.divIcon({
        className: '',
        html: '<div class="pin pin-rider' + (pointing ? ' is-pointing' : '') + (stale ? ' is-stale' : '') + '">'
          + '<div class="pin-halo"></div>' + cone
          + (ART && !stale ? '<div class="rider-sticker">' + ART.scooter + '</div>' : '<div class="pin-mark"></div>') + '</div>',
        iconSize: [28, 28],
        iconAnchor: [14, 14]
      });
    }

    function pinHtml(kind, shortLabel, selected, longLabel, badge, extra) {
      var skin = PIN_SKIN[pinSkinFor(kind)];
      var cls = 'pin ' + skin.cls + (selected ? ' is-focus is-selected' : '') + (extra || '');
      var caption = pinCaption(longLabel === '' ? '' : (longLabel || shortLabel));
      var labelHtml = caption ? '<div class="pin-label">' + escapeHtml(caption) + '</div>' : '';
      return '<div class="' + cls + '">'
        + '<div class="pin-stack">'
        + '<div class="pin-ring"></div>'
        + '<div class="pin-tip"></div>'
        + (ART && (kind === 'shop-stop' || kind === 'client')
          ? '<div class="pin-sticker">' + (kind === 'client' ? ART.client : ART.shop) + '</div>'
          : pinHead(skin, String(shortLabel == null ? '' : shortLabel)))
        + (badge > 0 ? '<div class="pin-badge">' + escapeHtml(String(badge > 9 ? '9+' : badge)) + '</div>' : '')
        + '</div>'
        + labelHtml
        + '</div>';
    }

    /*
      Shops whose pins would overlap: one shop teardrop, the count where a
      shop's letter goes, and the group's words ("shops") where a selected
      shop's name goes. The count is ink on yellow, as every letter is.
    */
    function groupHtml(g, selected) {
      var count = g.members.length > 99 ? '99+' : String(g.members.length);
      return '<div class="pin pin-shop pin-group' + (selected ? ' is-focus is-selected' : '') + '">'
        + '<div class="pin-stack">'
        + '<div class="pin-ring"></div>'
        + '<div class="pin-tip"></div>'
        + pinHead(PIN_SKIN.shop, count)
        + (g.badge > 0 ? '<div class="pin-badge">' + escapeHtml(String(g.badge > 9 ? '9+' : g.badge)) + '</div>' : '')
        + '</div>'
        + '<div class="pin-label">' + escapeHtml(g.label) + '</div>'
        + '</div>';
    }

    // A fanned-out pin: the marker stays on the spot, the pin's tip stands at
    // (dx, dy), and a thin line runs back to a dot on the spot.
    function spreadHtml(inner, dx, dy) {
      var length = Math.sqrt(dx * dx + dy * dy);
      var angle = Math.atan2(dy, dx) * 180 / Math.PI;
      return '<div class="pfan" style="--dx:' + dx + 'px;--dy:' + dy + 'px">'
        + '<div class="pfan-line" style="width:' + length.toFixed(1) + 'px;transform:rotate(' + angle.toFixed(1) + 'deg)"></div>'
        + '<div class="pfan-dot"></div>'
        + '<div class="pfan-chip">' + inner + '</div></div>';
    }

    function placeTitleOf(place) {
      var kind = place.kind === 'office' ? 'office' : 'shop';
      var name = place.name || (kind === 'office' ? 'GRIDGO Office' : 'Shop');
      return place.badge > 0 ? name + ', ' + place.badge + (place.badge === 1 ? ' order for you' : ' orders for you') : name;
    }

    function clearPlaceMarkers() {
      Object.keys(placeMarkers).forEach(function (key) { map.removeLayer(placeMarkers[key].marker); });
      placeMarkers = {};
      placeTaps = {};
      drawnBoxes = [];
    }

    // Keep the pin under this key if it would be drawn the same; otherwise
    // (re)draw it. A GPS tick redraws no shop.
    function placePin(next, key, at, html, size, anchor, options, onTap, words, animate) {
      var sig = html + '|' + at[0] + ',' + at[1] + '|' + options.zIndexOffset + '|' + options.title + '|' + options.interactive;
      next[key] = true;
      placeTaps[key] = onTap;
      var had = placeMarkers[key];
      if (had && had.sig === sig) return;
      if (had) map.removeLayer(had.marker);
      var fresh = animate && !had;
      var marker = L.marker(at, Object.assign({
        icon: L.divIcon({ className: '', html: fresh ? animate(html) : html, iconSize: size, iconAnchor: anchor })
      }, options)).addTo(map);
      var el = marker.getElement && marker.getElement();
      if (el && words) el.setAttribute('aria-label', words);
      if (onTap) marker.on('click', function () { var tap = placeTaps[key]; if (tap) tap(); });
      placeMarkers[key] = { marker: marker, sig: sig };
    }

    // The groups for the zoom on screen. A pan never changes them: overlap on
    // screen depends on the zoom alone.
    function groupZoomNow(m) {
      var g = m.placeGroups;
      var z = map.getZoom();
      if (!g || typeof z !== 'number' || !isFinite(z)) return null;
      return Math.min(g.maxZoom, Math.max(g.lowZoom, Math.round(z)));
    }

    function placed(place) {
      return place && isFinite(place.lat) && isFinite(place.lng);
    }

    function drawPlaces(m) {
      var places = m.places || [];
      var next = {};
      var byId = {};
      places.forEach(function (p, i) { if (p) byId[p.id] = i; });
      var groupsModel = m.placeGroups || null;
      // An open fan stands only while its building is the same shops.
      var def = fan && groupsModel && groupsModel.fans ? groupsModel.fans[fan.key] : null;
      if (fan && !(def && def.members.length === fan.ids.length && def.members.every(function (i, k) {
        return places[i] && places[i].id === fan.ids[k];
      }))) fan = null;
      var inFan = {};
      if (fan) fan.ids.forEach(function (id) { inFan[id] = true; });
      var gz = groupZoomNow(m);
      var groups = gz == null ? [] : (groupsModel.zooms[gz] || []);
      var sizes = (groupsModel && groupsModel.sizes) || [];
      var covered = {};
      drawnBoxes = [];
      groups.forEach(function (g) {
        if (!g.members.every(function (i) { return places[i]; })) return;
        // A fanned building is drawn by its fan; anything else near it stays its own pin.
        if (g.members.some(function (i) { return inFan[places[i].id]; })) return;
        g.members.forEach(function (i) { covered[i] = true; });
        var ids = g.members.map(function (i) { return places[i].id; });
        placePin(next, 'g:' + ids.slice().sort().join(','), [g.lat, g.lng], groupHtml(g, g.selected), [34, 48], [17, 45], {
          title: g.title,
          interactive: g.tappable !== false,
          keyboard: g.tappable !== false,
          zIndexOffset: g.selected ? SELECTED_Z : 0
        }, g.tappable !== false ? function () { tapGroup(g); } : null, g.title, null);
        drawnBoxes.push({ ids: ids, lat: g.lat, lng: g.lng, w: g.width, h: g.height, dy: g.dy });
      });
      places.forEach(function (place, i) {
        if (!placed(place) || covered[i] || inFan[place.id]) return;
        var selected = Boolean(m.selectedPlaceId && place.id === m.selectedPlaceId);
        var placeKind = place.kind === 'office' ? 'office' : 'shop';
        var letter = placeKind === 'office' ? 'GO' : (place.name || '?').charAt(0).toUpperCase();
        var name = place.name || (placeKind === 'office' ? 'GRIDGO Office' : 'Shop');
        var title = placeTitleOf(place);
        placePin(next, 'p:' + place.id, [place.lat, place.lng],
          pinHtml(placeKind, letter, selected, selected ? name : '', Number(place.badge) || 0, ''), [34, 48], [17, 45], {
            title: title,
            interactive: true,
            keyboard: true,
            zIndexOffset: placeKind === 'office' ? 300 : (selected ? SELECTED_Z : 0)
          }, function () { notifyHost({ type: 'place', id: place.id }); }, null, null);
        var size = sizes[i] || [34, 48, -21];
        drawnBoxes.push({ ids: [place.id], lat: place.lat, lng: place.lng, w: size[0], h: size[1], dy: size[2] });
      });
      // The fit check a fan opens with runs on every redraw: a taller panel, a
      // smaller map or a pin arriving under it folds it. It is never moved.
      if (fan && !fanFitsHere({ ids: fan.ids, lat: fan.lat, lng: fan.lng, def: def })) {
        fan = null;
        drawPlaces(m);
        return;
      }
      if (fan) drawFan(m, places, byId, next, def);
      Object.keys(placeMarkers).forEach(function (key) {
        if (next[key]) return;
        map.removeLayer(placeMarkers[key].marker);
        delete placeMarkers[key];
        delete placeTaps[key];
      });
    }

    function drawFan(m, places, byId, next, def) {
      var centre = map.latLngToLayerPoint([fan.lat, fan.lng]);
      var spread = fan.fresh && !m.reduceMotion ? function (html) { return html.replace('class="pfan"', 'class="pfan is-new"'); } : null;
      fan.fresh = false;
      fan.ids.forEach(function (id, k) {
        var place = places[byId[id]];
        var own = map.latLngToLayerPoint([place.lat, place.lng]);
        var offset = def.offsets[k] || [0, 0];
        var dx = Math.round(centre.x + offset[0] - own.x);
        var dy = Math.round(centre.y + offset[1] - own.y);
        var selected = Boolean(m.selectedPlaceId && place.id === m.selectedPlaceId);
        // No caption in a fan, selected or not: the shop's card names it.
        var inner = pinHtml('shop', (place.name || '?').charAt(0).toUpperCase(), selected, '', Number(place.badge) || 0, ' is-fanned');
        placePin(next, 'f:' + place.id, [place.lat, place.lng], spreadHtml(inner, dx, dy), [0, 0], [0, 0], {
          title: placeTitleOf(place),
          interactive: true,
          keyboard: true,
          zIndexOffset: selected ? 1600 : 1500
        }, function () { notifyHost({ type: 'place', id: place.id }); }, null, spread);
      });
    }

    // A tap on a group: zoom in to where it comes apart. Shops in one building
    // never do, so the map goes to their street and spreads them round the
    // spot, or lists them when a fan would not fit. One group action per
    // camera move: a second tap while the map is still moving is ignored.
    function tapGroup(g) {
      if (moving || pendingFan) return;
      var places = MODEL.places || [];
      var z = Math.round(map.getZoom());
      var animate = !MODEL.reduceMotion;
      // Looking at a group is the rider's own move: the camera stops following them.
      followRider = false;
      fan = null;
      if (g.split != null) {
        map.setView([g.lat, g.lng], Math.max(g.split, z + 1), { animate: animate });
        return;
      }
      var target = Math.max(FAN_ZOOM, z);
      var groupsModel = MODEL.placeGroups;
      var def = (groupsModel && groupsModel.fans && groupsModel.fans[g.key]) || null;
      var order = def ? def.members : g.members;
      pendingFan = { key: g.key, ids: order.map(function (i) { return places[i].id; }), lat: g.lat, lng: g.lng, def: def };
      // The fan is committed when this move ends (moveend), never before.
      map.setView(fanCentre(pendingFan, target), target, { animate: animate });
    }

    // The visible map: the screen less the panels over its top and its foot.
    function visibleArea() {
      var size = map.getSize();
      var top = typeof MODEL.safeTop === 'number' && MODEL.safeTop > 0 ? MODEL.safeTop : 0;
      var foot = typeof MODEL.fanInsetBottom === 'number' && MODEL.fanInsetBottom > 0
        ? MODEL.fanInsetBottom
        : (typeof MODEL.safeBottom === 'number' && MODEL.safeBottom > 0 ? MODEL.safeBottom : 0);
      var credit = (ART || MODEL.returning) && document.querySelector('.leaflet-control-attribution');
      return { width: size.x, height: size.y, top: top, bottom: size.y - foot - (credit ? credit.offsetHeight : 0) };
    }

    // Where the map must centre so the fan's ring sits in the middle of the visible map.
    function fanCentre(p, zoom) {
      var area = visibleArea();
      var box = p.def ? p.def.box : [0, 0, 0, 0];
      var want = L.point(area.width / 2 - (box[0] + box[2]) / 2, (area.top + area.bottom) / 2 - (box[1] + box[3]) / 2);
      var spot = map.project([p.lat, p.lng], zoom);
      return map.unproject(spot.subtract(want.subtract(L.point(area.width / 2, area.height / 2))), zoom);
    }

    // Mirrors fanFits in lib/pinGroups.ts: every target inside the visible
    // map and clear of every other pin drawn there, the rider and the trip
    // stops included.
    function fanFitsHere(p) {
      if (!p.def) return false;
      var area = visibleArea();
      var margin = 8;
      var spot = map.latLngToContainerPoint([p.lat, p.lng]);
      var others = drawnBoxes.concat(fixedBoxes).filter(function (b) {
        return !b.ids.some(function (id) { return p.ids.indexOf(id) !== -1; });
      }).map(function (b) {
        var at = map.latLngToContainerPoint([b.lat, b.lng]);
        return { x: at.x, y: at.y + b.dy, w: b.w + 8, h: Math.max(44, b.h + 8) };
      });
      return p.def.offsets.every(function (offset, i) {
        var t = p.def.targets[i];
        var w = t[0], h = t[1];
        var x = spot.x + offset[0], y = spot.y + offset[1] + t[2];
        if (x - w / 2 < margin || x + w / 2 > area.width - margin) return false;
        if (y - h / 2 < area.top + margin || y + h / 2 > area.bottom - margin) return false;
        return others.every(function (o) {
          return Math.abs(x - o.x) >= (w + o.w) / 2 || Math.abs(y - o.y) >= (h + o.h) / 2;
        });
      });
    }

    function commitFan() {
      var p = pendingFan;
      pendingFan = null;
      if (!fanFitsHere(p)) {
        // Too many for a ring, or it would cover a neighbour: the host lists them.
        notifyHost({ type: 'group', ids: p.ids.slice() });
        return;
      }
      fan = { key: p.key, ids: p.ids.slice(), lat: p.lat, lng: p.lng, fresh: true };
      drawPlaces(MODEL);
      if (!fan) return;
      // Keyboard focus moves to the first revealed shop, not back to the page.
      var first = placeMarkers['f:' + fan.ids[0]];
      var el = first && first.marker.getElement && first.marker.getElement();
      if (el && el.focus) el.focus({ preventScroll: true });
    }

    /*
      Distance and time are two different measurements pushed through one
      string, so the strip splits them and rules between them. Anything with no
      separator is a state ("Waiting for GPS"), and states are not shouted.
    */
    /** How lib/osrm.ts joins the two halves of a route summary. */
    var SUMMARY_SEP = ' \u00b7 ';

    function renderNavSummary(value) {
      var text = String(value == null ? '' : value).trim();
      if (!text) return '';
      var parts = text.split(SUMMARY_SEP);
      if (parts.length < 2) {
        return '<span class="nav-state">' + escapeHtml(text) + '</span>';
      }
      var lead = parts.shift();
      return '<span class="nav-lead">' + escapeHtml(lead) + '</span>'
        + '<span class="nav-rule"></span>'
        + '<span class="nav-rest">' + escapeHtml(parts.join(SUMMARY_SEP)) + '</span>';
    }

    // The phone measures the host overlays. Leaflet measures its own controls
    // and the caption boxes here, where font scaling and attribution are known.
    function measuredInsets(m, top, bottom) {
      var size = map.getSize();
      var corner = document.querySelector('.leaflet-bottom.leaflet-right');
      if (corner) corner.style.bottom = bottom + 'px';
      var credit = document.querySelector('.leaflet-control-attribution');
      var zoom = document.querySelector('.leaflet-control-zoom');
      var chip = document.getElementById('nav-chip');
      var banner = document.getElementById('route-banner');
      top = Math.max(top, chip.getBoundingClientRect().bottom, banner.getBoundingClientRect().bottom);
      bottom += credit ? credit.offsetHeight : 0;
      var halfLabel = 18;
      var below = m.rider ? 18 : 3;
      markers.forEach(function (marker) {
        var el = marker.getElement();
        var label = el && el.querySelector('.pin-label');
        if (label && label.offsetHeight) {
          halfLabel = Math.max(halfLabel, Math.ceil(label.offsetWidth / 2));
          below = Math.max(below, label.offsetHeight + 9);
        }
      });
      // Stop icons are anchored 45px below their top. A card also has an
      // expand/close button at the left, independent of the navigation chip.
      var left = halfLabel + 6 + (m.chromeLeft && !m.navTitle ? m.chromeLeft : 0);
      var right = halfLabel + 6 + (zoom ? zoom.offsetWidth + 10 : 0);
      return { size: size, left: left, right: right, top: top + 51, bottom: bottom + below + 6 };
    }

    // Only the two trip captions can move. Keep the pin tips on their true
    // coordinates, and give a crowded caption another side of its own pin.
    function placeCaptions() {
      if ((!ART && !MODEL.returning) || framing || !markers.length) return;
      var heads = [], captions = [];
      markers.forEach(function (marker) {
        var el = marker.getElement();
        if (!el) return;
        var head = (el.querySelector('.pin-stack') || el).getBoundingClientRect();
        heads.push(head);
        var label = el.querySelector('.pin-label');
        if (label && label.offsetHeight) captions.push({ label: label, head: head });
      });
      if (MODEL.focus === 'dropoff') captions.reverse();
      var area = visibleArea();
      area.top = Math.max(area.top, document.getElementById('nav-chip').getBoundingClientRect().bottom,
        document.getElementById('route-banner').getBoundingClientRect().bottom);
      var zoom = document.querySelector('.leaflet-control-zoom');
      if (zoom) heads.push(zoom.getBoundingClientRect());
      captions.forEach(function (item) {
        var label = item.label, head = item.head;
        label.style.transform = '';
        var box = label.getBoundingClientRect();
        var x = (head.width + box.width) / 2 + 5;
        var y = head.top - box.top;
        var offset = [[0, 0], [0, y - box.height - 4], [x, y + 12], [-x, y + 12]].find(function (move) {
          var left = box.left + move[0], right = box.right + move[0];
          var top = box.top + move[1], bottom = box.bottom + move[1];
          return left >= 2 && right <= area.width - 2 && top >= area.top && bottom <= area.bottom &&
            !heads.some(function (r) {
              return left < r.right + 2 && right > r.left - 2 && top < r.bottom + 2 && bottom > r.top - 2;
            });
        });
        label.style.visibility = offset ? 'visible' : 'hidden';
        if (offset) {
          label.style.transform = 'translate(' + offset[0] + 'px,' + offset[1] + 'px)';
          heads.push(label.getBoundingClientRect());
        }
      });
    }

    // Fit in projected pixels. A degree of latitude is not a fixed number of
    // pixels, and fitting the unpadded screen first cuts off the northern stop.
    function frameStops(m, inset, viewKey, tripKey, hasRider) {
      var offer = Boolean(m.places);
      var stops = [m.pickup, m.dropoff].filter(Boolean);
      var key = stops.map(function (stop) { return stop.lat + ',' + stop.lng; }).join('|');
      var changed = key !== lastStops;
      if (changed) followRider = true;
      lastStops = key;
      var size = inset.size;
      var width = Math.max(1, size.x - inset.left - inset.right);
      var height = Math.max(1, size.y - inset.top - inset.bottom);
      var frame = [key, m.focus, hasRider, size.x, size.y, inset.left, inset.right, inset.top, inset.bottom,
        offer || !hasRider ? tripKey : ''].join(':');
      var recenter = offer && m.view && m.view.request && viewKey !== lastViewKey && !changed;
      if (recenter) followRider = false;
      if (!recenter && (!followRider || (lastFrame === frame && (offer || !hasRider)))) return;
      var rider = hasRider ? [m.rider.lat, m.rider.lng] : null;
      var follow = !offer && rider;
      var at = recenter ? [m.view.lat, m.view.lng] : rider;
      var z = recenter ? (m.view.zoom || 15) : map.getZoom();
      if (!recenter && frame !== lastFrame) {
        // A distant stop on another leg must not shrink the current ride.
        var focus = follow && m.focus && m[m.focus];
        var points = (focus ? [focus] : stops).map(function (s) { return [s.lat, s.lng]; });
        if (rider) points.push(rider);
        if (!follow && routeLayer) {
          var road = routeLayer.getBounds();
          points.push(road.getNorthWest(), road.getSouthEast());
        }
        var minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
        points.forEach(function (point) {
          var projected = map.project(point, 17);
          minX = Math.min(minX, projected.x);
          maxX = Math.max(maxX, projected.x);
          minY = Math.min(minY, projected.y);
          maxY = Math.max(maxY, projected.y);
        });
        var mid = follow ? map.project(rider, 17) : L.point((minX + maxX) / 2, (minY + maxY) / 2);
        var dx = 2 * Math.max(maxX - mid.x, mid.x - minX);
        var dy = 2 * Math.max(maxY - mid.y, mid.y - minY);
        z = Math.max(0, 17 - Math.ceil(Math.log2(Math.max(1, dx / width, dy / height))));
        at = map.unproject(mid, 17);
      }
      // Keep a nearby second pin out from under a panel when it fits at
      // this zoom. A far-away leg never forces the current one to zoom out.
      if (follow && m.focus && stops.length === 2) {
        var center = map.project(rider, z);
        var a = map.project([stops[0].lat, stops[0].lng], z);
        var b = map.project([stops[1].lat, stops[1].lng], z);
        function constrain(c, p, q, span) {
          var low = Math.max(c, p, q) - span / 2;
          var high = Math.min(c, p, q) + span / 2;
          return low <= high ? Math.max(low, Math.min(high, c)) : c;
        }
        at = map.unproject(L.point(constrain(center.x, a.x, b.x, width), constrain(center.y, a.y, b.y, height)), z);
      }
      var shift = [(inset.right - inset.left) / 2, (inset.bottom - inset.top) / 2];
      framing = true;
      try {
        map.setView(map.unproject(map.project(at, z).add(shift), z), z, { animate: false });
      } finally {
        framing = false;
      }
      lastFrame = frame;
      lastTripKey = tripKey;
      lastViewKey = viewKey;
      cameraReady = true;
    }

    function applyModel(m) {
      if (!ART && MODEL.returning && !m.returning) {
        // Rejection restores the normal delivery camera and its own controls.
        var corner = document.querySelector('.leaflet-bottom.leaflet-right');
        if (corner) corner.style.bottom = '';
        lastStops = lastFrame = '';
        cameraReady = false;
        followRider = true;
      }
      MODEL = m;
      var isDark = m.theme === 'dark';
      document.body.className = (isDark ? 'dark-attr' : '') + (ART ? ' ticket-map' : '');
      document.getElementById('route-banner').className =
        'route-banner' + (m.routeUnavailable ? ' show' : '');

      if (!map) {
        var canPan = m.pan !== false;
        var canZoom = m.zoom !== false;
        map = L.map('map', {
          zoomControl: false,
          attributionControl: false
        });
        /*
          A view, before a single layer goes on.

          A Leaflet map with no view is not "loaded", and every layer added
          before that is parked on a load event instead of attached. The first
          real view is set at the end of this function, from the rider or the
          stops -- and anything that stops that line being reached leaves the
          parked layers parked forever. The result is the worst possible
          failure: a map that draws its streets perfectly and has no rider and
          no destination on it. Opening on Davao costs nothing and means every
          layer attaches the moment it is added.
        */
        map.setView([7.1907, 125.4553], 12);
        // Attribution is a licence condition and always drawn.
        L.control.attribution({ position: 'bottomright' }).addTo(map);
        if (canZoom) {
          L.control.zoom({ position: 'bottomright' }).addTo(map);
        } else {
          map.touchZoom.disable();
          map.doubleClickZoom.disable();
          map.scrollWheelZoom.disable();
        }
        if (canPan) {
          // Panning is a rider saying "let me look over there". Nothing yanks
          // the camera back off them after that.
          map.on('dragstart', function () { followRider = false; });
        } else {
          // The page underneath owns the vertical drag; only that is given up.
          map.dragging.disable();
          map.boxZoom.disable();
          map.keyboard.disable();
        }
        // A pinch or zoom button also takes the camera out of follow mode.
        map.on('zoomstart', function () {
          if ((ART || MODEL.returning) && !framing && (MODEL.pickup || MODEL.dropoff)) followRider = false;
        });
        // Zooming regroups the shop pins; any zoom out folds a fan.
        map.on('movestart zoomstart', function () { moving = true; });
        map.on('moveend', function () {
          moving = false;
          placeCaptions();
          if (pendingFan) commitFan();
          // A pan rechecks an open fan where the camera settled (the same
          // fit check), and folds it if it no longer fits. Nothing regroups.
          else if (fan && MODEL.places) drawPlaces(MODEL);
        });
        map.on('zoomend', function () {
          var now = map.getZoom();
          if (fan && lastZoom != null && now < lastZoom) fan = null;
          lastZoom = now;
          if (MODEL.places) drawPlaces(MODEL);
        });
        // A smaller map (a rotated phone) rechecks an open fan.
        map.on('resize', function () {
          if ((ART || MODEL.returning) && (MODEL.pickup || MODEL.dropoff)) applyModel(MODEL);
          else if (MODEL.places) drawPlaces(MODEL);
        });
        // A tap on the map itself (not a pin) folds a fan.
        map.on('click', function () {
          if (!fan) return;
          fan = null;
          if (MODEL.places) drawPlaces(MODEL);
        });
      }

      var url = isDark ? DARK_TILES : LIGHT_TILES;
      var attr = isDark
        ? '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>'
        : '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';
      if (url !== lastTileUrl) {
        if (tileLayer) map.removeLayer(tileLayer);
        tileLayer = L.tileLayer(url, {
          maxZoom: 19,
          attribution: attr
        }).addTo(map);
        lastTileUrl = url;
      }

      document.documentElement.style.setProperty(
        '--safe-top',
        (typeof m.safeTop === 'number' && m.safeTop > 0 ? Math.round(m.safeTop) : 0) + 'px'
      );
      document.documentElement.style.setProperty(
        '--chrome-left',
        (typeof m.chromeLeft === 'number' && m.chromeLeft > 10 ? Math.round(m.chromeLeft) : 10) + 'px'
      );

      var chip = document.getElementById('nav-chip');
      var kicker = document.getElementById('nav-kicker');
      var line = document.getElementById('nav-line');
      if (m.navTitle) {
        kicker.textContent = m.navTitle;
        line.innerHTML = renderNavSummary(m.navSummary);
        chip.className = 'nav-chip show';
      } else {
        chip.className = 'nav-chip';
      }

      if (routeLayer) map.removeLayer(routeLayer);
      routeLayer = null;
      if (m.routeCoordinates && m.routeCoordinates.length >= 2) {
        // GeoJSON is [lon, lat]; Leaflet latLng expects [lat, lon].
        var latlngs = m.routeCoordinates.map(function (c) {
          return [c[1], c[0]];
        });
        routeLayer = L.featureGroup([
          L.polyline(latlngs, {
            color: '#1a1a1a',
            weight: ART ? 10 : 8,
            opacity: 0.9,
            lineJoin: 'round',
            lineCap: 'round'
          }),
          L.polyline(latlngs, {
            color: m.routeColor || '#FFDE58',
            weight: ART ? 6 : 4,
            opacity: 1,
            lineJoin: 'round',
            lineCap: 'round'
          })
        ]).addTo(map);
      }

      if (accuracyCircle) {
        map.removeLayer(accuracyCircle);
        accuracyCircle = null;
      }
      if (m.rider && !m.riderStale && m.riderAccuracy && m.riderAccuracy > 0) {
        accuracyCircle = L.circle([m.rider.lat, m.rider.lng], {
          radius: Math.min(m.riderAccuracy, 80),
          color: '#FFDE58',
          weight: 1,
          fillColor: '#FFDE58',
          fillOpacity: 0.12
        }).addTo(map);
      }

      clearMarkers();
      fixedBoxes = [];
      var bounds = [];
      function stopKind(role, fallback) {
        var raw = role === 'pickup' ? m.pickupKind : m.dropoffKind;
        if (raw === 'office') return 'office';
        if (raw === 'client') return 'client';
        if (raw === 'shop') return 'shop-stop';
        return fallback;
      }
      function stopLetter(kind, fallback) {
        if (kind === 'office') return 'GO';
        if (kind === 'client') return 'C';
        if (kind === 'shop-stop' || kind === 'pickup') return 'S';
        return fallback;
      }
      if (m.pickup) {
        var pickupKind = stopKind('pickup', 'pickup');
        var p = L.marker([m.pickup.lat, m.pickup.lng], {
          icon: pinIcon(pickupKind, stopLetter(pickupKind, 'P'), m.focus === 'pickup', m.pickupLabel || 'Shop'),
          title: m.pickupLabel || 'Shop',
          zIndexOffset: m.focus === 'pickup' ? 600 : 200
        }).addTo(map);
        markers.push(p);
        bounds.push([m.pickup.lat, m.pickup.lng]);
        var pickupSize = (m.stopSizes && m.stopSizes.pickup) || [34, 48, -21];
        fixedBoxes.push({ ids: [], lat: m.pickup.lat, lng: m.pickup.lng, w: pickupSize[0], h: pickupSize[1], dy: pickupSize[2] });
      }
      if (m.dropoff) {
        var dropKind = stopKind('dropoff', 'dropoff');
        var d = L.marker([m.dropoff.lat, m.dropoff.lng], {
          icon: pinIcon(dropKind, stopLetter(dropKind, 'D'), m.focus === 'dropoff', m.dropoffLabel || 'Client'),
          title: m.dropoffLabel || 'Client',
          zIndexOffset: m.focus === 'dropoff' ? 600 : 200
        }).addTo(map);
        markers.push(d);
        bounds.push([m.dropoff.lat, m.dropoff.lng]);
        var dropoffSize = (m.stopSizes && m.stopSizes.dropoff) || [34, 48, -21];
        fixedBoxes.push({ ids: [], lat: m.dropoff.lat, lng: m.dropoff.lng, w: dropoffSize[0], h: dropoffSize[1], dy: dropoffSize[2] });
      }
      if (m.rider) {
        var r = L.marker([m.rider.lat, m.rider.lng], {
          icon: pinIcon('rider', ''),
          title: m.riderStale ? 'Your last known position' : 'You',
          zIndexOffset: 800
        }).addTo(map);
        markers.push(r);
        bounds.push([m.rider.lat, m.rider.lng]);
        fixedBoxes.push({ ids: [], lat: m.rider.lat, lng: m.rider.lng, w: 28, h: 28, dy: 0 });
      }

      var places = m.places || [];
      for (var i = 0; i < places.length; i++) {
        if (placed(places[i])) bounds.push([places[i].lat, places[i].lng]);
      }
      // Shop pins are keyed: only the ones that changed are redrawn.
      if (m.places) drawPlaces(m);
      else { fan = null; pendingFan = null; clearPlaceMarkers(); }

      var padTop = typeof m.safeTop === 'number' && m.safeTop > 0 ? m.safeTop : 0;
      var padBottom = typeof m.safeBottom === 'number' && m.safeBottom > 0 ? m.safeBottom : 0;
      // Centre a point in the strip of map the host's panels leave visible.
      function centreInView(latlng, zoom) {
        var shift = (padBottom - padTop) / 2;
        // A pending idle zoom can finish over an incoming offer and undo
        // its measured frame. Keep host camera moves synchronous in preview.
        var target = shift ? map.unproject(map.project(latlng, zoom).add([0, shift]), zoom) : latlng;
        map.setView(target, zoom, ART ? { animate: false } : undefined);
      }
      var fitPadding = { paddingTopLeft: [36, 36 + padTop], paddingBottomRight: [36, 36 + padBottom] };

      var viewKey = m.view && isFinite(m.view.lat) && isFinite(m.view.lng)
        ? m.view.lat + ',' + m.view.lng + ',' + (m.view.zoom || 15)
        : '';
      var tripKey = (m.pickup ? m.pickup.lat + ',' + m.pickup.lng : '')
        + '|' + (m.dropoff ? m.dropoff.lat + ',' + m.dropoff.lng : '')
        + '|' + ((m.routeCoordinates && m.routeCoordinates.length) || 0);
      var shouldFitTrip = Boolean(m.pickup || m.dropoff || routeLayer) && tripKey !== lastTripKey;
      var hasRider = Boolean(m.rider) && isFinite(m.rider.lat) && isFinite(m.rider.lng);
      if (ART || m.returning) {
        var inset = measuredInsets(m, padTop, padBottom);
        if (m.view && m.view.request) viewKey += ':' + m.view.request;
        if (m.pickup || m.dropoff) {
          frameStops(m, inset, viewKey, tripKey, hasRider);
          placeCaptions();
          return;
        }
        lastStops = lastFrame = '';
      }
      if (viewKey && viewKey !== lastViewKey) {
        centreInView([m.view.lat, m.view.lng], m.view.zoom || 15);
        lastViewKey = viewKey;
        cameraReady = true;
      } else if (hasRider && followRider) {
        /*
          The rider is the centre of their own map.

          Fitting the two stops instead put the rider wherever the geometry
          left them — often off the bottom of a card that is only tall enough
          for one thing. The camera sits on them and stays there as they move.

          The opening zoom still frames the stop they are riding to: mirroring
          that stop across the rider gives a box the rider is genuinely in the
          middle of, so nothing is cut off by the centring itself.
        */
        var zoom;
        if (cameraReady) {
          zoom = map.getZoom();
        } else {
          var stop = m.focus === 'pickup' ? m.pickup : (m.dropoff || m.pickup);
          if (stop) {
            var mirrored = L.latLngBounds([
              [stop.lat, stop.lng],
              [2 * m.rider.lat - stop.lat, 2 * m.rider.lng - stop.lng]
            ]).pad(0.25);
            zoom = Math.min(map.getBoundsZoom(mirrored, false, L.point(0, padTop + padBottom)), 17);
          } else {
            zoom = RIDER_ZOOM;
          }
        }
        centreInView([m.rider.lat, m.rider.lng], zoom);
        lastTripKey = tripKey;
        cameraReady = true;
      } else if (!cameraReady || shouldFitTrip) {
        if (routeLayer) {
          try { map.fitBounds(routeLayer.getBounds().pad(0.15), fitPadding); }
          catch (e) { /* keep previous view */ }
        } else if (bounds.length >= 2) {
          map.fitBounds(bounds, fitPadding);
        } else if (bounds.length === 1) {
          map.setView(bounds[0], 15);
        } else {
          // Davao City centre fallback so an empty model still shows a map.
          map.setView([7.1907, 125.4553], 12);
        }
        lastTripKey = tripKey;
        cameraReady = true;
      }
    }

    applyModel(MODEL);

    // Host can push updates without full HTML reload.
    document.addEventListener('message', function (e) {
      try { applyModel(JSON.parse(e.data)); } catch (err) {}
    });
    window.addEventListener('message', function (e) {
      try { applyModel(JSON.parse(e.data)); } catch (err) {}
    });
  </script>
</body>
</html>`;
}
