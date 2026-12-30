import { PersonProfile } from "../_components/PersonProfile";

export default async function PersonPage({ params }: { params: Promise<{ personId: string }> }) {
  const { personId } = await params;
  // Keyed, so going from one person to another starts on their first clips.
  return <main><PersonProfile key={personId} personId={personId} /></main>;
}
