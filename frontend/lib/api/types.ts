export type UserRole = "CLIENT" | "TRAINER" | "ADMIN";

/** Mirrors the backend `UserRead` Pydantic schema. */
export interface User {
  id: string;
  email: string;
  full_name: string | null;
  role: UserRole;
  is_active: boolean;
}

export type MediaAssetStatus =
  | "PENDING"
  | "UPLOADED"
  | "TRANSCODING"
  | "READY"
  | "FAILED";

/** Mirrors the backend `UploadTicket` Pydantic schema. */
export interface UploadTicket {
  asset_id: string;
  upload_url: string;
  storage_key: string;
  method: string;
  required_headers: Record<string, string>;
  expires_in: number;
}

/** Mirrors the backend `MediaAssetRead` Pydantic schema. */
export interface MediaAsset {
  id: string;
  status: MediaAssetStatus;
  mime_type: string;
  original_filename: string | null;
  size_bytes: number | null;
  created_at: string;
}
