import { MediaUploader } from "./_components/MediaUploader";

export default function UploadPage() {
  return (
    <main className="mx-auto w-full max-w-md space-y-6 px-4 py-8">
      <div className="space-y-1">
        <h1>Upload a clip</h1>
        <p className="text-sm text-muted">
          Keep it short — 30 to 60 seconds of the movement you want reviewed.
        </p>
      </div>
      <MediaUploader />
    </main>
  );
}
