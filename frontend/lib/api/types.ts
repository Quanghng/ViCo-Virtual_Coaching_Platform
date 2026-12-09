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

export type SubmissionStatus = "DRAFT" | MediaAssetStatus | "REVIEWED";

export interface PlaybackTicket {
  asset_id: string;
  playlist_url: string;
  thumbnail_url: string | null;
  segment_url_template: string;
  expires_in: number;
}

export interface Submission {
  id: string;
  client_id: string;
  trainer_id: string;
  conversation_id: string;
  title: string;
  status: SubmissionStatus;
  created_at: string;
  updated_at: string;
  media_asset: MediaAsset | null;
}

export interface SubmissionCreate {
  trainer_id: string;
  title: string;
}

export interface ReviewAnnotation {
  id: string;
  timestamp_seconds: number;
  content: string;
  created_at: string;
}

export interface Review {
  id: string;
  submission_id: string;
  trainer_id: string;
  feedback: string;
  annotations: ReviewAnnotation[];
  created_at: string;
  updated_at: string;
}

export interface ReviewAnnotationCreate {
  timestamp_seconds: number;
  content: string;
}

export interface ReviewCreate {
  submission_id: string;
  feedback: string;
  annotations: ReviewAnnotationCreate[];
}

export type MediaFailureReason =
  | "DURATION_EXCEEDED"
  | "SOURCE_NOT_FOUND"
  | "INVALID_KEY"
  | "PROBE_FAILED"
  | "UNSUPPORTED_CODEC"
  | "TRANSCODE_FAILED"
  | "ARTIFACT_UPLOAD_FAILED"
  | "RETRIES_EXHAUSTED";

/** Mirrors the backend `MediaUpdatedData` Pydantic schema. */
export interface MediaUpdatedData {
  asset_id: string;
  status: MediaAssetStatus;
  playback_key: string | null;
  thumbnail_key: string | null;
  duration_seconds: number | null;
  failure_reason: MediaFailureReason | null;
}

/** Mirrors the backend `ClientEvent` Pydantic schema. */
export interface ClientEvent {
  type: "media_updated";
  version: number;
  occurred_at: string;
  data: MediaUpdatedData;
}

/** Mirrors the backend `RealtimeTicket` Pydantic schema. */
export interface RealtimeTicket {
  ticket: string;
  expires_in: number;
}
