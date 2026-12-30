import { Clip } from "../_components/Clip";

export default async function ClipPage({ params }: { params: Promise<{ submissionId: string }> }) {
  const { submissionId } = await params;
  return <main className="mx-auto w-full max-w-4xl px-4 py-8 sm:px-8"><Clip key={submissionId} submissionId={submissionId} /></main>;
}
