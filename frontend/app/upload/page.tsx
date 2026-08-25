import { MediaUploader } from "./_components/MediaUploader";

export default function UploadPage() {
  return (
    <main className="mx-auto max-w-md space-y-6 p-8">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold">Upload a clip</h1>
        <p className="text-sm text-gray-600">
          Keep it short — 30 to 60 seconds of the movement you want reviewed.
        </p>
      </div>
      <MediaUploader />
    </main>
  );
}
