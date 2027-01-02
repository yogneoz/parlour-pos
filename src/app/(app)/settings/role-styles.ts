import type { UserRole } from "@/lib/permissions";

// Shared role colours and option order for the role pickers and matrix.
export const ROLE_OPTIONS = ["CASHIER", "SUPERVISOR", "MANAGER", "ADMIN"] as const;

export const ROLE_BADGE: Record<UserRole, string> = {
  ADMIN: "bg-indigo-600 text-white",
  MANAGER: "bg-blue-600 text-white",
  SUPERVISOR: "bg-emerald-600 text-white",
  CASHIER: "bg-rose-600 text-white",
};
