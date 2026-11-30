/**
 * The first two sign-up steps' rules: About you and Your motorcycle.
 *
 * Who the rider is decides what is asked. Someone new gives a name, mobile,
 * email and password; someone whose GRIDGO sign-in already exists (Google, or
 * an account that never applied) gives only what the application lacks; and a
 * rider who has already applied and stepped back edits what they sent.
 */

import type { RiderEnrollment } from "@/lib/api";
import { licenseExpiryProblem } from "@/lib/riderOnboarding";
import { passwordLengthProblem } from "@/lib/signup";
import type { ApplyDraft } from "@/store/riderApply";

/** `new`: no sign-in yet. `identity`: signed in, never applied. `enrolled`: applied. */
export type ApplicantMode = "new" | "identity" | "enrolled";

export type AboutField = "name" | "phone" | "email" | "password";
export type VehicleField = "plateNumber" | "licenseNumber" | "licenseExpiry";

function isPhoneish(value: string): boolean {
  const compact = value.replaceAll(/[\s()-]/g, "");
  return /^0?9\d{9}$/.test(compact) || /^\+?639\d{9}$/.test(compact);
}

function isEmailish(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}

export function aboutProblems(
  draft: ApplyDraft,
  password: string,
  mode: ApplicantMode,
): Partial<Record<AboutField, string>> {
  const problems: Partial<Record<AboutField, string>> = {};
  if (mode !== "identity" && !draft.name.trim()) problems.name = "Enter your full name.";
  if (!isPhoneish(draft.phone)) problems.phone = "Enter a mobile number like 0917 123 4567.";
  if (mode === "new") {
    if (!isEmailish(draft.email)) problems.email = "Enter your email, like you@gmail.com.";
    const short = passwordLengthProblem(password);
    if (short) problems.password = short;
  }
  return problems;
}

export function vehicleProblems(
  draft: ApplyDraft,
  now: Date = new Date(),
): Partial<Record<VehicleField, string>> {
  const problems: Partial<Record<VehicleField, string>> = {};
  if (!draft.plateNumber.trim()) problems.plateNumber = "Enter the plate number.";
  if (!draft.licenseNumber.trim()) problems.licenseNumber = "Enter your driver's license number.";
  const expiry = licenseExpiryProblem(draft.licenseExpiry, now);
  if (expiry) problems.licenseExpiry = expiry;
  return problems;
}

/**
 * The API knows motorcycles, not scooters: under the law a scooter is a
 * motorcycle, so both choices file as `motorcycle`. The rider's own choice is
 * kept on the phone for the screens.
 */
export const API_VEHICLE_TYPE = "motorcycle";

/** Draft → exactly the body `POST /auth/clerk/enroll/rider` takes. */
export function enrollProfile(draft: ApplyDraft): RiderEnrollment["profile"] {
  return {
    phone: draft.phone.trim(),
    vehicleType: API_VEHICLE_TYPE,
    plateNumber: draft.plateNumber.trim(),
    licenseNumber: draft.licenseNumber.trim(),
  };
}
