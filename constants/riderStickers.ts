// Rider artwork from the coded design (art.js and art-apps.js).
// Tab fill, shade and outline follow the active tab and device theme.
export const riderStickers = {
  "n-map": [36, `<g fill="none" stroke="var(--te)" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
      <path d="m3 14 9-4 12 4 9-4v18l-9 4-12-4-9 4Z" fill="var(--tf)"/>
      <path d="m12 10 12 4v18l-12-4Z" fill="var(--ts)"/>
      <path d="M18 24q-9-8-9-12.5a9 9 0 1 1 18 0Q27 16 18 24Z" fill="var(--tf)"/>
      <circle cx="18" cy="11.5" r="3.4" fill="#fff"/></g>`],
  "n-inbox": [36, `<g fill="none" stroke="var(--te)" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
      <path d="m3 20 5-12q.5-1 2-1h16q1.5 0 2 1l5 12v5H3Z" fill="var(--ts)"/>
      <path d="M15 3h6v7h4l-7 7-7-7h4Z" fill="var(--tf)"/>
      <path d="M3 20h9q1 5 6 5t6-5h9v7q0 4-4 4H7q-4 0-4-4Z" fill="var(--tf)"/></g>`],
  "n-wallet": [36, `<g fill="none" stroke="var(--te)" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
      <g transform="rotate(-7 18 18)">
        <rect x="4" y="8" width="26" height="20" rx="4" fill="#fff"/>
        <path d="M8 13 24 4l5 10Z" fill="var(--ts)"/>
        <path d="M4 11q1 3 5 3h21v14q0 3-3 3H8q-4 0-4-4Z" fill="var(--tf)"/>
        <path d="M32 18.5h-8a4 4 0 0 0 0 8h8Z" fill="#fff"/>
        <path d="M25 22.5h.1" stroke-width="3"/>
      </g></g>`],
  "n-account": [36, `<g fill="none" stroke="var(--te)" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
      <path d="M5 31q0-9 13-9t13 9Z" fill="var(--ts)"/>
      <path d="M5 16Q5 3 18 3t13 13v5q0 3-3 3H8q-3 0-3-3Z" fill="var(--tf)"/>
      <path d="M8.5 16q0-3 3-3h13q3 0 3 3 0 10-9.5 10T8.5 16Z" fill="#fff"/>
      <path d="M14.5 17v1m7-1v1m-6 3q2.5 2 5 0" stroke-width="1.9"/>
      <path d="M12 9q1-2 4-2" stroke="#fff" stroke-width="2.2"/></g>`],
  "h-chat": [44, `<g fill="#fff" stroke="#1A1A1A" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
      <path d="M16 18q0-6 7-6h10q8 0 8 8v8q0 5-5 6l1 7-8-6h-7q-6 0-6-6Z"/>
      <path d="M3 14Q3 5 13 5h11q9 0 9 9v6q0 8-9 8h-8l-9 7 1-8q-5-2-5-8Z" fill="#FFDE58"/>
      <path d="M11 17h.1m6.9 0h.1m6.9 0h.1" stroke-width="4"/></g>`],
  "h-bell": [44, `<g fill="#fff" stroke="#1A1A1A" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
      <g transform="rotate(-12 22 22)">
        <circle cx="22" cy="34" r="5.5"/>
        <path d="M19 10V6a3 3 0 0 1 6 0v4"/>
        <path d="M8 22C8 2 36 2 36 22c0 4 4 6 4 9q0 3-4 3H8q-4 0-4-3c0-3 4-5 4-9Z" fill="#FFDE58"/>
        <path d="M14 20q1-5 5-6" fill="none" stroke="#fff" stroke-width="3.5"/>
      </g></g>`],
  "h-alljobs": [44, `<g fill="#fff" stroke="#1A1A1A" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
      <g transform="rotate(-7 22 22)">
        <rect x="7" y="6" width="30" height="34" rx="4"/>
        <rect x="14" y="3" width="16" height="9" rx="3" fill="#FFDE58"/>
        <path d="m12 20 3 3 5-6m-8 13 3 3 5-6m4-6h7m-7 10h7" fill="none"/>
      </g></g>`],
  "h-headset": [44, `<g fill="#fff" stroke="#1A1A1A" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
      <path d="M6 24v-4a16 16 0 0 1 32 0v7q0 11-14 11" fill="none" stroke="var(--ink)" stroke-width="3.5"/>
      <path d="M11 19Q3 19 3 26t8 7h2V19Zm22 0q8 0 8 7t-8 7h-2V19Z" fill="#FFDE58"/>
      <rect x="17" y="35" width="10" height="6" rx="3"/></g>`],
  "h-camera": [44, `<g fill="#fff" stroke="#1A1A1A" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
      <g transform="rotate(-7 22 22)">
        <path d="M3 17q0-5 5-5h5l3-6h12l3 6h5q5 0 5 5v16q0 5-5 5H8q-5 0-5-5Z" fill="#FFDE58"/>
        <circle cx="22" cy="24" r="9.5"/>
        <path d="M17.5 24q0-4 4-4.5M34 17h1" fill="none"/>
      </g></g>`],
  "h-navigate": [44, `<g fill="#fff" stroke="#1A1A1A" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
      <path d="M37 4q4-2 3 2L26 39q-1 3-3 0l-5-13-13-5q-3-1 0-3Z" fill="#FFDE58"/>
      <path d="M18 26 32 13" fill="none"/></g>`],
  "h-call": [44, `<g fill="#fff" stroke="#1A1A1A" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
      <path d="M5 8 11 4q3-2 5 2l4 8q1 2-1 4l-4 3q3 6 9 9l4-5q1-2 4 0l8 5q2 1 0 5l-4 4q-3 3-9 1Q9 33 4 16 2 11 5 8Z" fill="#FFDE58"/>
      <path d="M27 11q6 1 7 7M28 4q11 2 13 13" fill="none" stroke="var(--ink)" stroke-width="3"/></g>`],
  "h-details": [44, `<g fill="#fff" stroke="#1A1A1A" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
      <g transform="rotate(7 22 22)">
        <path d="M11 4h15l10 10v22q0 4-4 4H11q-4 0-4-4V8q0-4 4-4Z"/>
        <path d="M26 4v7q0 3 3 3h7Z" fill="#FFDE58"/>
        <path d="M14 14h5m-5 7h15m-15 6h15m-15 6h9"/>
      </g></g>`],
  "store": [44, `<g fill="#fff" stroke="#1A1A1A" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M8 20v18h28V20"/><path d="M8 6h28l5 12q0 5-5 5-4 0-5-4-1 4-5 4-3 0-4-4-1 4-4 4-4 0-5-4-1 4-5 4-5 0-5-5Z" fill="#FFDE58"/><path d="M18 38V28h8v10"/></g>`],
  "pin": [44, `<g fill="#fff" stroke="#1A1A1A" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M22 41C16 34 7 25 7 17a15 15 0 0 1 30 0c0 8-9 17-15 24Z" fill="#FFDE58" /> <circle cx="22" cy="17" r="6" /></g>`],
  "scooter": [44, `<g fill="#fff" stroke="#1A1A1A" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="34" r="6"/><circle cx="34" cy="34" r="6"/><path d="M5 27q1-9 9-9h6l3 9h6l-2-15h-5" fill="none"/><path d="M6 28q1-9 8-9h6l3 10h7q1-7 7-7l3 6-3 6H17q-1-6-6-6Z" fill="#FFDE58"/><rect x="4" y="8" width="13" height="11" rx="2"/></g>`],
  "clock": [44, `<g fill="#fff" stroke="#1A1A1A" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><g transform="rotate(-8 22 22)"> <circle cx="22" cy="22" r="19" fill="#FFDE58" /> <circle cx="22" cy="22" r="14" /> <path d="M22 13v9l7 4" stroke-width="3.5" fill="none" /> <circle cx="22" cy="22" r="1.5" fill="#1A1A1A" /> </g></g>`],
  "document": [44, `<g fill="#fff" stroke="#1A1A1A" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="5" width="28" height="34" rx="3" fill="#FFDE58" transform="rotate(-10 20 22)" /> <path d="M13 4h17l9 9v24q0 3-3 3H13q-3 0-3-3V7q0-3 3-3Z" /> <path d="M29 4v10h10" fill="#FFDE58" /> <path d="M16 20h16M16 26h12M16 32h7" /></g>`],
  "wallet": [44, `<g fill="#fff" stroke="#1A1A1A" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><g transform="rotate(-7 22 22)"> <rect x="3" y="10" width="35" height="27" rx="5" /> <path d="m8 15 22-12 6 13" fill="#FFDE58" /> <path d="M3 14q1 3 6 3h28v19q0 3-4 3H8q-5 0-5-5Z" fill="#FFDE58" /> <path d="M41 22H30a5 5 0 0 0 0 10h11Z" /> <circle cx="31" cy="27" r="0.8" fill="#1A1A1A" /> </g></g>`],
  "id": [44, `<g fill="#fff" stroke="#1A1A1A" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><g transform="rotate(7 22 22)"> <rect x="2" y="8" width="40" height="28" rx="4" /> <path d="M7 30q0-8 8-8t8 8Z" fill="#FFDE58" /> <circle cx="15" cy="18" r="5" fill="#FFDE58" /> <path d="M28 18h8m-8 6h6" /> </g></g>`],
  "priorities": [44, `<g fill="#fff" stroke="#1A1A1A" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M5 14h34M5 30h34" stroke="var(--ink)" stroke-width="4" /> <circle cx="15" cy="14" r="7" fill="#FFDE58" /> <circle cx="30" cy="30" r="7" /></g>`],
  "shield": [44, `<g fill="#fff" stroke="#1A1A1A" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M22 3q7 6 17 6c0 19-6 26-17 32C11 35 5 28 5 9q10 0 17-6Z" fill="#FFDE58" /> <path d="m14 21 6 6 10-12" stroke-width="4" fill="none" /></g>`],
  "cash": [44, `<g fill="#fff" stroke="#1A1A1A" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="10" width="38" height="24" rx="4" fill="#FFDE58"/><circle cx="22" cy="22" r="6"/><path d="M10 22h.1m23.900 0h.1" stroke-width="4"/></g>`],
  "done": [44, `<g fill="#fff" stroke="#1A1A1A" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><g transform="rotate(-7 22 22)"><path d="M9 4h26q5 0 5 5v19L28 40H9q-5 0-5-5V9q0-5 5-5Z" fill="#FFDE58"/><path d="M28 40v-6q0-6 6-6h6Z"/><path d="m13 21 7 7 12-15" fill="none" stroke-width="4.500"/></g></g>`],
  "photo": [44, `<g fill="#fff" stroke="#1A1A1A" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><g transform="rotate(-6 22 22)"> <rect x="4" y="4" width="36" height="36" rx="3" /> <circle cx="29" cy="14" r="4" fill="#FFDE58" /> <path d="m9 26 8-10 9 10 5-5 4 6v5H9Z" fill="#FFDE58" /> </g></g>`],
  "phone": [44, `<g fill="#fff" stroke="#1A1A1A" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><rect x="11" y="3" width="22" height="38" rx="5" fill="#FFDE58"/><path d="M15 10h14v20H15ZM20 36h4"/></g>`],
  "signature": [44, `<g fill="#fff" stroke="#1A1A1A" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M6 4h22l7 7v26a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3Z" /> <path d="M10 12h10M10 18h7M9 33q7-18 6-5t6 2" fill="none" /> <path d="m21 31 1-8 13-13q2-2 4 0l2 2q2 2 0 4L28 29Z" fill="#FFDE58" /> <path d="m22 23 6 6m3-15 6 6" fill="none" /></g>`],
  "light": [44, `<g fill="#fff" stroke="#1A1A1A" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path stroke="var(--ink)" d="M22 2v4m0 32v4M2 22h4m32 0h4M8 8l3 3m22 22 3 3M8 36l3-3m22-22 3-3" stroke-width="3.5" /> <circle cx="22" cy="22" r="11.5" fill="#FFDE58" stroke-width="3" /> <path d="M16 20v1m12-1v1m-9 4q3 3 6 0" fill="none" /></g>`],
  "dark": [44, `<g fill="#fff" stroke="#1A1A1A" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M24 3a18.5 18.5 0 1 0 16 23Q17 29 24 3Z" fill="#FFDE58" stroke-width="3" /> <path d="m34 4 1.8 5.2L41 11l-5.2 1.8L34 18l-1.8-5.2L27 11l5.2-1.8Z" /> <path d="M10 23q3 4 6 0" fill="none" /></g>`],
} as const;

export type RiderSticker = keyof typeof riderStickers;
