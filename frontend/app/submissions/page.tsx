import { SubmissionList } from "./_components/SubmissionList";

/** `?coach=` comes from "Send a clip" on a coach's profile. */
export default async function SubmissionsPage({ searchParams }: { searchParams: Promise<{ coach?: string | string[] }> }) {
  const { coach } = await searchParams;
  return <main className="mx-auto w-full max-w-screen-2xl px-4 py-8 sm:px-8"><SubmissionList initialCoachId={typeof coach === "string" ? coach : undefined} /></main>;
}