import { notFound } from "next/navigation";
import { loadKeywordMetadata, renderTrendDetail } from "../../detail-view";
import { validKeywordId } from "@/lib/keyword-url";

export const dynamic = "force-dynamic";
function parseId(value: string) {
  if (!/^[1-9]\d*$/.test(value) || !validKeywordId(Number(value))) notFound();
  return Number(value);
}
export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const id = parseId((await params).id);
  return loadKeywordMetadata("", id);
}
export default async function TrendIdPage({ params }: { params: Promise<{ id: string }> }) {
  return renderTrendDetail("", parseId((await params).id));
}
