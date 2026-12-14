/** 상승률 정수(부호 포함)를 좁은 칸용 문자열로. 1000 이상은 k 단위로 줄이되 내림해서 실제보다 부풀리지 않는다. */
export function formatCompactPercent(value: number): string {
  const sign = value < 0 ? "−" : "+";
  const abs = Math.abs(Math.trunc(value));
  if (abs < 1000) return `${sign}${abs}%`;
  const thousands = abs >= 100_000 ? String(Math.floor(abs / 1000)) : String(Math.floor(abs / 100) / 10);
  return `${sign}${thousands}k%`;
}
