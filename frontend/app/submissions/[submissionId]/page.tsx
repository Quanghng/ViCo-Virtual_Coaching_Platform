import { SubmissionDetail } from "../_components/SubmissionDetail";

export default async function SubmissionPage({ params }: { params: Promise<{ submissionId: string }> }) {
  const { submissionId } = await params;
  return <main className="mx-auto w-full max-w-screen-2xl px-4 py-4 sm:px-8"><SubmissionDetail submissionId={submissionId} /></main>;
}