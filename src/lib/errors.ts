import { Prisma } from "@prisma/client";

/** Turn an error into a short message that is safe to show in a form. */
export function friendlyError(err: unknown, fallback = "Could not save. Please try again."): string {
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === "P2002") return "That value is already in use. Use a different one.";
    if (err.code === "P2025") return "The record was not found. It may have been changed already.";
    return fallback;
  }
  if (err instanceof Error && err.message) return err.message;
  return fallback;
}
