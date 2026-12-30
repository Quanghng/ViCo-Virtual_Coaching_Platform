export type UserRole = "MEMBER" | "COACH" | "ADMIN";

/** Mirrors the backend `UserRead` Pydantic schema. */
export interface User {
  id: string;
  email: string;
  full_name: string | null;
  role: UserRole;
  is_active: boolean;
  /** Only for the signed-in user; null without a photo. */
  avatar_url?: string | null;
}

/** Mirrors the backend `UserAdminRead` Pydantic schema. */
export interface AdminUser extends User {
  is_approved_coach: boolean;
  is_verified_coach: boolean;
}

/** Mirrors the backend `PersonRead` Pydantic schema. */
export interface Person {
  id: string;
  full_name: string | null;
  role: "MEMBER" | "COACH";
  joined_at: string;
  level: string | null;
  goals: string | null;
  specialization: string | null;
  bio: string | null;
  is_approved: boolean;
  is_verified: boolean;
  avatar_url: string | null;
  is_following: boolean;
  /** Whether this coach gave you feedback. */
  can_thank: boolean;
  /** null until the first review. `reviews` were given by a coach or received by a member. */
  numbers: { reviews: number; people_helped: number | null; clips_posted: number | null } | null;
}

/** Mirrors the backend `ThanksRead` Pydantic schema. */
export interface Thanks {
  author_id: string;
  author_name: string | null;
  author_avatar_url: string | null;
  content: string;
  created_at: string;
}

/** Mirrors the backend `CoachRead` Pydantic schema. */
export interface Coach {
  id: string;
  full_name: string | null;
  specialization: string | null;
  bio: string | null;
  is_verified: boolean;
}

/** Mirrors the backend `CoachProfileRead` Pydantic schema. */
export interface CoachProfile extends Coach {
  is_approved: boolean;
}

export interface CoachProfileUpdate {
  full_name: string;
  specialization: string | null;
  bio: string | null;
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
  member_id: string;
  /** null until a coach picks the clip from the feed. */
  coach_id: string | null;
  member_name: string | null;
  coach_name: string | null;
  coach_is_verified: boolean;
  conversation_id: string;
  title: string;
  /** null on clips from before sport tags. */
  sport: Sport | null;
  /** Whether a feed clip is shown in the feed; null for a clip sent to one coach. */
  is_public: boolean | null;
  /** Whether the member shows the review with the public clip. */
  is_review_public: boolean;
  status: SubmissionStatus;
  created_at: string;
  updated_at: string;
  media_asset: MediaAsset | null;
}

export type Sport = "BADMINTON" | "GYM";

export interface SubmissionCreate {
  /** null posts the clip to the feed. */
  coach_id: string | null;
  title: string;
  sport: Sport;
}

/** Mirrors the backend `FeedItem` Pydantic schema. */
export interface FeedItem {
  submission_id: string;
  media_asset_id: string;
  member_id: string;
  member_name: string | null;
  member_avatar_url: string | null;
  /** null while the clip waits for a coach. */
  coach_id: string | null;
  coach_name: string | null;
  title: string;
  /** null on clips from before sport tags. */
  sport: Sport | null;
  /** false only for your own private clips, on your own profile. */
  is_public: boolean;
  /** Whether everyone can read the review. */
  is_review_public: boolean;
  status: SubmissionStatus;
  created_at: string;
  duration_seconds: number | null;
  thumbnail_url: string | null;
  helpful_count: number;
  /** Whether you voted. */
  is_helpful: boolean;
  comment_count: number;
}

/** Mirrors the backend `CommentRead` Pydantic schema. */
export interface Comment {
  id: string;
  author: {
    id: string;
    full_name: string | null;
    /** null for a coach waiting for approval, who has no public profile. */
    role: UserRole | null;
    avatar_url: string | null;
  };
  content: string;
  created_at: string;
  helpful_count: number;
  is_helpful: boolean;
  /** Always empty on a reply. */
  replies: Comment[];
}

export interface AnnotationShape {
  tool: "line" | "arrow" | "angle" | "circle" | "rectangle" | "freehand" | "text";
  /** Fractions of the video frame's width and height, 0 to 1. */
  points: [number, number][];
  text?: string | null;
}

export interface ReviewAnnotation {
  id: string;
  timestamp_seconds: number;
  content: string;
  shapes: AnnotationShape[];
  created_at: string;
}

export interface Review {
  id: string;
  submission_id: string;
  coach_id: string;
  feedback: string;
  annotations: ReviewAnnotation[];
  created_at: string;
  updated_at: string;
}

export interface ReviewAnnotationCreate {
  timestamp_seconds: number;
  content: string;
  shapes: AnnotationShape[];
}

export interface ReviewUpdate {
  feedback: string;
  annotations: ReviewAnnotationCreate[];
}

export interface ReviewCreate extends ReviewUpdate {
  submission_id: string;
}

export type MediaFailureReason =
  | "DURATION_EXCEEDED"
  | "SOURCE_NOT_FOUND"
  | "INVALID_KEY"
  | "PROBE_FAILED"
  | "UNSUPPORTED_CODEC"
  | "TRANSCODE_FAILED"
  | "ARTIFACT_UPLOAD_FAILED"
  | "RETRIES_EXHAUSTED"
  | "PROCESSING_TIMEOUT";

/** Mirrors the backend `MediaUpdatedData` Pydantic schema. */
export interface MediaUpdatedData {
  asset_id: string;
  status: MediaAssetStatus;
  duration_seconds: number | null;
  failure_reason: MediaFailureReason | null;
}

/** Mirrors the backend `MessageCreatedData` Pydantic schema (ids only). */
export interface MessageCreatedData {
  conversation_id: string;
  message_id: string;
}

/** Mirrors the backend `ClientEvent` Pydantic schema. */
export type ClientEvent =
  | { type: "media_updated"; version: number; occurred_at: string; data: MediaUpdatedData }
  | { type: "message_created"; version: number; occurred_at: string; data: MessageCreatedData };

interface MessageBase {
  id: string;
  conversation_id: string;
  sender_id: string | null;
  created_at: string;
}

/** Mirrors the backend `MessageRead` schema, discriminated on `type`. */
export type Message =
  | (MessageBase & { type: "TEXT"; content: string; media_asset_id: null; review_id: null })
  | (MessageBase & { type: "SYSTEM"; content: string | null; media_asset_id: null; review_id: null })
  | (MessageBase & { type: "MEDIA_SUBMISSION"; content: null; media_asset_id: string | null; review_id: null })
  | (MessageBase & { type: "REVIEW"; content: null; media_asset_id: null; review_id: string | null });

export type NotificationType =
  | "MESSAGE"
  | "CLIP_READY"
  | "CLIP_FAILED"
  | "CLIP_RECEIVED"
  | "CLIP_CLAIMED"
  | "CLIP_RELEASED"
  | "REVIEW_SUBMITTED"
  | "REVIEW_UPDATED"
  | "COACH_APPROVED"
  | "COACH_VERIFIED"
  | "CLIP_COMMENTED"
  | "COMMENT_REPLIED"
  | "NEW_FOLLOWER";

/** Mirrors the backend `NotificationRead` Pydantic schema. */
export interface Notification {
  id: string;
  type: NotificationType;
  actor_id: string | null;
  actor_name: string | null;
  /** null for the COACH_* types and NEW_FOLLOWER. */
  submission_id: string | null;
  submission_title: string | null;
  is_read: boolean;
  created_at: string;
}

/** Mirrors the backend `RealtimeTicket` Pydantic schema. */
export interface RealtimeTicket {
  ticket: string;
  expires_in: number;
}
