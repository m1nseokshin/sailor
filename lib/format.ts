/** HUD 숫자 표기 — 모두 tabular-nums(.type-mono-hud)와 함께 쓸 것 */

/** 도 → "12° 34′" */
export function formatDeg(deg: number, withMinutes = true): string {
  const sign = deg < 0 ? "-" : "";
  const a = Math.abs(deg);
  const d = Math.floor(a);
  if (!withMinutes) return `${sign}${d}°`;
  const m = Math.round((a - d) * 60);
  return m === 60 ? `${sign}${d + 1}° 00′` : `${sign}${d}° ${String(m).padStart(2, "0")}′`;
}

/** RA(도) → "05h 14m 32s" */
export function formatRa(raDeg: number): string {
  const hours = (((raDeg % 360) + 360) % 360) / 15;
  const h = Math.floor(hours);
  const mF = (hours - h) * 60;
  const m = Math.floor(mF);
  const s = Math.round((mF - m) * 60);
  return `${String(h).padStart(2, "0")}h ${String(m).padStart(2, "0")}m ${String(s).padStart(2, "0")}s`;
}

/** Dec(도) → "+38° 47′ 01″" */
export function formatDec(decDeg: number): string {
  const sign = decDeg < 0 ? "-" : "+";
  const a = Math.abs(decDeg);
  const d = Math.floor(a);
  const mF = (a - d) * 60;
  const m = Math.floor(mF);
  const s = Math.round((mF - m) * 60);
  return `${sign}${String(d).padStart(2, "0")}° ${String(m).padStart(2, "0")}′ ${String(s).padStart(2, "0")}″`;
}

/** 겉보기 등급 → "1.25" (부호 유지) */
export function formatMag(mag: number): string {
  return mag.toFixed(2);
}

/**
 * 거리(km) → 읽히는 말.
 * ⚠️ "807,000,000 km"는 자릿수를 세야 읽힌다. 한국어는 만·억 단위로 끊어야
 *    한눈에 들어오므로 어림값으로 적는다(정밀값은 의미가 없다 — 행성 거리는
 *    하루에도 수백만 km씩 변한다).
 */
export function formatDistanceKm(km: number, lang: "ko" | "en"): string {
  if (lang === "en") {
    if (km >= 1e9) return `about ${(km / 1e9).toFixed(1)} billion km`;
    if (km >= 1e6) return `about ${Math.round(km / 1e6).toLocaleString("en-US")} million km`;
    return `about ${(Math.round(km / 1000) * 1000).toLocaleString("en-US")} km`;
  }
  if (km >= 1e8) {
    const eok = Math.floor(km / 1e8);
    // 백만 단위로 끊는다 — 1억 4,960만보다 1억 5,000만이 읽힌다
    const man = Math.round((km % 1e8) / 1e6) * 100;
    if (man >= 10000) return `약 ${eok + 1}억 km`;
    return man > 0 ? `약 ${eok}억 ${man.toLocaleString("ko-KR")}만 km` : `약 ${eok}억 km`;
  }
  return `약 ${Math.round(km / 1e4).toLocaleString("ko-KR")}만 km`;
}

/** 빛이 오는 데 걸리는 시간(초) → "8분 19초", "45분", "4시간 2분". */
export function formatLightTime(sec: number, lang: "ko" | "en"): string {
  const ko = lang === "ko";
  if (sec < 60) return ko ? `${sec.toFixed(1)}초` : `${sec.toFixed(1)} s`;
  if (sec < 600) {
    const m = Math.floor(sec / 60);
    const s = Math.round(sec % 60);
    return ko ? `${m}분 ${s}초` : `${m} min ${s} s`;
  }
  if (sec < 3600) {
    const m = Math.round(sec / 60);
    return ko ? `${m}분` : `${m} min`;
  }
  const h = Math.floor(sec / 3600);
  const m = Math.round((sec % 3600) / 60);
  return ko ? `${h}시간 ${m}분` : `${h} h ${m} min`;
}
