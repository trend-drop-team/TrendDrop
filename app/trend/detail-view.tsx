import type { Metadata } from "next";
import { notFound } from "next/navigation";

import AdSlot from "@/app/ad-slot";
import { ADSENSE_SLOT_DETAIL } from "@/lib/adsense";
import StaleCacheWriter from "@/app/stale-cache-writer";
import { isEchoOfKeyword, sourceLabel } from "@/lib/source-label";
import { ApiRateLimitedError } from "@/lib/api-client";
import RateLimitedNotice from "@/app/rate-limited-notice";
import ShareButton from "@/app/share-button";
import ShareCardButton from "@/app/share-card-button";
import { dateTimeLabel } from "@/lib/utils/date";
import KakaoShareButton from "@/app/kakao-share-button";
import { trendDetailJsonLd, trendPath } from "@/lib/seo";
import { SITE_NAME, siteUrl } from "@/lib/site";
import JsonLd from "@/app/json-ld";
import { pickWhyLine, newsBelowLine, splitRelated } from "@/lib/why-line";
import type { KeywordDetail } from "@/types/api/keyword";

import BackLink from "./back-link";
import NewsAge from "./news-age";
import RelatedSources from "./source-card";
import StreamingSummary from "./streaming-summary";
import "./trend.css";
import { fetchKeywordDetail } from "./[slug]/detail";
import { classifyDetailError } from "./detail-error";


/** 카톡·슬랙 미리보기는 두 줄쯤에서 잘린다 — 순위/상승률 같은 사실을 앞에 둔다. */
function shareDescription(detail: KeywordDetail): string {
  const facts = `${detail.category} · 검색 상승률 ${detail.growth} · 트렌드 점수 ${detail.score}/100`;
  const summary = detail.summary.trim();
  if (!summary) return facts;

  const chars = [...summary];
  const brief = chars.length <= 70 ? summary : `${chars.slice(0, 69).join("")}…`;
  return `${facts} — ${brief}`;
}

export function keywordMetadata(detail: KeywordDetail): Metadata {
  const title = `${detail.keyword} · ${detail.rank}위`;
  const description = shareDescription(detail);
  const url = trendPath(detail.slug, detail.keywordId);

  return {
    title,
    description,
    // 같은 키워드가 인코딩만 다른 주소로 들어와도 하나로 색인되게(#140).
    alternates: { canonical: url },
    // og:title에는 title.template이 적용되지 않아 서비스명을 직접 붙인다.
    openGraph: { type: "article", title: `${title} · ${SITE_NAME}`, description, url },
    twitter: { card: "summary_large_image", title: `${title} · ${SITE_NAME}`, description },
  };
}

/** 상세 페이지의 generateMetadata 공용 — 없는 키워드·일시 제한을 본문과 같은 기준으로 처리한다. */
export async function loadKeywordMetadata(slug: string, keywordId?: number): Promise<Metadata> {
  try {
    return keywordMetadata((await fetchKeywordDetail(slug, keywordId)).detail);
  } catch (error) {
    const kind = classifyDetailError(error);
    // 404 화면에 엉뚱한 제목·og 태그가 붙는 걸 막는다.
    if (kind === "not-found") notFound();
    // 일시 제한 안내 화면이 검색 결과에 남지 않도록 최소 메타데이터만 내고 색인을 막는다.
    // 루트 title.template이 서비스명을 한 번 더 붙이지 않게 absolute로 둔다.
    if (kind === "rate-limited") return { title: { absolute: SITE_NAME }, robots: { index: false } };
    throw error;
  }
}

function Spark({ series, days }: { series: number[]; days: string[] }) {
  const width = 320;
  const height = 120;
  const padX = 10;
  const padY = 14;
  const max = 100;
  const min = 0;
  const stepX = series.length > 1 ? (width - padX * 2) / (series.length - 1) : 0;

  const yFor = (value: number) => padY + (height - padY * 2) * (1 - (value - min) / (max - min));

  const points = series.map((value, index) => ({
    x: padX + index * stepX,
    y: yFor(value),
  }));

  const linePath = points
    .map((point, index) => `${index === 0 ? "M" : "L"}${point.x.toFixed(1)},${point.y.toFixed(1)}`)
    .join(" ");

  const floor = (height - padY).toFixed(1);
  const areaPath =
    points.length > 0
      ? `${linePath} L${points[points.length - 1].x.toFixed(1)},${floor} L${points[0].x.toFixed(1)},${floor} Z`
      : "";

  const gridValues = [75, 50, 25];
  const axisValues = [100, 50, 0];
  const last = points[points.length - 1] as { x: number; y: number } | undefined;

  return (
    <div className="td-spark">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="td-spark-svg"
        role="img"
        aria-label="최근 수집 시점별 트렌드 점수 추이 차트"
      >
        {gridValues.map((value) => (
          <line
            key={value}
            x1={padX}
            x2={width - padX}
            y1={yFor(value)}
            y2={yFor(value)}
            className="td-spark-grid"
          />
        ))}
        {axisValues.map((value) => (
          <text key={value} x={width - padX} y={yFor(value) - 3} className="td-spark-axis" textAnchor="end">
            {value}
          </text>
        ))}
        {areaPath && <path d={areaPath} className="td-spark-area" />}
        <path d={linePath} className="td-spark-line" />
        {last && <circle cx={last.x} cy={last.y} r={4} className="td-spark-dot" />}
      </svg>
      <div className="td-spark-days">
        {days.map((day, index) => {
          // "11/7 19:00"처럼 날짜가 붙은 라벨은 날짜를 윗줄로 — 한 줄로 두면 좁은 폭에서 라벨끼리 붙는다(#125)
          const [date, time] = day.includes(" ") ? day.split(" ") : [null, day];
          return (
            <span key={`${day}-${index}`}>
              {date && <small className="td-spark-date">{date}</small>}
              {time}
            </span>
          );
        })}
      </div>
    </div>
  );
}

/**
 * "왜 뜨나" 근거 목록.
 *
 * 시각이 있는 타임라인 이벤트(`trend_events`, 스펙 4.2절)가 생기면 그것을 보여주고,
 * 아직 비어 있는 동안에는 채널별 근거(`reasons`)를 보여준다. 둘을 따로 카드로 두면 같은 내용이 두 번 나온다.
 */
function WhyList({ detail }: { detail: KeywordDetail }) {
  const events = detail.timeline;

  if (events.length > 0) {
    return (
      <ol className="td-timeline">
        {events.map((event, index) => (
          <li className="td-tl-item td-tl-spread" key={`${event.detectedAt}-${index}`}>
            <span className="td-tl-marker" aria-hidden="true">
              <span className="td-tl-dot" />
            </span>
            <div className="td-tl-body">
              <div className="td-tl-meta">
                <span className="td-tl-time">{dateTimeLabel(event.detectedAt)}</span>
                <span className="td-tl-channel">{event.channel}</span>
              </div>
              <p className="td-tl-text">{event.label}</p>
            </div>
          </li>
        ))}
      </ol>
    );
  }

  if (detail.reasons.length === 0) return null;

  // 키워드를 그대로 반복하는 근거는 정보가 없다 — 빼고, 다 빠지면 "어디서 감지됐는지"만 한 줄로.
  const meaningful = detail.reasons.filter((reason) => !isEchoOfKeyword(reason.text, detail.keyword));
  if (meaningful.length === 0) {
    if (detail.summary) return null;
    const sources = [...new Set(detail.reasons.map((reason) => sourceLabel(reason.source)))];
    return (
      <p className="td-why-empty">
        아직 이유를 정리하지 못했어요. <strong>{sources.join(", ")}</strong>에서 감지됐어요.
      </p>
    );
  }

  return (
    <ol className="td-reasons">
      {meaningful.map((reason, index) => (
        <li key={`${reason.source}-${index}`}>
          <span className="td-reason-source">{sourceLabel(reason.source)}</span>
          <p>{reason.text}</p>
        </li>
      ))}
    </ol>
  );
}

export async function renderTrendDetail(slug: string, keywordId?: number) {

  let detail: KeywordDetail;
  let source: "db" | "mock";

  try {
    // generateMetadata가 이미 부른 요청과 같은 것 — react cache가 한 번으로 합친다.
    const result = await fetchKeywordDetail(slug, keywordId);
    detail = result.detail;
    source = result.source;
  } catch (error) {
    if (classifyDetailError(error) === "not-found") notFound();
    if (error instanceof ApiRateLimitedError) {
      return <RateLimitedNotice cacheKey={`trend:${keywordId ? `id/${keywordId}` : slug}`} retryAfterSeconds={error.retryAfterSeconds} />;
    }
    throw error;
  }

  // 감지 채널 중 근거(reasons) 출처에 이미 나온 것은 근거 목록이 말해 주므로, 빠진 채널만 한 줄로 덧붙인다.
  const reasonSources = new Set(detail.reasons.map((reason) => reason.source));
  const extraChannels = detail.channels.filter((channel) => !reasonSources.has(channel));

  const { news, evidence } = splitRelated(detail.related);
  const whyLine = pickWhyLine(detail);
  const listedNews = newsBelowLine(news, whyLine);
  const hasWhyBody = detail.summary || detail.reasons.length > 0 || detail.timeline.length > 0;
  const showWhy = Boolean(whyLine) || news.length > 0 || Boolean(hasWhyBody);

  const staleSummary = {
    heading: "마지막으로 확인된 상세",
    items: [
      {
        primary: detail.keyword,
        secondary: detail.category,
        trailing: `${detail.rank}위 · ${detail.score}/100`,
      },
    ],
  };

  return (
    <main className="td">
      {/* 검색 결과용 기사·이동 경로 구조화 데이터(#140). 샘플(mock) 상세는 색인 대상으로 내보내지 않는다. */}
      {source !== "mock" && <JsonLd data={trendDetailJsonLd(siteUrl(), detail)} />}
      <StaleCacheWriter cacheKey={`trend:${keywordId ? `id/${keywordId}` : slug}`} summary={staleSummary} />
      <div className="td-content">
        <div className="td-topbar">
          <BackLink />
          <span className="td-rank">#{detail.rank}</span>
          <div className="share-actions">
            <ShareButton
              path={trendPath(detail.slug, detail.keywordId)}
              title={`${detail.keyword} · ${detail.rank}위`}
              text={`${detail.keyword} 지금 ${detail.rank}위 (${detail.growth})`}
            />
            <KakaoShareButton
              path={trendPath(detail.slug, detail.keywordId)}
              title={`${detail.keyword} · ${detail.rank}위`}
              text={`${detail.keyword} 지금 ${detail.rank}위 (${detail.growth})`}
            />
            <ShareCardButton
              cardPath={detail.keywordId ? `/share-card?keywordId=${detail.keywordId}` : `/share-card?slug=${encodeURIComponent(detail.slug)}`}
              fileName={`trenddrop-${detail.slug}`}
              title={`${detail.keyword} · ${detail.rank}위`}
              text={`${detail.keyword} 지금 ${detail.rank}위 (${detail.growth})`}
            />
          </div>
        </div>

        <section className="td-hero">
          <p className="td-kicker">{detail.category}</p>
          <h1 className="td-title">{detail.keyword}</h1>
        </section>

        {showWhy && (
          <section className="td-panel">
            <p className="td-eyebrow">왜 뜨나</p>
            {whyLine && (
              <p className="td-why-line">
                {whyLine.kind === "news" && <span className="td-why-line-label">관련 기사</span>}
                {whyLine.text}
                {whyLine.kind === "news" && whyLine.publisher && (
                  <span className="td-why-line-publisher">{whyLine.publisher}</span>
                )}
              </p>
            )}
            {listedNews.length > 0 && (
              <ul className="td-news-list">
                {listedNews.map((item, index) => (
                  <li className="td-news-item" key={`${item.url}-${index}`}>
                    <a className="td-news-link" href={item.url} target="_blank" rel="noopener noreferrer">
                      {item.title}
                    </a>
                    {(item.publisher || item.publishedAt) && (
                      <p className="td-news-meta">
                        {item.publisher}
                        {item.publisher && item.publishedAt && " · "}
                        {item.publishedAt && <NewsAge publishedAt={item.publishedAt} />}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {detail.summary && <StreamingSummary text={detail.summary} />}
            <WhyList detail={detail} />
            {extraChannels.length > 0 && (
              <p className="td-why-channels">그 밖의 감지 채널 · {extraChannels.map(sourceLabel).join(", ")}</p>
            )}
          </section>
        )}

        {evidence.length > 0 && (
          <section className="td-panel">
            <h2 className="td-h2">근거 콘텐츠</h2>
            <RelatedSources items={evidence} />
          </section>
        )}

        <section className="td-metrics" aria-label="핵심 지표">
          <div className="td-stat">
            <span
              className={`td-stat-value ${
                !/%\s*$/.test(detail.growth.trim()) ? "td-flat" : detail.growth.trim().startsWith("-") ? "td-down" : "td-up"
              }`}
            >
              {detail.growth.trim().replace(/^-/, "\u2212")}
            </span>
            <span className="td-stat-label">검색 상승률</span>
          </div>
          <div className="td-stat">
            <span className="td-stat-value">{detail.velocity}</span>
            <span className="td-stat-label">확산 속도</span>
          </div>
          <div className="td-stat">
            <span className="td-stat-value">
              {detail.score}
              <em>/100</em>
            </span>
            <span className="td-stat-label">트렌드 점수</span>
          </div>
          <div className="td-stat">
            <span className="td-stat-value">{detail.detectedAgo}</span>
            <span className="td-stat-label">감지 시점</span>
          </div>
        </section>

        {detail.series.length > 0 && (
          <section className="td-panel">
            <h2 className="td-h2">상승 추이</h2>
            <Spark series={detail.series} days={detail.days} />
          </section>
        )}

        {detail.keywords.length > 0 && (
          <section className="td-panel">
            <h2 className="td-h2">연관 키워드</h2>
            <div className="td-chips">
              {detail.keywords.map((keyword) => (
                <span className="td-chip" key={keyword}>
                  {keyword}
                </span>
              ))}
            </div>
          </section>
        )}

        <AdSlot slot={ADSENSE_SLOT_DETAIL} />

        <footer className="td-footer">
          마지막 갱신 {detail.updatedAgo}
          {source === "mock" && " · 데이터는 예시(mock)입니다"}
        </footer>
      </div>
    </main>
  );
}
