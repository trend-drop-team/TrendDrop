import { decodeSlugParam } from "@/lib/keyword-url";

import { loadKeywordMetadata, renderTrendDetail } from "../detail-view";

export const dynamic = "force-dynamic";
export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return loadKeywordMetadata(decodeSlugParam(slug));
}
export default async function LegacyTrendPage({ params }: { params: Promise<{ slug: string }> }) {
  return renderTrendDetail(decodeSlugParam((await params).slug));
}
