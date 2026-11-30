import { keywordMetadata, renderTrendDetail } from "../detail-view";
import { fetchKeywordDetail } from "./detail";

export const dynamic = "force-dynamic";
export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return keywordMetadata((await fetchKeywordDetail(slug)).detail);
}
export default async function LegacyTrendPage({ params }: { params: Promise<{ slug: string }> }) {
  return renderTrendDetail((await params).slug);
}
