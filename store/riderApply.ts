import AsyncStorage from "@react-native-async-storage/async-storage";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import * as api from "@/lib/api";
import { starterStanding } from "@/lib/riderStarter";
import { useSession } from "@/store/session";
import {
  applyScreenFor,
  isRiderDocumentKind,
  type CommissionFree,
  type RiderApplication,
  type RiderDocumentKind,
} from "@/lib/riderOnboarding";

/**
 * The rider's application, from the first field to Operations' answer.
 *
 * Two halves. The **draft** is what the rider has typed and is kept on the
 * phone, so a closed app reopens on the same step with the same answers — but
 * never the password, which lives in memory only. The **application** is the
 * server's: documents, review state and consent wording from
 * `GET /auth/me/rider`, re-read whenever a screen needs it and never persisted.
 */

export type VehicleChoice = "motorcycle" | "scooter";

export type ApplyDraft = {
  name: string;
  email: string;
  phone: string;
  vehicle: VehicleChoice;
  plateNumber: string;
  licenseNumber: string;
  /** As typed: "Mar 14, 2030". Parsed by `parseLicenseExpiry`. */
  licenseExpiry: string;
  /** The motorcycle photo's short description. */
  description: string;
};

export const EMPTY_APPLY_DRAFT: ApplyDraft = {
  name: "",
  email: "",
  phone: "",
  vehicle: "motorcycle",
  plateNumber: "",
  licenseNumber: "",
  licenseExpiry: "",
  description: "",
};

/** A picked file's local preview, held in memory only (the camera cache can be reclaimed). */
export type DocumentPreview = { uri: string | null; pdf: boolean };

export type AskedDocument = { kind: RiderDocumentKind; reason: string };

type LoadStatus = "idle" | "loading" | "ready" | "failed";

/**
 * Whether a signed-in account may keep the draft on this phone. Its own draft,
 * yes; an anonymous one only when it was typed with this account's email —
 * the person who just opened their account on step 2. Anything else is
 * someone else's details and is cleared before this account sees it.
 */
export function keepsDraft(
  draftOwner: string | null,
  draftEmail: string,
  user: { id: string; email: string },
): boolean {
  if (draftOwner !== null) return draftOwner === user.id;
  const typed = draftEmail.trim().toLowerCase();
  return typed === "" ? false : typed === user.email.trim().toLowerCase();
}

type RiderApplyState = {
  draft: ApplyDraft;
  /** The account the draft belongs to; null while it is still anonymous. */
  draftOwner: string | null;
  /** Keep the draft for this account, or clear it if it is someone else's. */
  claimDraft: (user: { id: string; email: string }) => void;
  /** Memory only. */
  password: string;
  passwordError: string | null;
  application: RiderApplication | null;
  /** Whose application `application` is, so a sign-in never sees the last rider's. */
  applicationOwner: string | null;
  status: LoadStatus;
  /**
   * What Operations asked to be re-uploaded, with the reasons. A replaced
   * document's row retires with its reason, so the phone remembers the ask to
   * keep the card on screen as "replaced" until the rider sends again.
   */
  asked: AskedDocument[];
  perk: CommissionFree | null;
  previews: Partial<Record<RiderDocumentKind, DocumentPreview>>;
  setPreview: (kind: RiderDocumentKind, preview: DocumentPreview) => void;
  /**
   * Accounts this phone has watched wait on Operations. Only they get the
   * "You're approved" screen — a rider approved long before this release
   * never applied through it and must not be greeted as new.
   */
  awaitingApproval: Record<string, true>;
  patchDraft: (next: Partial<ApplyDraft>) => void;
  setPassword: (password: string) => void;
  load: (userId: string) => Promise<RiderApplication | null>;
  loadPerk: () => Promise<void>;
  /** The rider has seen Approved and gone online. */
  finishApproval: (userId: string) => void;
  /** Sign-out: nothing of this account stays in memory. */
  reset: () => void;
};

export const RIDER_APPLY_STORAGE_KEY = "gridgo.riderApply.v1";

function rememberAsked(previous: AskedDocument[], application: RiderApplication): AskedDocument[] {
  if (application.riderVerification?.status !== "needs_reupload") return [];
  const next = [...previous];
  for (const document of application.documents) {
    if (!document.reuploadReason || !isRiderDocumentKind(document.kind)) continue;
    const at = next.findIndex((item) => item.kind === document.kind);
    const entry = { kind: document.kind, reason: document.reuploadReason };
    if (at >= 0) next[at] = entry;
    else next.push(entry);
  }
  return next;
}

export const useRiderApply = create<RiderApplyState>()(
  persist(
    (set, get) => ({
      draft: EMPTY_APPLY_DRAFT,
      draftOwner: null,
      claimDraft: (user) => {
        const { draftOwner, draft } = get();
        if (draftOwner === user.id) return;
        set(keepsDraft(draftOwner, draft.email, user)
          ? { draftOwner: user.id }
          : { draftOwner: user.id, draft: EMPTY_APPLY_DRAFT, password: "", passwordError: null, previews: {} });
      },
      password: "",
      passwordError: null,
      application: null,
      applicationOwner: null,
      status: "idle",
      asked: [],
      perk: null,
      previews: {},
      setPreview: (kind, preview) => set((state) => ({ previews: { ...state.previews, [kind]: preview } })),
      awaitingApproval: {},
      patchDraft: (next) => set((state) => ({ draft: { ...state.draft, ...next } })),
      setPassword: (password) => set({ password, passwordError: null }),
      load: async (userId) => {
        const sameOwner = get().applicationOwner === userId;
        set({
          status: "loading",
          ...(sameOwner ? {} : { application: null, asked: [], perk: null, previews: {}, applicationOwner: userId }),
        });
        try {
          const application = await api.getRiderApplication();
          if (get().applicationOwner !== userId) return null;
          const waiting = applyScreenFor(application) !== null || starterStanding(application) !== null;
          const user = useSession.getState().user;
          // A pending read can arrive after approval and would queue the welcome again.
          if (waiting && user?.id === userId && user.verificationStatus === "approved") {
            set({ status: "ready" });
            return null;
          }
          set((state) => ({
            application,
            status: "ready",
            asked: rememberAsked(state.asked, application),
            awaitingApproval: waiting && !state.awaitingApproval[userId]
              ? { ...state.awaitingApproval, [userId]: true }
              : state.awaitingApproval,
          }));
          return application;
        } catch {
          if (get().applicationOwner === userId) set({ status: "failed" });
          return null;
        }
      },
      loadPerk: async () => {
        try {
          const perk = await api.getRiderCommissionFree();
          set({ perk });
        } catch {
          // An API without the period, or one that will not answer: say nothing.
          set({ perk: null });
        }
      },
      finishApproval: (userId) =>
        set((state) => {
          const awaitingApproval = { ...state.awaitingApproval };
          delete awaitingApproval[userId];
          return { awaitingApproval };
        }),
      reset: () =>
        set({
          draft: EMPTY_APPLY_DRAFT,
          draftOwner: null,
          password: "",
          passwordError: null,
          application: null,
          applicationOwner: null,
          status: "idle",
          asked: [],
          perk: null,
          previews: {},
        }),
    }),
    {
      name: RIDER_APPLY_STORAGE_KEY,
      storage: createJSONStorage(() => AsyncStorage),
      partialize: (state) => ({
        draft: state.draft,
        draftOwner: state.draftOwner,
        awaitingApproval: state.awaitingApproval,
      }),
    },
  ),
);
