import { createContext, useContext } from "react";
import type { User } from "@/lib/api";

// The root passes a boolean only. No route, preference, build or review flag
// can enable the trial, and an isolated screen uses the ordinary design.
export const DesignPreview = createContext(false);

export function riderPreview(user: User | null): boolean {
  return Boolean(user?.id && user.role === "rider" &&
    (user.accountStatus == null || user.accountStatus === "active") &&
    user.designPreview?.enabled === true);
}

export function useDesignPreview() {
  return useContext(DesignPreview);
}
