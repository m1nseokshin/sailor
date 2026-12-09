/**
 * 해·달·행성 위치. 별과 '같은 EQJ 구'에 올려 하나의 변환을 공유한다.
 *
 * ⚠️ Equator()는 RA를 '시간' 단위로 돌려준다. ×15를 빠뜨리면 하늘이 15배
 *    회전하는 고전적 버그가 된다.
 * ⚠️ observer를 넘겨 지심이 아니라 관측지 좌표를 얻어야 한다. 달의 지평시차는
 *    최대 1°에 달해, 빼먹으면 렌더된 달이 실제 달에서 '달 지름 두 개'만큼
 *    빗나간다 — 사용자가 가장 먼저 알아채는 오류다.
 */
import {
  Body,
  DefineStar,
  Elongation,
  Equator,
  Horizon,
  Illumination,
  MoonPhase,
  Observer,
  SearchRiseSet,
} from "astronomy-engine";

export interface SolarBody {
  id: string;
  nameKo: string;
  nameEn: string;
  /** J2000 적경(도) */
  ra: number;
  /** J2000 적위(도) */
  dec: number;
  mag: number;
  /** 화면상 각지름(도). 해·달만 유의미하다. */
  angularDiameter: number;
  /** 0=삭, 1=망. 달만. */
  phase?: number;
  color: string;
  /** 지구(관측지)까지 거리(AU). */
  distAu: number;
}

export const AU_KM = 149_597_870.7;
/** 빛이 1 AU를 가는 데 걸리는 시간(초). */
export const AU_LIGHT_SEC = 499.004784;

const DEFS: {
  body: Body;
  id: string;
  ko: string;
  en: string;
  color: string;
  /** 천체 반지름(km). 각지름 계산용. 행성은 점으로 그리므로 생략. */
  radiusKm?: number;
}[] = [
  { body: Body.Sun, id: "sun", ko: "태양", en: "Sun", color: "#fff3d6", radiusKm: 696000 },
  { body: Body.Moon, id: "moon", ko: "달", en: "Moon", color: "#e8e6df", radiusKm: 1737.4 },
  { body: Body.Mercury, id: "mercury", ko: "수성", en: "Mercury", color: "#8a8a8a" },
  { body: Body.Venus, id: "venus", ko: "금성", en: "Venus", color: "#c9a06c" },
  { body: Body.Mars, id: "mars", ko: "화성", en: "Mars", color: "#b0603f" },
  { body: Body.Jupiter, id: "jupiter", ko: "목성", en: "Jupiter", color: "#c8a97e" },
  { body: Body.Saturn, id: "saturn", ko: "토성", en: "Saturn", color: "#d6c08e" },
  { body: Body.Uranus, id: "uranus", ko: "천왕성", en: "Uranus", color: "#9fd4d9" },
  { body: Body.Neptune, id: "neptune", ko: "해왕성", en: "Neptune", color: "#4666c8" },
];

/** 이름표용 고정 목록. 위치 계산 없이도 이름을 미리 붙여 둘 수 있다. */
export const BODY_NAMES: { id: string; ko: string; en: string }[] = DEFS.map((d) => ({
  id: d.id,
  ko: d.ko,
  en: d.en,
}));

export function computeSolarBodies(date: Date, lat: number, lon: number): SolarBody[] {
  const obs = new Observer(lat, lon, 0);
  const out: SolarBody[] = [];

  for (const d of DEFS) {
    try {
      // ofdate:false → J2000(EQJ) 좌표. 별과 같은 구에 그대로 올라간다.
      const eq = Equator(d.body, date, obs, false, true);
      const illum = Illumination(d.body, date);
      out.push({
        id: d.id,
        nameKo: d.ko,
        nameEn: d.en,
        ra: eq.ra * 15,
        dec: eq.dec,
        mag: illum.mag,
        // 각지름 = 2·atan(R/d). 해·달 외엔 점으로 그리므로 0.
        angularDiameter: d.radiusKm
          ? (2 * Math.atan(d.radiusKm / (eq.dist * AU_KM)) * 180) / Math.PI
          : 0,
        phase: d.id === "moon" ? illum.phase_fraction : undefined,
        color: d.color,
        distAu: eq.dist,
      });
    } catch {
      // 특정 시각에 계산이 실패해도 하늘 전체를 죽이지 않는다
    }
  }
  return out;
}

// ─── 설명 ─────────────────────────────────────────────────────────────

export type BodyKind = "star" | "satellite" | "planet";

export function bodyKind(id: string): BodyKind {
  return id === "sun" ? "star" : id === "moon" ? "satellite" : "planet";
}

/**
 * 항해력(Nautical Almanac)에 위치가 실리는 행성. 항해사는 이 넷을 별처럼 잰다.
 * 수성은 늘 박명 속에 낮게 있어서, 천왕성·해왕성은 너무 어두워서 빠진다.
 */
export const NAVIGATIONAL_PLANETS = new Set(["venus", "mars", "jupiter", "saturn"]);

const INNER = new Set(["mercury", "venus"]);

/**
 * 해·달·행성 설명. 무엇인지 → 하늘에서 어떻게 알아보는지 → 항해와 어떤
 * 관계인지 순서다. 처음 보는 사람이 '저 밝은 점이 그건가'를 확인할 수 있어야 한다.
 */
const LORE: Record<string, { ko: string; en: string }> = {
  sun: {
    ko: "지구에서 가장 가까운 별이다. 하루에 한 번 하늘을 가로지르고, 별들 사이로는 1년에 걸쳐 한 바퀴를 돈다. 그 길이 황도다. 정오에 해가 가장 높이 뜬 순간의 높이를 재면 위도를 알 수 있어서, 항해사는 별이 없는 낮에도 위치를 구했다. 맨눈으로 똑바로 보면 눈을 다친다.",
    en: "The nearest star. It crosses the sky once a day and works its way around the stars once a year, along the path called the ecliptic. Measure its height at local noon and you have your latitude, which is how navigators fixed their position in daylight. Never look straight at it.",
  },
  moon: {
    ko: "지구의 하나뿐인 위성이다. 스스로 빛을 내지 않고 햇빛을 되비추며, 약 29.5일마다 찼다가 기운다. 별들 사이를 한 시간에 자기 지름만큼 동쪽으로 옮겨 가는데, 항해사는 이 움직임을 시계로 썼다. 달과 밝은 별 사이의 각도를 재서 그리니치 시각을 알아내고, 거기서 경도를 구했다. 이를 월거법이라 한다.",
    en: "Earth's only natural satellite. It shines by reflected sunlight and runs through its phases every 29.5 days. Against the stars it slides east by about its own width every hour, and navigators used that motion as a clock: the angle between the Moon and a bright star gave Greenwich time, and from that, longitude. The method was called lunar distances.",
  },
  mercury: {
    ko: "해에 가장 가까운 행성이다. 해에서 28°보다 멀어지지 않아서, 해가 진 직후 서쪽 하늘이나 해 뜨기 직전 동쪽 하늘의 낮은 곳에서만 잠깐 보인다. 꽤 밝은데도 늘 박명 속에 있어서 맨눈으로 찾기가 가장 까다로운 행성이다.",
    en: "The innermost planet. It never strays more than 28° from the Sun, so it shows only briefly, low in the west just after sunset or low in the east just before sunrise. Bright enough, but always in twilight, which makes it the hardest naked-eye planet to catch.",
  },
  venus: {
    ko: "해와 달 다음으로 밝은 천체다. 해에서 47°보다 멀어지지 않아서 새벽 동쪽 하늘이나 저녁 서쪽 하늘에서만 보인다. 새벽에 뜨면 샛별, 저녁에 뜨면 개밥바라기라고 불렀다.",
    en: "After the Sun and Moon, the brightest thing in the sky. It never strays more than 47° from the Sun, so it appears only in the east before dawn or the west after dusk: the morning star, or the evening star.",
  },
  mars: {
    ko: "붉은빛으로 알아보는 행성이다. 약 2년 2개월마다 지구와 가까워지는데, 그때는 목성만큼 밝아졌다가 멀어지면 보통 별 정도로 어두워진다. 별들 사이를 동쪽으로 가다가 한동안 거꾸로 서쪽으로 가는 역행을 보여서, 옛 천문학자들은 행성의 운동을 설명하느라 애를 먹었다.",
    en: "The planet you know by its red tint. Every two years and two months it swings close to Earth and shines as bright as Jupiter, then fades to an ordinary-looking star as it pulls away. It drifts east among the stars, then for a while backs up westward, the retrograde loop early astronomers struggled to explain.",
  },
  jupiter: {
    ko: "태양계에서 가장 큰 행성이다. 대개 금성 다음으로 밝은 행성이라, 밤하늘에서 깜빡이지 않고 또렷하게 빛나는 밝은 점이 있으면 목성일 때가 많다. 한 별자리에 1년쯤 머물며 약 12년에 황도를 한 바퀴 돈다. 쌍안경으로 보면 옆에 작은 점 네 개가 한 줄로 늘어서 있는데, 갈릴레이가 처음 본 위성들이다.",
    en: "The largest planet. Usually the brightest after Venus, so a steady, unflickering bright point in the night sky is very often Jupiter. It spends about a year in each constellation and circles the ecliptic in roughly twelve years. Binoculars show four tiny points lined up beside it: the moons Galileo first saw.",
  },
  saturn: {
    ko: "옛날부터 맨눈으로 알던 행성 가운데 가장 멀다. 노르스름한 빛으로 거의 깜빡이지 않는다. 황도를 한 바퀴 도는 데 약 29년 반이 걸려, 옛사람들에게는 가장 느리게 움직이는 떠돌이별이었다. 고리는 작은 망원경으로 봐야 보인다.",
    en: "The most distant planet known since antiquity: a steady, pale-yellow light. It takes about 29½ years to circle the ecliptic, the slowest of the old wandering stars. Its rings need a small telescope.",
  },
  uranus: {
    ko: "망원경으로 처음 찾아낸 행성이다. 1781년 윌리엄 허셜이 발견했다. 아주 어두운 하늘에서나 겨우 맨눈에 잡히는 밝기라, 위치를 알고 봐도 별과 구별하기 어렵다.",
    en: "The first planet found with a telescope, by William Herschel in 1781. At the very edge of naked-eye visibility under a dark sky, it is hard to tell from a faint star even when you know where to look.",
  },
  neptune: {
    ko: "태양계 가장 바깥에 있는 행성이다. 맨눈으로는 보이지 않아 쌍안경이 있어야 한다. 천왕성이 계산과 다르게 움직이는 데서 보이지 않는 행성의 자리를 계산해 냈고, 1846년 그 자리에서 실제로 찾아냈다. 망원경보다 계산이 먼저 찾은 행성이다.",
    en: "The outermost planet, too faint for the naked eye; you need binoculars. Its position was worked out on paper from the way Uranus strayed from its predicted path, and in 1846 it was found right where the calculation said. Mathematics found it before a telescope did.",
  },
};

export function bodyLore(id: string, lang: "ko" | "en"): string | null {
  return LORE[id]?.[lang] ?? null;
}

/**
 * 달의 모양. MoonPhase는 해와 달의 황경 차(0=삭, 90=상현, 180=망, 270=하현).
 * 위상 '비율'만으로는 차오르는지 기우는지를 모른다 — 초승달과 그믐달이 같은 값이다.
 */
export function moonPhaseName(date: Date, lang: "ko" | "en"): string {
  const p = MoonPhase(date);
  const ko = lang === "ko";
  if (p < 7 || p >= 353) return ko ? "삭 무렵" : "New moon";
  if (p < 83) return ko ? "초승달" : "Waxing crescent";
  if (p < 97) return ko ? "상현달" : "First quarter";
  if (p < 173) return ko ? "상현과 보름 사이" : "Waxing gibbous";
  if (p < 187) return ko ? "보름달" : "Full moon";
  if (p < 263) return ko ? "보름과 하현 사이" : "Waning gibbous";
  if (p < 277) return ko ? "하현달" : "Last quarter";
  return ko ? "그믐달" : "Waning crescent";
}

/**
 * 행성을 언제 볼 수 있는지. 해와 떨어진 각도와 방향(해의 동쪽이냐 서쪽이냐)으로 정한다.
 * 해·달은 해당이 없어 null.
 */
export function bodyVisibility(
  id: string,
  date: Date,
  lang: "ko" | "en",
): { value: string; hint: string } | null {
  const def = DEFS.find((d) => d.id === id);
  if (!def || id === "sun" || id === "moon") return null;
  let e: { visibility: string; elongation: number };
  try {
    e = Elongation(def.body, date);
  } catch {
    return null;
  }
  const deg = Math.round(e.elongation);
  const ko = lang === "ko";
  // 해에서 15° 안쪽은 박명에 묻혀 맨눈으로 거의 못 본다
  if (e.elongation < 15) {
    return ko
      ? { value: "지금은 보기 어려움", hint: `해와 ${deg}°밖에 안 떨어져 햇빛에 묻힌다` }
      : { value: "Lost in sunlight", hint: `Only ${deg}° from the Sun` };
  }
  const morning = e.visibility === "morning";
  if (INNER.has(id)) {
    return morning
      ? ko
        ? { value: "새벽 동쪽 하늘", hint: `해보다 먼저 뜬다 · 해와 ${deg}° 떨어짐` }
        : { value: "East before dawn", hint: `Rises ahead of the Sun · ${deg}° from it` }
      : ko
        ? { value: "초저녁 서쪽 하늘", hint: `해를 따라 진다 · 해와 ${deg}° 떨어짐` }
        : { value: "West after dusk", hint: `Sets after the Sun · ${deg}° from it` };
  }
  if (e.elongation >= 150) {
    return ko
      ? { value: "밤새 보임", hint: "해의 반대편이라 해가 지면 뜨고 해가 뜨면 진다" }
      : { value: "All night", hint: "Opposite the Sun: up at sunset, down at sunrise" };
  }
  return morning
    ? ko
      ? { value: "새벽 하늘", hint: "해보다 먼저 떠서 동이 틀 때까지 보인다" }
      : { value: "Before dawn", hint: "Rises ahead of the Sun" }
    : ko
      ? { value: "저녁 하늘", hint: "해가 질 때 이미 떠 있다" }
      : { value: "Evening sky", hint: "Already up at sunset" };
}

// ─── 다음에 뜨는 때 ───────────────────────────────────────────────────

/**
 * 지평선 아래에 있는 대상이 다음에 언제, 어느 쪽에서 뜨는지.
 * 해·달·행성은 id로, 별은 J2000 적경·적위(도)로 받는다. 이 위도에서 영영
 * 뜨지 않으면(2일 안에 없으면) null.
 *
 * ⚠️ DefineStar는 적경을 '시간' 단위로 받는다. ×15를 거꾸로 해야 한다.
 */
export function nextRise(
  target: { id: string } | { ra: number; dec: number },
  date: Date,
  lat: number,
  lon: number,
): { date: Date; az: number } | null {
  const obs = new Observer(lat, lon, 0);
  let body: Body;
  if ("id" in target) {
    const def = DEFS.find((d) => d.id === target.id);
    if (!def) return null;
    body = def.body;
  } else {
    // 거리는 시차 보정에만 쓰인다. 별은 충분히 멀어서 아무 값이나 같다.
    DefineStar(Body.Star1, target.ra / 15, target.dec, 1000);
    body = Body.Star1;
  }
  try {
    const t = SearchRiseSet(body, obs, +1, date, 2);
    if (!t) return null;
    const eq = Equator(body, t.date, obs, true, true);
    const hor = Horizon(t.date, obs, eq.ra, eq.dec);
    return { date: t.date, az: hor.azimuth };
  } catch {
    return null;
  }
}
