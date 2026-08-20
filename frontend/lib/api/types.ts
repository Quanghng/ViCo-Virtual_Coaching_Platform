export type UserRole = "CLIENT" | "TRAINER" | "ADMIN";

/** Mirrors the backend `UserRead` Pydantic schema. */
export interface User {
  id: string;
  email: string;
  full_name: string | null;
  role: UserRole;
  is_active: boolean;
}
