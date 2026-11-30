import { notFound } from "next/navigation";
import { keywordMetadata, renderTrendDetail } from "../../detail-view";
import { fetchKeywordDetail } from "../../[slug]/detail";
import { validKeywordId } from "@/lib/keyword-url";

export const dynamic = "force-dynamic";
function parseId(value: string) {
  if (!/^[1-9]\d*$/.test(value) || !validKeywordId(Number(value))) notFound();
  return Number(value);
}
export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const id = parseId((await params).id);
  return keywordMetadata((await fetchKeywordDetail("", id)).detail);
}
export default async function TrendIdPage({ params }: { params: Promise<{ id: string }> }) {
  return renderTrendDetail("", parseId((await params).id));
}
