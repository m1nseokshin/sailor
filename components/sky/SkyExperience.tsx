"use client";

import { Constellation as iauConstellation } from "astronomy-engine";
import { useRouter } from "next/navigation";
import { AnimatePresence, motion } from "motion/react";
import { asset } from "@/lib/asset";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { loadConstellations, type Constellation } from "@/lib/constellations";
import { loreOf } from "@/lib/constellationLore";
import {
  formatDec,
  formatDistanceKm,
  formatLightTime,
  formatMag,
  formatRa,
} from "@/lib/format";
import { useLanguage } from "@/lib/i18n";
import { useObserver } from "@/lib/observer";
import { DEFAULT_H_FOV_DEG, visibleFovY } from "@/lib/orientation";
import { buildFigure } from "@/lib/figure";
import { aimRaDec, pickStar } from "@/lib/picking";
import {
  colorTempFromBV,
  isNavigationStar,
  loreForStar,
  starFallbackDescription,
  starHue,
  TEMP_RELIABLE_BV,
  visibilityOf,
} from "@/lib/starLore";
import { cardinal, radecToVec3, worldToAltAz } from "@/lib/sky";
import {
  AU_KM,
  AU_LIGHT_SEC,
  bodyKind,
  bodyLore,
  bodyVisibility,
  computeSolarBodies,
  BODY_NAMES,
  moonPhaseName,
  NAVIGATIONAL_PLANETS,
  nextRise,
  type SolarBody,
} from "@/lib/solarBodies";
import { localStarName } from "@/lib/starNamesKo";
import { sunAltitude } from "@/lib/timelapse";
import {
  loadBoundaries,
  loadMilkyWay,
  loadStarCatalog,
  loadStarMeta,
  starDisplayName,
  type MilkyWay,
  type StarCatalog,
  type StarMeta,
} from "@/lib/stars";
import { useHandTracking } from "@/lib/useHandTracking";
import { useWakeLock } from "@/lib/useWakeLock";
import AltitudeLadder from "./AltitudeLadder";
import BodyLabels from "./BodyLabels";
import CameraPreview from "./CameraPreview";
import CompassStrip from "./CompassStrip";
import ConstellationLabels from "./ConstellationLabels";
import GestureGuide from "./GestureGuide";
import HandControls, { type HandAction, type HandFeedback } from "./HandControls";
import HandModel from "./HandModel";
import HandOverlay from "./HandOverlay";
import LocationPicker from "./LocationPicker";
import ObjectPanel, { type SkyFact, type SkyObject } from "./ObjectPanel";
import PermissionCard from "./PermissionCard";
import Reticle from "./Reticle";
import SkyCanvas, { type SkyLayers } from "./SkyCanvas";
import SkyHud from "./SkyHud";
import SkySearch, { normalizeTerm, type SearchItem } from "./SkySearch";
import VirtualControls, { RECENTER_TAU, type ViewCommand } from "./VirtualControls";

type Stage = "loading" | "location" | "intro" | "hand-failed" | "sky";

const NIGHT_KEY = "explorer_night";

/**
 * localStorage에서 초기값을 '지연 초기화'로 읽는다.
 *
 * 이펙트에서 복원하면 안 된다 — 값을 저장하는 이펙트가 먼저 돌면서 기본값으로
 * 덮어쓰고, 그러면 설정이 조용히 유실된다. 이 컴포넌트는 ssr:false로 동적
 * 임포트되므로 렌더 시점에 localStorage를 읽어도 안전하다.
 */
function readStored<T>(key: string, parse: (raw: string) => T, fallback: T): T {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? fallback : parse(raw);
  } catch {
    return fallback; // 사파리 프라이빗 모드 등
  }
}

const DEFAULT_LAYERS: SkyLayers = {
  milkyway: true,
  lines: true,
  labels: true,
  boundaries: false,
  horizon: true,
  ecliptic: false,
  meridian: false,
  bodies: true,
};

const IDLE_ACTION: HandAction = {
  kind: "idle",
  panning: false,
  zooming: false,
  armed: false,
  zoom: 1,
};

/**
 * 해·달·행성을 눌렀다고 치는 반경(px). 별(pickStar)보다 넉넉하다 — 행성은
 * 하늘에 몇 개 없고, 손가락이나 손으로 정확히 겨누기 어렵다.
 */
const BODY_HIT_PX = 22;
/** 지평선 1° 아래까지는 걸린 것으로 본다. 지면 돔 경계에 걸친 달을 놓치지 않게. */
const BODY_HORIZON = Math.sin((-1 * Math.PI) / 180);
/** 보름달 원반의 넓이(제곱도). 평균 시지름 0.518°. 별자리 넓이를 감으로 옮기는 데 쓴다. */
const MOON_DISC_SQ_DEG = 0.211;

/** 받침이 있으면 a, 없으면 b. 한글로 끝나지 않으면 'a(b)'. */
function josa(word: string, a: string, b: string): string {
  const c = word.charCodeAt(word.length - 1);
  if (c < 0xac00 || c > 0xd7a3) return `${a}(${b})`;
  return (c - 0xac00) % 28 !== 0 ? a : b;
}

/** 분 → "약 2시간 10분 뒤" / "in about 2 h 10 min". */
function formatUntil(min: number, lang: "ko" | "en"): string {
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  if (lang === "ko") return h > 0 ? `약 ${h}시간${m ? ` ${m}분` : ""} 뒤` : `약 ${Math.max(1, m)}분 뒤`;
  return h > 0 ? `in about ${h} h${m ? ` ${m} min` : ""}` : `in about ${Math.max(1, m)} min`;
}

/** 1 → "1st". 별자리 넓이 순위용. */
function ordinal(n: number): string {
  const s = n % 100 >= 11 && n % 100 <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th");
  return `${n}${s}`;
}

export default function SkyExperience() {
  const { lang } = useLanguage();
  const t = useCallback(
    (ko: string, en: string) => (lang === "ko" ? ko : en),
    [lang],
  );
  const observer = useObserver();
  const router = useRouter();

  // ── 데이터 ──────────────────────────────────────────────────────────
  const [catalog, setCatalog] = useState<StarCatalog | null>(null);
  const [constellations, setConstellations] = useState<Constellation[]>([]);
  const [starMeta, setStarMeta] = useState<Record<number, StarMeta>>({});
  const [boundaries, setBoundaries] = useState<Float32Array | null>(null);
  const [milkyway, setMilkyway] = useState<MilkyWay | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  // ── 스테이지 ────────────────────────────────────────────────────────
  const [stage, setStage] = useState<Stage>("loading");
  /** 사용자가 손 인식을 '원하는지'. 실제로 살아 있는지는 hand.status가 말한다. */
  const [handWanted, setHandWanted] = useState(false);

  // ── UI 상태 ─────────────────────────────────────────────────────────
  const [layers, setLayers] = useState<SkyLayers>(DEFAULT_LAYERS);
  const layersRef = useRef(layers);
  useEffect(() => {
    layersRef.current = layers;
  }, [layers]);
  const [nightMode, setNightMode] = useState(() =>
    readStored(NIGHT_KEY, (v) => v === "1", false),
  );
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [locationOpen, setLocationOpen] = useState(false);
  /** 최초 진입에서 위치를 아직 확정하지 않았는가 */
  const [locationConfirmed, setLocationConfirmed] = useState(false);
  // 시작 화면에서 고른 조작 방식. 손은 카메라 권한이 필요해서 기본값이 아니라 선택이다.
  const [inputMode, setInputMode] = useState<"hand" | "mouse">("hand");
  const [selected, setSelected] = useState<SkyObject | null>(null);
  const [activeConstellation, setActiveConstellation] = useState<string | null>(null);
  // 선택된 별의 카탈로그 인덱스. StarField가 이걸로 크기·밝기를 올린다.
  const [selectedStar, setSelectedStar] = useState<number | null>(null);
  const [snapped, setSnapped] = useState<string | null>(null);
  // 조준선이 들어와 있는 별자리. 선택(activeConstellation)과 다른 층이다 —
  // 이건 하늘을 움직이면 저절로 바뀌고, 선택은 쥐었다 펴야(또는 눌러야) 바뀐다.
  const [aimed, setAimed] = useState<{
    id: string;
    name: string;
    /** 미리보기용 한 줄. 유래의 첫 문장. */
    teaser: string | null;
  } | null>(null);
  const [readout, setReadout] = useState({ az: 0, alt: 0, fov: 45 });
  /** 나침반·고도자가 매 프레임 읽는 값. state는 숫자 표시(10Hz)에만 쓴다. */
  const readoutRef = useRef({ az: 0, alt: 0, fov: 45 });
  /**
   * 조준선이 '이름표 위'에 올라온 별자리. IAU 경계 기준의 aimed와 다르다 —
   * 경계는 하늘을 빈틈없이 덮어서 늘 무언가에 들어와 있고, 그걸로 안내를 켜면
   * 상시 켜진 것과 같아진다. 이름을 겨눴을 때만 켠다.
   */
  const [aimedLabel, setAimedLabel] = useState<string | null>(null);
  /** 조준선 안에 들어온 해·달·행성. 이름표가 이미 떠 있으므로 안내만 켠다. */
  const [aimedBody, setAimedBody] = useState<string | null>(null);
  /** 지금 열려 있는 해·달·행성. 이름표를 밝힌다. */
  const [selectedBody, setSelectedBody] = useState<string | null>(null);
  /** 해가 떠 있거나 박명이면 한 줄로 알린다. 밤이면 null. */
  const [skyPhase, setSkyPhase] = useState<"day" | "twilight" | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  /** 잠깐 떴다 사라지는 한 줄 안내(지평선 아래라 못 돌아봤을 때 등). */
  const [notice, setNotice] = useState<string | null>(null);
  /**
   * 지금 입력 방식으로 '연다'는 동작의 이름.
   * 손을 쓰면 쥐었다 펴기, 손가락이면 터치, 마우스면 클릭이다 — 화면이 알려주는
   * 방법과 실제로 해야 하는 동작이 어긋나면 안내가 아니라 방해가 된다.
   */
  const [coarsePointer, setCoarsePointer] = useState(true);
  const [action, setAction] = useState<HandAction>(IDLE_ACTION);

  // ── ref (60fps 리렌더 방지) ─────────────────────────────────────────
  const rootRef = useRef<HTMLDivElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const viewCmdRef = useRef<ViewCommand | null>(null);
  /** 손 조작 쪽의 같은 핸들. 지금 살아 있는 쪽을 activeCmd()로 고른다. */
  const handCmdRef = useRef<ViewCommand | null>(null);
  const handFeedbackRef = useRef<HandFeedback>({ panning: false, zooming: false, armed: false });
  /** SkyRig 추종 시정수. 드래그는 즉각, 자동 이동은 느리게 — VirtualControls가 바꾼다. */
  const followTauRef = useRef(0.045);
  /** 별자리를 열기 직전의 시야. 닫으면 여기로 돌아온다. */
  const viewBeforeRef = useRef<{ az: number; alt: number; zoom: number } | null>(null);
  // 첫 시선: 북쪽, 고도 20°. 조작 레이어들은 켜질 때 이 자세를 이어받으므로
  // 여기가 유일한 초기값이다 — 항등(고도 0°)으로 두면 수평선에 코를 박고 시작한다.
  const [initialQuat] = useState(() =>
    new THREE.Quaternion().setFromEuler(
      new THREE.Euler(THREE.MathUtils.degToRad(20), 0, 0, "YXZ"),
    ),
  );
  const quatRef = useRef(initialQuat);
  // 초기 FOV도 가정 화각에서 유도한다. 상수로 시작하면 조작이 붙는 순간 화각이 튄다.
  const [initialFov] = useState(() =>
    typeof window === "undefined"
      ? 45
      : visibleFovY(0, 0, window.innerWidth, window.innerHeight, 1, DEFAULT_H_FOV_DEG),
  );
  const fovRef = useRef(initialFov);
  const zoomRef = useRef(1);
  const skyMatRef = useRef(new THREE.Matrix4());
  /** 해·달·행성 위치. 1초마다 갱신한다 — 판정과 이름표가 같은 값을 본다. */
  const bodiesRef = useRef<SolarBody[]>([]);
  const bodyVec = useRef(new THREE.Vector3());
  const cameraRef = useRef<THREE.Camera | null>(null);

  const hand = useHandTracking(stage === "sky");
  useWakeLock(stage === "sky");

  // 파생 상태. 이펙트로 동기화하면 한 프레임 늦고, 손 인식이 중간에 죽었을 때
  // '켜져 있다고 표시되지만 아무것도 안 되는' 상태가 생긴다.
  const handOn = handWanted && hand.status === "running";
  const handOnRef = useRef(handOn);
  useEffect(() => {
    handOnRef.current = handOn;
  }, [handOn]);

  /**
   * 시야를 옮기는 명령은 지금 조작을 쥐고 있는 쪽으로 보낸다.
   * ⚠️ 드래그 쪽(VirtualControls)은 손 인식 중에 꺼져 있어서, 거기로 보내면
   *    손으로 별자리를 열어도 시야가 그쪽으로 안 간다 — 조용히 아무 일도 없다.
   */
  const activeCmd = useCallback(
    () => (handOnRef.current ? handCmdRef.current : viewCmdRef.current),
    [],
  );

  // ── 데이터 로드 ─────────────────────────────────────────────────────
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        // 은하수는 375KB로 가장 크지만 기본으로 켜져 있으므로 함께 기다린다.
        // 별만 먼저 뜨고 은하수가 나중에 켜지면 하늘이 두 번 바뀌는 게 눈에 띈다.
        const [c, cons, meta, mw] = await Promise.all([
          loadStarCatalog(),
          loadConstellations(),
          loadStarMeta(),
          loadMilkyWay().catch(() => null),
        ]);
        if (!alive) return;
        setCatalog(c);
        setConstellations(cons);
        setStarMeta(meta);
        setMilkyway(mw);
        // 하늘은 '어디서 보느냐'에 따라 통째로 달라지므로 위치가 첫 단계다
        setStage("location");
        // 경계선은 기본 꺼짐이라 첫 페인트 뒤에 느긋하게
        loadBoundaries()
          .then((b) => alive && setBoundaries(b))
          .catch(() => {});
      } catch (e) {
        if (alive) setLoadError(String(e));
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    document.documentElement.dataset.vision = nightMode ? "night" : "day";
    try {
      localStorage.setItem(NIGHT_KEY, nightMode ? "1" : "0");
    } catch {
      /* 사파리 프라이빗 모드 등 */
    }
  }, [nightMode]);

  // ── 시뮬레이션 시계 ─────────────────────────────────────────────────
  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      const dt = (now - last) / 1000;
      last = now;
      if (observer.timeScale !== 1) {
        observer.timeOffsetRef.current += dt * (observer.timeScale - 1) * 1000;
      }
      observer.simTimeRef.current = Date.now() + observer.timeOffsetRef.current;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [observer]);

  // ── 해·달·행성 (1Hz) ────────────────────────────────────────────────
  // 하늘에 그리는 쪽(SolarBodies)과 따로 푼다. 9개뿐이라 두 번 풀어도 비용이
  // 없고, 판정·이름표가 r3f 프레임 루프에 묶이지 않는다.
  const simTimeRef = observer.simTimeRef;
  useEffect(() => {
    if (stage !== "sky") return;
    const update = () => {
      bodiesRef.current = computeSolarBodies(
        new Date(simTimeRef.current || Date.now()),
        observer.lat,
        observer.lon,
      );
    };
    update();
    const id = setInterval(update, 1000);
    return () => clearInterval(id);
  }, [stage, observer.lat, observer.lon, simTimeRef]);

  // ── 낮·박명 알림 (30초) ─────────────────────────────────────────────
  // 이 화면은 늘 밤하늘을 그린다. 해가 떠 있는데 아무 말이 없으면 '지금 고개를
  // 들면 보이는 하늘'이라는 약속이 거짓말이 된다.
  useEffect(() => {
    if (stage !== "sky") return;
    const update = () => {
      const alt = sunAltitude(new Date(simTimeRef.current || Date.now()), observer.lat, observer.lon);
      // -0.833°: 해의 윗가장자리가 지평선에 닿는 높이(굴절 포함). -12°: 항해박명의 끝.
      setSkyPhase(alt > -0.833 ? "day" : alt > -12 ? "twilight" : null);
    };
    update();
    const id = setInterval(update, 30000);
    return () => clearInterval(id);
  }, [stage, observer.lat, observer.lon, simTimeRef]);

  // ── 입장 ────────────────────────────────────────────────────────────
  const enter = useCallback(async () => {
    const s = await hand.start();
    if (s === "running") {
      setHandWanted(true);
      setStage("sky");
    } else {
      setStage("hand-failed");
    }
  }, [hand]);

  const enterWithoutHand = useCallback(() => {
    setHandWanted(false);
    setStage("sky");
  }, []);

  // /explore는 실시간 하늘이다. 이전 세션에서 시간을 돌려 둔 상태로 들어와
  // '하늘이 이상하다'가 되는 걸 막으려면 들어올 때 실시간으로 되돌려야 한다.
  // 타임랩스는 따로 시계를 들고 있어 여기엔 영향을 주지 않지만, 예전 세션이
  // 남긴 배속이 있을 수 있으므로 들어올 때마다 비운다.
  const resetTime = observer.resetTime;
  useEffect(() => {
    resetTime();
  }, [resetTime]);

  useEffect(() => {
    const mq = window.matchMedia("(pointer: coarse)");
    const sync = () => setCoarsePointer(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  const openHint = useMemo(() => {
    if (handOn) return t("주먹 쥐었다 펴서 자세히 보기", "Close and open your hand to inspect");
    if (coarsePointer) return t("터치해서 자세히 보기", "Tap to open");
    return t("클릭해서 자세히 보기", "Click to open");
  }, [handOn, coarsePointer, t]);

  // ── 방향 리드아웃 (10Hz) ────────────────────────────────────────────
  // ⚠️ VirtualControls의 이펙트 의존성에 들어가므로 반드시 안정적인 참조여야 한다.
  //    인라인 화살표로 넘기면 매 렌더마다 새 함수 → 이펙트 재실행 → setState →
  //    다시 렌더로 무한 루프가 돈다.
  const handleZoomChange = useCallback((z: number) => {
    setAction((a) => (a.zoom === z ? a : { ...a, zoom: z }));
  }, []);

  const orientAcc = useRef(0);
  // 매 프레임 호출되므로 벡터를 재사용한다. 새로 만들면 60Hz로 GC가 돈다.
  const _dir = useRef(new THREE.Vector3());
  const onOrient = useCallback((q: THREE.Quaternion, fov: number) => {
    const now = performance.now();
    if (now - orientAcc.current < 100) return;
    orientAcc.current = now;
    _dir.current.set(0, 0, -1).applyQuaternion(q);
    const { az, alt } = worldToAltAz(_dir.current);
    // ⚠️ ref는 스로틀 '전에' 쓴다. 여기가 매 프레임 갱신되는 유일한 경로이고,
    //    나침반 눈금이 부드럽게 흐르는 것도 이 한 줄에 달려 있다.
    readoutRef.current.az = az;
    readoutRef.current.alt = alt;
    readoutRef.current.fov = fov;
    // 값이 실제로 달라졌을 때만 setState. 정지 상태에서 10Hz로 리렌더를
    // 유발할 이유가 없다.
    setReadout((prev) =>
      Math.abs(prev.az - az) < 0.05 &&
      Math.abs(prev.alt - alt) < 0.05 &&
      Math.abs(prev.fov - fov) < 0.05
        ? prev
        : { az, alt, fov },
    );
  }, []);

  // ── 별 → SkyObject 변환 ─────────────────────────────────────────────
  const starToObject = useCallback(
    (index: number): SkyObject | null => {
      if (!catalog) return null;
      const m = starMeta[index];
      const x = catalog.positions[index * 3];
      const y = catalog.positions[index * 3 + 1];
      const z = catalog.positions[index * 3 + 2];
      const ra = ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
      const dec = (Math.asin(THREE.MathUtils.clamp(z, -1, 1)) * 180) / Math.PI;

      // 별자리 소속은 메타 필드(누락분이 있다)에 기대지 않고 IAU 경계에서 직접
      // 계산한다. 항상 값이 있고, 경계 정의와 정확히 일치한다.
      // ⚠️ Constellation()은 RA를 '시간' 단위로 받는다.
      let conId: string | null = null;
      try {
        conId = iauConstellation(ra / 15, dec).symbol;
      } catch {
        conId = m?.con ?? null;
      }
      const con = conId ? constellations.find((c) => c.id === conId) : undefined;
      const conName = con ? (lang === "ko" ? con.nameKo : con.nameEn) : null;

      const designation =
        m?.bayer || m?.flam
          ? `${m.bayer ?? m.flam}${con ? ` ${con.nameGen}` : ""}`
          : (m?.desig ?? null);

      const rawTitle = starDisplayName(m, con?.nameGen ?? null);
      // 고유명은 한국어 화면에서 한글로. 로마자 원래 이름은 부제에 남겨 둔다 —
      // 다른 자료에서 찾아볼 때는 그 이름이 필요하다.
      const title = rawTitle
        ? m?.name
          ? localStarName(m.name, lang)
          : rawTitle
        : t("이름 없는 별", "Unnamed star");
      const romanName = m?.name && title !== m.name ? m.name : null;
      // 제목과 부제가 같은 값으로 중복되지 않게 한다
      const eyebrowParts = [
        conName,
        romanName,
        designation !== title ? designation : null,
      ].filter(Boolean);

      const bv = catalog.ci[index];
      const cls =
        bv < -0.1 ? "O–B" : bv < 0.3 ? "A" : bv < 0.6 ? "F" : bv < 0.9 ? "G" : bv < 1.4 ? "K" : "M";

      // 유래를 먼저, 수치는 그다음. 숫자표만 있는 화면은 '무엇인지'는 알려주지만
      // '왜 이 별인지'는 알려주지 않는다.
      const lore = loreForStar(m?.name, conId, lang);
      const description =
        lore ??
        starFallbackDescription(lang, {
          constellation: conName,
          bayer: m?.bayer ?? null,
          flamsteed: m?.flam ?? null,
          mag: catalog.mag[index],
          bv,
        });

      const isNav = isNavigationStar(m?.name, conId);
      const mag = catalog.mag[index];
      const hue = starHue(bv);
      const vis = visibilityOf(mag);
      const tempK = Math.round(colorTempFromBV(bv) / 50) * 50;
      // 2만 K를 넘는 별은 색 공식이 온도를 크게 낮춰 준다 — 숫자를 적지 않는다
      const hot = bv < TEMP_RELIABLE_BV;
      const ko = lang === "ko";

      // 수치마다 '그게 무슨 뜻인지'를 한 줄씩 붙인다. 등급·적경·색지수는
      // 천문학을 모르는 사람에게 숫자만으로는 아무 말도 하지 않는다.
      const facts: SkyFact[] = [
        ...(isNav
          ? [
              {
                labelKo: "천측 항법 별",
                labelEn: "Navigational star",
                value: t("항해력 57성", "Almanac's 57"),
                prose: true,
                hintKo: "항해사가 위치를 잴 때 쓰는 별",
                hintEn: "One navigators measure to fix position",
              },
            ]
          : []),
        {
          labelKo: "밝기",
          labelEn: "Brightness",
          value: ko ? `${formatMag(mag)}등급` : `mag ${formatMag(mag)}`,
          hintKo: `${vis.ko} · 숫자가 작을수록 밝다`,
          hintEn: `${vis.en.charAt(0).toUpperCase()}${vis.en.slice(1)} · lower is brighter`,
        },
        {
          labelKo: "색",
          labelEn: "Colour",
          value: ko ? `${hue.ko}색` : hue.en,
          prose: true,
          hintKo: hot
            ? `표면이 2만 K를 넘는 뜨거운 별 · B−V ${bv.toFixed(2)}`
            : `표면 약 ${tempK.toLocaleString()}K · B−V ${bv.toFixed(2)}`,
          hintEn: hot
            ? `Surface hotter than 20,000 K · B−V ${bv.toFixed(2)}`
            : `Surface about ${tempK.toLocaleString()} K · B−V ${bv.toFixed(2)}`,
        },
        {
          labelKo: "분광형",
          labelEn: "Spectral class",
          value: cls,
          hintKo: "색으로 어림한 별의 종류 · O가 가장 뜨겁고 M이 가장 차갑다",
          hintEn: "Rough type from colour · O hottest, M coolest",
        },
        {
          labelKo: "적경",
          labelEn: "Right ascension",
          value: formatRa(ra),
          hintKo: "하늘에 그은 경도 (J2000)",
          hintEn: "Longitude on the sky (J2000)",
        },
        {
          labelKo: "적위",
          labelEn: "Declination",
          value: formatDec(dec),
          hintKo: "하늘에 그은 위도 (J2000)",
          hintEn: "Latitude on the sky (J2000)",
        },
        ...(m?.hip
          ? [
              {
                labelKo: "히파르코스 번호",
                labelEn: "Hipparcos",
                value: `HIP ${m.hip}`,
                hintKo: "인공위성으로 잰 성표의 번호",
                hintEn: "Number in the satellite-measured catalogue",
              },
            ]
          : []),
      ];

      return {
        kind: "star",
        eyebrow: eyebrowParts.length ? eyebrowParts.join(" · ") : t("항성", "Star"),
        title,
        description,
        facts,
      };
    },
    [catalog, starMeta, constellations, lang, t],
  );

  /**
   * 별자리를 열면 그쪽으로 돌아보며 확대하고, 닫으면 원래 자리로 돌아온다.
   *
   * ⚠️ 지평선 아래 별자리에는 적용하지 않는다. 라벨을 눌러 여는 경우가 있는데,
   *    그때 발밑으로 카메라를 돌리면 바다만 보이고 사용자는 길을 잃는다.
   */
  const frameConstellation = useCallback(
    (id: string) => {
      const cmd = activeCmd();
      const c = constellations.find((x) => x.id === id);
      if (!cmd || !c) return;

      const v = radecToVec3(c.labelRa, c.labelDec, 1).applyMatrix4(skyMatRef.current);
      const { az, alt } = worldToAltAz(v);
      if (alt < 6) return;

      // 특성 각크기 ≈ √면적. 여백을 15%만 남기고 최대 배율까지 열어 둔다 —
      // 작은 별자리는 거의 최대치(×8)까지 들어가고, 허큘리스처럼 큰 것은
      // 화면을 넘지 않는 선에서 멈춘다.
      const sizeDeg = Math.sqrt(c.areaSqDeg);
      const zoom = THREE.MathUtils.clamp(65 / (sizeDeg * 1.15), 1, 8);

      // 되돌아올 자리는 '처음 연 시점'만 기억한다. 별자리를 연달아 열 때
      // 매번 덮어쓰면 확대된 상태가 원점이 돼 영영 못 돌아온다.
      if (!viewBeforeRef.current) viewBeforeRef.current = cmd.get();
      cmd.set({ az, alt, zoom });
      // 보는 동안 하늘이 흘러가 버리지 않게 붙들어 둔다. 끌면 조금 딸려 오다
      // 놓으면 돌아온다 — 닫기(✕)를 눌러야 풀린다.
      cmd.lock({ az, alt });
    },
    [constellations, activeCmd],
  );

  const restoreView = useCallback(() => {
    const cmd = activeCmd();
    const before = viewBeforeRef.current;
    viewBeforeRef.current = null;
    if (!cmd) return;
    cmd.unlock();
    if (before) cmd.set(before);
  }, [activeCmd]);

  const closeSelection = useCallback(() => {
    setSelected(null);
    setSelectedBody(null);
    setSelectedStar(null);
    setActiveConstellation(null);
    restoreView();
  }, [restoreView]);

  const selectedRef = useRef<SkyObject | null>(null);
  useEffect(() => {
    selectedRef.current = selected;
  }, [selected]);

  const constellationToObject = useCallback(
    (id: string): SkyObject | null => {
      const c = constellations.find((x) => x.id === id);
      if (!c || !catalog) return null;

      const indices = [...new Set(c.segments)];
      // 별자리 선을 이루는 별들. 밝은 순으로 정렬해 위에서부터 읽히게 한다.
      const members = indices
        .map((i) => {
          const m = starMeta[i];
          const desig = m?.bayer ?? m?.flam ?? m?.desig ?? null;
          return {
            name: m?.name
              ? localStarName(m.name, lang)
              : desig
                ? `${desig} ${c.nameGen}`
                : `HIP ${m?.hip ?? "—"}`,
            desig: m?.name && desig ? `${desig} ${c.nameGen}` : null,
            mag: catalog.mag[i],
          };
        })
        .sort((a, b) => a.mag - b.mag)
        .slice(0, 12);

      const brightest = c.brightest >= 0 ? starMeta[c.brightest] : undefined;
      const monthName =
        c.bestMonth == null
          ? null
          : lang === "ko"
            ? `${c.bestMonth}월`
            : new Date(2026, c.bestMonth - 1, 1).toLocaleString("en-US", { month: "long" });

      const ko = lang === "ko";
      const moons = c.areaSqDeg / MOON_DISC_SQ_DEG;
      const moonCount = moons >= 1000 ? Math.round(moons / 100) * 100 : Math.round(moons / 10) * 10;
      // 약어가 라틴어 이름과 같으면(Leo · Leo) 한 번만 적는다
      const sameAbbr = c.nameLat.toLowerCase() === c.id.toLowerCase();
      const brightestName = brightest?.name
        ? localStarName(brightest.name, lang)
        : (brightest?.desig ?? "—");

      // '언제 보이나 → 무엇으로 찾나 → 얼마나 큰가' 순서. 이름 정보는 맨 아래다 —
      // 하늘을 보러 온 사람이 처음 묻는 건 라틴어 소유격이 아니다.
      const facts: SkyFact[] = [
        ...(monthName
          ? [
              {
                labelKo: "보기 좋은 때",
                labelEn: "Best seen",
                value: monthName,
                prose: true,
                hintKo: "저녁 9시 무렵 가장 높이 뜨는 달",
                hintEn: "When it stands highest around 9 p.m.",
              },
            ]
          : []),
        ...(c.brightest >= 0
          ? [
              {
                labelKo: "가장 밝은 별",
                labelEn: "Brightest star",
                value: brightestName,
                prose: true,
                hintKo: `${formatMag(catalog.mag[c.brightest])}등급`,
                hintEn: `Magnitude ${formatMag(catalog.mag[c.brightest])}`,
              },
            ]
          : []),
        {
          labelKo: "넓이",
          labelEn: "Area",
          value: ko
            ? `${c.areaSqDeg.toLocaleString()}제곱도`
            : `${c.areaSqDeg.toLocaleString()} sq deg`,
          hintKo: `88개 중 ${c.areaRank}번째로 넓다 · 보름달 약 ${moonCount.toLocaleString()}개`,
          hintEn: `${ordinal(c.areaRank)} largest of 88 · about ${moonCount.toLocaleString()} full moons`,
        },
        { labelKo: "그림을 이루는 별", labelEn: "Stars in figure", value: `${indices.length}` },
        {
          labelKo: "라틴어 이름",
          labelEn: "Latin name",
          value: c.nameLat,
          prose: true,
          ...(sameAbbr ? {} : { hintKo: `약어 ${c.id}`, hintEn: `Abbreviated ${c.id}` }),
        },
        {
          labelKo: "소유격",
          labelEn: "Genitive",
          value: c.nameGen,
          prose: true,
          hintKo: `별 이름에 붙는 꼴 · 예: α ${c.nameGen}`,
          hintEn: `Used in star names, e.g. α ${c.nameGen}`,
        },
      ];

      return {
        kind: "constellation",
        eyebrow: sameAbbr ? c.nameLat : `${c.nameLat} · ${c.id}`,
        title: ko ? c.nameKo : c.nameEn,
        description: loreOf(c.id, lang) ?? undefined,
        figure: buildFigure(c.segments, catalog.positions, catalog.mag) ?? undefined,
        members,
        facts,
      };
    },
    [constellations, catalog, starMeta, lang],
  );

  // ── 선택 ────────────────────────────────────────────────────────────
  const anchors = useMemo(
    () =>
      constellations.map((c) => ({
        id: c.id,
        name: lang === "ko" ? c.nameKo : c.nameEn,
        rank: c.rank,
        vec: radecToVec3(c.labelRa, c.labelDec, 1),
      })),
    [constellations, lang],
  );

  /**
   * 화면 좌표(NDC)에 해·달·행성이 있는가. 가장 가까운 것을 돌려준다.
   * 별보다 먼저 본다 — 행성 바로 뒤에 별이 겹쳐 있어도 사람이 누른 건 행성이다.
   */
  const pickBody = useCallback((ndcX: number, ndcY: number): SolarBody | null => {
    const cam = cameraRef.current as THREE.PerspectiveCamera | null;
    if (!cam || !layersRef.current.bodies) return null;
    const w = rootRef.current?.clientWidth || window.innerWidth;
    const h = rootRef.current?.clientHeight || window.innerHeight;
    const v = bodyVec.current;
    let best: SolarBody | null = null;
    let bestD = Infinity;
    for (const b of bodiesRef.current) {
      radecToVec3(b.ra, b.dec, 1, v).applyMatrix4(skyMatRef.current);
      if (v.y < BODY_HORIZON) continue;
      v.multiplyScalar(100).project(cam);
      if (v.z > 1) continue;
      const d = Math.hypot(((v.x - ndcX) * w) / 2, ((v.y - ndcY) * h) / 2);
      // 해·달은 원반 전체가 과녁이다
      const discPx = cam.fov > 0 ? (b.angularDiameter / 2 / cam.fov) * h : 0;
      if (d <= Math.max(BODY_HIT_PX, discPx + 6) && d < bestD) {
        best = b;
        bestD = d;
      }
    }
    return best;
  }, []);

  const bodyToObject = useCallback(
    (b: SolarBody): SkyObject => {
      const ko = lang === "ko";
      const date = new Date(simTimeRef.current || Date.now());
      const { az, alt } = worldToAltAz(
        radecToVec3(b.ra, b.dec, 1).applyMatrix4(skyMatRef.current),
      );
      let conId: string | null = null;
      try {
        // ⚠️ Constellation()은 RA를 '시간' 단위로 받는다.
        conId = iauConstellation(b.ra / 15, b.dec).symbol;
      } catch {
        conId = null;
      }
      const con = conId ? constellations.find((c) => c.id === conId) : undefined;
      const conName = con ? (ko ? con.nameKo : con.nameEn) : null;
      const kind = bodyKind(b.id);
      const kindLabel =
        kind === "star" ? t("항성", "Star") : kind === "satellite" ? t("위성", "Satellite") : t("행성", "Planet");
      const visible = alt > -0.5;
      const vis = bodyVisibility(b.id, date, lang);
      const brightness = b.id === "sun" ? null : visibilityOf(b.mag);
      const lightTime = formatLightTime(b.distAu * AU_LIGHT_SEC, lang);

      const facts: SkyFact[] = [
        ...(NAVIGATIONAL_PLANETS.has(b.id)
          ? [
              {
                labelKo: "천측 항법 행성",
                labelEn: "Navigational planet",
                value: t("항해력 4행성", "Almanac's 4"),
                prose: true,
                hintKo: "항해력에 위치가 실려 있어 별처럼 잰다",
                hintEn: "Listed in the almanac and measured like a star",
              },
            ]
          : []),
        ...(b.id === "moon" && b.phase != null
          ? [
              {
                labelKo: "모양",
                labelEn: "Phase",
                value: moonPhaseName(date, lang),
                prose: true,
                hintKo: `햇빛 받는 면 ${Math.round(b.phase * 100)}%`,
                hintEn: `${Math.round(b.phase * 100)}% lit`,
              },
            ]
          : []),
        {
          labelKo: "지금 위치",
          labelEn: "Right now",
          value: visible
            ? ko
              ? `${cardinal(az, "ko")}쪽 · 높이 ${Math.round(alt)}°`
              : `${cardinal(az, "en")} · ${Math.round(alt)}° up`
            : t("지평선 아래", "Below the horizon"),
          prose: true,
          hintKo: visible ? "지평선에서 잰 방향과 높이" : "지금은 땅 아래에 있어 보이지 않는다",
          hintEn: visible ? "Direction and height above the horizon" : "Not visible from here right now",
        },
        ...(vis
          ? [
              {
                labelKo: "보이는 때",
                labelEn: "When to look",
                value: vis.value,
                prose: true,
                hintKo: ko ? vis.hint : undefined,
                hintEn: ko ? undefined : vis.hint,
              },
            ]
          : []),
        {
          labelKo: "밝기",
          labelEn: "Brightness",
          value: ko ? `${formatMag(b.mag)}등급` : `mag ${formatMag(b.mag)}`,
          hintKo: brightness
            ? `${brightness.ko} · 숫자가 작을수록 밝다`
            : "하늘에서 가장 밝다 · 숫자가 작을수록 밝다",
          hintEn: brightness
            ? `${brightness.en.charAt(0).toUpperCase()}${brightness.en.slice(1)} · lower is brighter`
            : "The brightest thing in the sky · lower is brighter",
        },
        ...(conName
          ? [
              {
                labelKo: "머무는 별자리",
                labelEn: "In front of",
                value: conName,
                prose: true,
                hintKo:
                  b.id === "sun"
                    ? "해 뒤에 있는 별자리. 낮이라 실제로는 보이지 않는다"
                    : b.id === "moon"
                      ? "하루에 약 13°씩 동쪽으로 옮겨 간다"
                      : "별자리 사이를 천천히 옮겨 다닌다",
                hintEn:
                  b.id === "sun"
                    ? "The stars behind the Sun, hidden by daylight"
                    : b.id === "moon"
                      ? "Moves about 13° east every day"
                      : "Drifts slowly from one constellation to the next",
              },
            ]
          : []),
        {
          labelKo: "지구에서 거리",
          labelEn: "Distance",
          value: formatDistanceKm(b.distAu * AU_KM, lang),
          prose: true,
          hintKo: `지금 보는 빛은 ${lightTime} 전에 떠났다`,
          hintEn: `The light you see left ${lightTime} ago`,
        },
      ];

      return {
        kind: "body",
        eyebrow: conName ? `${kindLabel} · ${conName}` : kindLabel,
        title: ko ? b.nameKo : b.nameEn,
        description: bodyLore(b.id, lang) ?? undefined,
        image: {
          src: asset(`/images/bodies/${b.id}.jpg`),
          alt: ko ? `${b.nameKo} 사진` : `${b.nameEn}`,
          credit: ko ? "사진: NASA" : "Image: NASA",
        },
        facts,
      };
    },
    [constellations, lang, t, simTimeRef],
  );

  const openBody = useCallback(
    (b: SolarBody) => {
      setSelected(bodyToObject(b));
      setSelectedBody(b.id);
      setSelectedStar(null);
      setActiveConstellation(null);
    },
    [bodyToObject],
  );

  /** 카탈로그 인덱스의 별을 연다. 판정(selectAt)과 검색이 같은 길을 쓴다. */
  const openStar = useCallback(
    (index: number): boolean => {
      if (!catalog) return false;
      const obj = starToObject(index);
      if (!obj) return false;
      setSelected(obj);
      setSelectedBody(null);
      setSelectedStar(index);
      // 선택한 별이 속한 별자리 선을 함께 강조한다
      const p = catalog.positions;
      const ra = ((Math.atan2(p[index * 3 + 1], p[index * 3]) * 180) / Math.PI + 360) % 360;
      const dec = (Math.asin(THREE.MathUtils.clamp(p[index * 3 + 2], -1, 1)) * 180) / Math.PI;
      try {
        setActiveConstellation(iauConstellation(ra / 15, dec).symbol);
      } catch {
        setActiveConstellation(starMeta[index]?.con ?? null);
      }
      return true;
    },
    [catalog, starToObject, starMeta],
  );

  const selectAt = useCallback(
    (ndcX: number, ndcY: number) => {
      const camera = cameraRef.current;
      if (!camera || !catalog) return;
      const body = pickBody(ndcX, ndcY);
      if (body) {
        openBody(body);
        return;
      }
      setSelectedBody(null);
      const hit = pickStar(ndcX, ndcY, camera, skyMatRef.current, catalog, {
        fovDeg: fovRef.current,
        viewportH: rootRef.current?.clientHeight || window.innerHeight,
        zoom: zoomRef.current,
      });
      if (hit && openStar(hit.index)) return;
      // 별이 안 잡히면 별자리로 폴백 — 오리온 별 사이 빈 하늘을 조준해도
      // 오리온이 열려야 한다.
      setSelectedStar(null);

      // ⚠️ 라벨 앵커에서 가장 가까운 것을 찾으면 안 된다. 앵커는 별자리의
      //    '중심점'이라, 큰 별자리 안을 눌러도 중심이 멀면 아무것도 안 열린다.
      //    IAU 경계는 하늘을 빈틈없이 덮으므로 방향만 알면 정확히 하나가 나온다.
      const { ra, dec, sinAlt } = aimRaDec(camera, skyMatRef.current, ndcX, ndcY);
      let cid: string | null = null;
      // 바다를 누른 것이라면 열 것이 없다
      if (sinAlt > -0.03) {
        try {
          cid = iauConstellation(ra / 15, dec).symbol;
        } catch {
          cid = null;
        }
      }
      if (cid) {
        setActiveConstellation(cid);
        setSelected(constellationToObject(cid));
        frameConstellation(cid);
      } else {
        setSelected(null);
        setActiveConstellation(null);
        restoreView();
      }
    },
    [catalog, openStar, constellationToObject, frameConstellation, restoreView, pickBody, openBody],
  );

  /**
   * 주먹 쥐었다 펴기. 같은 손짓이 열기와 닫기를 겸한다 — 동작을 두 개 외우게
   * 하는 것보다, '한 번 더 하면 되돌아간다'가 배울 게 없다.
   * 여는 자리는 손이 아니라 조준선(화면 중앙)이다. 손은 공중에 있어서 정밀하게
   * 가리킬 수 없고, 하늘을 조준선으로 끌어오는 쪽이 정확하다.
   */
  const handleGrasp = useCallback(() => {
    if (selectedRef.current) closeSelection();
    else selectAt(0, 0);
  }, [closeSelection, selectAt]);

  // ── 검색 ────────────────────────────────────────────────────────────
  const searchItems = useMemo<SearchItem[]>(() => {
    const ko = lang === "ko";
    const out: SearchItem[] = [];
    for (const b of BODY_NAMES) {
      out.push({
        key: `b:${b.id}`,
        kind: "body",
        id: b.id,
        label: ko ? b.ko : b.en,
        alt: null,
        terms: [b.ko, b.en, b.id].map(normalizeTerm),
        weight: -10,
      });
    }
    for (const c of constellations) {
      const label = ko ? c.nameKo : c.nameEn;
      out.push({
        key: `c:${c.id}`,
        kind: "constellation",
        id: c.id,
        label,
        alt: c.nameLat !== label ? c.nameLat : null,
        terms: [c.nameKo, c.nameEn, c.nameLat, c.id].map(normalizeTerm),
        weight: c.rank,
      });
    }
    if (catalog) {
      for (const [k, m] of Object.entries(starMeta)) {
        if (!m?.name) continue;
        const i = Number(k);
        const label = localStarName(m.name, lang);
        out.push({
          key: `s:${i}`,
          kind: "star",
          id: i,
          label,
          alt: label !== m.name ? m.name : null,
          terms: [m.name, localStarName(m.name, "ko")].map(normalizeTerm),
          weight: catalog.mag[i],
        });
      }
    }
    return out;
  }, [constellations, starMeta, catalog, lang]);

  /** 검색 대상의 J2000 적경·적위(도). 해·달·행성은 지금 위치. */
  const raDecOf = useCallback(
    (it: SearchItem): { ra: number; dec: number } | null => {
      if (it.kind === "body") {
        const b = bodiesRef.current.find((x) => x.id === it.id);
        return b ? { ra: b.ra, dec: b.dec } : null;
      }
      if (it.kind === "constellation") {
        const c = constellations.find((x) => x.id === it.id);
        return c ? { ra: c.labelRa, dec: c.labelDec } : null;
      }
      if (!catalog) return null;
      const i = it.id as number;
      const p = catalog.positions;
      return {
        ra: ((Math.atan2(p[i * 3 + 1], p[i * 3]) * 180) / Math.PI + 360) % 360,
        dec: (Math.asin(THREE.MathUtils.clamp(p[i * 3 + 2], -1, 1)) * 180) / Math.PI,
      };
    },
    [constellations, catalog],
  );

  const azAltOf = useCallback(
    (it: SearchItem) => {
      const rd = raDecOf(it);
      if (!rd) return null;
      return worldToAltAz(radecToVec3(rd.ra, rd.dec, 1).applyMatrix4(skyMatRef.current));
    },
    [raDecOf],
  );

  const locateItem = useCallback(
    (it: SearchItem) => {
      const p = azAltOf(it);
      if (!p) return { up: false, text: "" };
      if (p.alt <= 0) return { up: false, text: t("지평선 아래", "Below horizon") };
      return {
        up: true,
        text:
          lang === "ko"
            ? `${cardinal(p.az, "ko")}쪽 ${Math.round(p.alt)}°`
            : `${cardinal(p.az, "en")} ${Math.round(p.alt)}°`,
      };
    },
    [azAltOf, lang, t],
  );

  /** 검색어가 비었을 때: 지금 떠 있는 해·달·행성 → 밝은 별 → 이름난 별자리. */
  const suggestItems = useCallback(() => {
    const up = (it: SearchItem) => (azAltOf(it)?.alt ?? -1) > 3;
    const bodies = searchItems.filter(
      (it) =>
        it.kind === "body" &&
        up(it) &&
        (bodiesRef.current.find((b) => b.id === it.id)?.mag ?? 99) < 6.5,
    );
    const stars = searchItems
      .filter((it) => it.kind === "star" && it.weight < 1.5 && up(it))
      .sort((a, b) => a.weight - b.weight)
      .slice(0, 5);
    const cons = searchItems
      .filter((it) => it.kind === "constellation" && up(it))
      .sort((a, b) => a.weight - b.weight)
      .slice(0, 5);
    return [...bodies, ...stars, ...cons];
  }, [searchItems, azAltOf]);

  const pickSearch = useCallback(
    (it: SearchItem) => {
      setSearchOpen(false);
      if (it.kind === "constellation") {
        const id = it.id as string;
        setSelectedBody(null);
        setSelectedStar(null);
        setActiveConstellation(id);
        setSelected(constellationToObject(id));
        frameConstellation(id);
      } else if (it.kind === "star") {
        openStar(it.id as number);
      } else {
        const b = bodiesRef.current.find((x) => x.id === it.id);
        if (b) openBody(b);
      }

      const p = azAltOf(it);
      if (!p) return;
      if (p.alt > 0) {
        // 별자리는 frameConstellation이 이미 돌아봤다(넓이에 맞춘 배율까지)
        if (it.kind === "constellation") return;
        const cmd = activeCmd();
        if (!cmd) return;
        // 닫으면 원래 보던 자리로 돌아온다(restoreView)
        if (!viewBeforeRef.current) viewBeforeRef.current = cmd.get();
        cmd.set({ az: p.az, alt: p.alt, zoom: Math.max(cmd.get().zoom, 2) });
        return;
      }

      // 지평선 아래 — 돌아볼 수 없으니 언제 어디서 뜨는지 말해 준다
      const rd = raDecOf(it);
      const now = new Date(simTimeRef.current || Date.now());
      const rise = rd
        ? nextRise(it.kind === "body" ? { id: it.id as string } : rd, now, observer.lat, observer.lon)
        : null;
      const name = it.label;
      if (!rise) {
        setNotice(
          t(
            `${name}${josa(name, "은", "는")} 이 위도에서는 지평선 위로 뜨지 않습니다.`,
            `${name} never rises at this latitude.`,
          ),
        );
      } else {
        const until = formatUntil((rise.date.getTime() - now.getTime()) / 60000, lang);
        setNotice(
          lang === "ko"
            ? `${name}${josa(name, "은", "는")} 지금 지평선 아래에 있습니다. ${until} ${cardinal(rise.az, "ko")}쪽에서 뜹니다.`
            : `${name} is below the horizon. It rises in the ${cardinal(rise.az, "en")} ${until}.`,
        );
      }
    },
    [
      constellationToObject,
      frameConstellation,
      openStar,
      openBody,
      azAltOf,
      raDecOf,
      activeCmd,
      simTimeRef,
      observer.lat,
      observer.lon,
      lang,
      t,
    ],
  );

  // 안내 한 줄은 6초 뒤 걷힌다
  useEffect(() => {
    if (!notice) return;
    const id = setTimeout(() => setNotice(null), 6000);
    return () => clearTimeout(id);
  }, [notice]);

  // '/' 또는 ⌘K·Ctrl+K로 검색을 연다. 입력 중일 때는 가로채지 않는다.
  useEffect(() => {
    if (stage !== "sky") return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable)) return;
      if (e.key === "/" || ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k")) {
        e.preventDefault();
        setSearchOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [stage]);

  // ── 조준선 (150ms) ──────────────────────────────────────────────────
  // 별 스냅과 별자리 조준을 한 루프에서 본다. 둘 다 '화면 중앙에 뭐가 있나'라는
  // 같은 질문이고, 타이머를 둘로 나누면 두 표시가 서로 어긋난 프레임에 바뀐다.
  useEffect(() => {
    if (stage !== "sky" || !catalog) return;
    const id = setInterval(() => {
      const camera = cameraRef.current;
      if (!camera) return;

      // 레티클도 같은 규칙을 쓴다 — 커지는 조건과 눌렀을 때 열리는 조건이
      // 다르면 '커졌는데 안 열린다'가 된다. 행성이 먼저다(selectAt과 같은 순서).
      const body = pickBody(0, 0);
      setAimedBody(body?.id ?? null);
      const hit = body
        ? null
        : pickStar(0, 0, camera, skyMatRef.current, catalog, {
        fovDeg: fovRef.current,
        viewportH: rootRef.current?.clientHeight || window.innerHeight,
        zoom: zoomRef.current,
      });
      if (body) {
        setSnapped(lang === "ko" ? body.nameKo : body.nameEn);
      } else if (hit) {
        const m = starMeta[hit.index];
        const con = m?.con ? constellations.find((c) => c.id === m.con) : undefined;
        setSnapped(
          m?.name ? localStarName(m.name, lang) : starDisplayName(m, con?.nameGen ?? null),
        );
      } else {
        setSnapped(null);
      }

      const { ra, dec, sinAlt } = aimRaDec(camera, skyMatRef.current);

      // 지평선 아래를 보고 있으면 조준할 게 없다. 발밑의 별자리를 밝히는 건
      // 항법으로 아무 의미가 없고, 어차피 지평선 아래는 라벨도 안 뜬다.
      if (sinAlt < -0.03) {
        setAimed(null);
        return;
      }

      let cid: string | null = null;
      try {
        cid = iauConstellation(ra / 15, dec).symbol;
      } catch {
        cid = null;
      }
      setAimed((prev) => {
        if (prev?.id === cid) return prev;
        if (!cid) return null;
        const c = constellations.find((x) => x.id === cid);
        if (!c) return null;
        // 미리보기는 첫 문장까지만. 전체 설명은 열었을 때 읽는 것이고,
        // 여기서 길어지면 조준선을 옮길 때마다 화면이 시끄러워진다.
        const lore = loreOf(cid, lang);
        const teaser = lore ? (lore.split(/(?<=[.。])\s/)[0] ?? null) : null;
        return { id: cid, name: lang === "ko" ? c.nameKo : c.nameEn, teaser };
      });
    }, 150);
    return () => clearInterval(id);
  }, [stage, catalog, starMeta, constellations, lang, pickBody]);

  // ── 렌더 ────────────────────────────────────────────────────────────
  if (loadError) {
    return (
      <PermissionCard
        title={t("성표를 불러오지 못했습니다", "The catalogue didn't load")}
        body={t(
          "연결 상태를 확인하고 다시 시도하세요.",
          "Check your connection and try again.",
        )}
        ctaLabel={t("다시 시도", "Retry")}
        onCta={() => window.location.reload()}
      />
    );
  }

  if (stage === "loading") {
    return (
      <div className="fixed inset-0 flex items-center justify-center bg-background">
        <motion.p
          className="type-eyebrow text-muted"
          animate={{ opacity: [1, 0.35, 1] }}
          transition={{ duration: 2.4, repeat: Infinity, ease: "easeInOut" }}
        >
          {t("성표를 읽는 중", "Reading the catalogue")}
        </motion.p>
      </div>
    );
  }

  if (stage === "location") {
    return (
      <LocationPicker
        open
        firstRun={!locationConfirmed}
        lat={observer.lat}
        lon={observer.lon}
        label={observer.label}
        gpsStatus={observer.gpsStatus}
        gpsFix={observer.gpsFix}
        onPick={(la, lo, name) =>
          observer.setLocation(la, lo, "manual", name ?? undefined)
        }
        onUseGps={() => void observer.requestGps()}
        onConfirm={() => {
          setLocationConfirmed(true);
          setStage("intro");
        }}
        // 전체 리로드가 아니라 클라이언트 라우팅. 성표·모델을 다시 받을 이유가 없다.
        onBack={() => router.push("/")}
      />
    );
  }

  if (stage === "intro") {
    const busy = hand.status === "pending" || hand.status === "loading";
    const modes = [
      {
        id: "hand" as const,
        name: t("손동작", "Hand motion"),
        does: t(
          "카메라 앞에서 손을 움직여 하늘을 둘러봅니다.",
          "Move your hand in front of the camera to look around.",
        ),
        icon: (
          // 펼친 손 — 선 아이콘. 이모지는 OS마다 모양이 달라 선 UI와 섞이지 않는다.
          <>
            <path d="M7 11V5.5a1.2 1.2 0 0 1 2.4 0V10" />
            <path d="M9.4 9.5V4a1.2 1.2 0 0 1 2.4 0v5.5" />
            <path d="M11.8 9.5V5a1.2 1.2 0 0 1 2.4 0v6" />
            <path d="M14.2 8.5a1.2 1.2 0 0 1 2.4 0v4.6c0 2.8-2 5-5 5H10c-1.6 0-2.6-.7-3.6-2L3.6 12.4a1.3 1.3 0 0 1 2-1.6L7 12.4V9" />
          </>
        ),
      },
      {
        id: "mouse" as const,
        name: t("마우스·터치", "Mouse or touch"),
        does: t(
          "끌어서 하늘을 돌리고, 휠로 확대하고, 눌러서 자세히 봅니다.",
          "Drag to turn the sky, scroll to zoom, click to look closer.",
        ),
        icon: (
          // 커서 화살표
          <path d="M5 3l11 5.2-4.8 1.7L9.5 15 5 3z" />
        ),
      },
    ];
    return (
      <AnimatePresence mode="wait">
        <PermissionCard
          key="intro"
          eyebrow={t("천측 항법 · 조작 방식", "Celestial navigation · Controls")}
          title={t("어떻게 항해할까요?", "How do you want to sail?")}
          body={t("언제든 다시 고를 수 있습니다.", "You can change this at any time.")}
          onBack={() => setStage("location")}
          backLabel={t("위치 다시 고르기", "Choose another place")}
          // 두 방식 모두 두 줄짜리 안내를 둔다. 한쪽이 비면 선택을 바꿀 때마다
          // 아래의 '계속하기' 버튼이 위아래로 튀어서, 누르려던 손이 빗나간다.
          rationale={
            inputMode === "hand"
              ? t(
                  "카메라는 손을 읽는 데만 씁니다. 영상은 화면에 띄우지 않고 기기 밖으로 보내지도 않습니다.",
                  "The camera is used only to read your hand. The video is never shown and never leaves your device.",
                )
              : t(
                  "카메라를 켜지 않고, 권한도 묻지 않습니다. 나중에 화면의 손 버튼으로 손동작을 켤 수 있습니다.",
                  "The camera stays off and no permission is asked. You can turn on hand motion later from the hand button.",
                )
          }
          ctaLabel={
            busy ? t("준비 중…", "Getting ready…") : t("계속하기", "Continue")
          }
          onCta={() => {
            if (busy) return;
            if (inputMode === "hand") void enter();
            else enterWithoutHand();
          }}
        >
          <motion.div
            role="radiogroup"
            aria-label={t("조작 방식", "Controls")}
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5, delay: 0.16, ease: [0.22, 1, 0.36, 1] }}
            className="mt-8 grid grid-cols-2 gap-3 text-left"
          >
            {modes.map((m) => {
              const on = inputMode === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => setInputMode(m.id)}
                  className={`flex flex-col rounded-2xl border px-4 py-5 text-left transition-colors duration-300 ${
                    on
                      ? "border-foreground"
                      : "border-hairline hover:border-foreground-mute"
                  }`}
                >
                  <span
                    className={`flex h-11 w-11 items-center justify-center rounded-full border transition-colors duration-300 ${
                      on ? "border-foreground" : "border-hairline"
                    }`}
                    aria-hidden
                  >
                    <svg
                      viewBox="0 0 20 20"
                      width="20"
                      height="20"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      {m.icon}
                    </svg>
                  </span>
                  <span className="type-caption mt-4 block font-medium text-foreground">
                    {m.name}
                  </span>
                  <span className="type-caption mt-1 block text-xs text-muted">{m.does}</span>
                </button>
              );
            })}
          </motion.div>
        </PermissionCard>
      </AnimatePresence>
    );
  }

  if (stage === "hand-failed") {
    const s = hand.status;
    const title =
      s === "insecure"
        ? t("보안 연결이 필요합니다", "This needs a secure connection")
        : s === "denied"
          ? t("카메라를 열지 못했습니다", "The camera didn't open")
          : s === "busy"
            ? t("카메라가 사용 중입니다", "The camera is in use")
            : s === "failed"
              ? t("손 인식 모델을 불러오지 못했습니다", "The hand model didn't load")
              : t("이 기기에서는 손 인식이 안 됩니다", "Hand tracking won't run here");
    const body =
      s === "insecure"
        ? t(
            "브라우저는 보안 연결에서만 카메라를 엽니다. localhost나 https로 접속하면 손 인식이 켜집니다.",
            "Browsers only open the camera over a secure connection. Load this page on localhost or over https.",
          )
        : s === "busy"
          ? t(
              "카메라를 쓰는 다른 앱을 닫고 다시 시도하세요.",
              "Close whatever else is using the camera, then try again.",
            )
          : t(
              "손 인식 없이도 드래그와 휠로 하늘을 둘러볼 수 있습니다.",
              "You can still sail the sky by dragging and scrolling.",
            );

    return (
      <AnimatePresence mode="wait">
      <PermissionCard
        key="hand-failed"
        eyebrow={t("손 인식", "Hand tracking")}
        title={title}
        body={body}
        ctaLabel={t("손 없이 항해하기", "Sail without hand tracking")}
        onCta={enterWithoutHand}
        secondaryLabel={t("다시 시도", "Try again")}
        onSecondary={() => void enter()}
      />
      </AnimatePresence>
    );
  }

  return (
    <motion.div
      ref={rootRef}
      className="immersive-root"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
    >
      {/*
        인식 입력 전용 <video>. 화면에는 절대 보이지 않지만 DOM에는 있어야
        프레임이 디코딩된다. display:none으로 두면 일부 브라우저가 디코딩을
        멈춰 인식이 통째로 죽는다 — 그래서 1px 투명으로 숨긴다.
      */}
      <video
        // ⚠️ 콜백 ref다. 이 요소는 하늘 화면에서만 마운트되므로, 붙는 순간
        //    스트림을 연결해야 한다 (useHandTracking의 attachVideo 참조).
        ref={hand.attachVideo}
        playsInline
        muted
        autoPlay
        disablePictureInPicture
        aria-hidden
        className="pointer-events-none absolute h-px w-px opacity-0"
        style={{ top: 0, left: 0 }}
      />

      {catalog && (
        <SkyCanvas
          catalog={catalog}
          constellations={constellations}
          boundaries={boundaries}
          milkyway={milkyway}
          lat={observer.lat}
          lon={observer.lon}
          timeRef={observer.simTimeRef}
          quatRef={quatRef}
          fovRef={fovRef}
          skyMatRef={skyMatRef}
          cameraRef={cameraRef}
          initialFov={initialFov}
          transparent={false}
          saturation={nightMode ? 0 : 0.55}
          nightMode={nightMode}
          layers={layers}
          activeConstellation={activeConstellation}
        followTauRef={followTauRef}
        aimedConstellation={aimed?.id ?? null}
        selectedStar={selectedStar}
          onOrient={onOrient}
        />
      )}

      {/* 제스처/탭 오버레이. 손 인식이 꺼졌을 때만 포인터를 받는다.
          z-0으로 캔버스 바로 위에만 있어야 한다 — 이보다 높으면 별자리 라벨
          버튼을 덮어서 클릭이 통째로 먹히지 않는다. */}
      <div
        ref={overlayRef}
        className="absolute inset-0 z-0"
        style={{ touchAction: "none", pointerEvents: handOn ? "none" : "auto" }}
      />

      <HandControls
        handRef={hand.handRef}
        quatRef={quatRef}
        fovRef={fovRef}
        zoomRef={zoomRef}
        followTauRef={followTauRef}
        commandRef={handCmdRef}
        feedbackRef={handFeedbackRef}
        enabled={handOn}
        onGrasp={handleGrasp}
        onAction={setAction}
      />

      <VirtualControls
        commandRef={viewCmdRef}
        followTauRef={followTauRef}
        targetRef={overlayRef}
        quatRef={quatRef}
        fovRef={fovRef}
        zoomRef={zoomRef}
        enabled={!handOn}
        // 손 인식이 꺼져 있으면 HandControls가 안 돌아 배율 표시가 1.0에 멈춘다.
        // 폴백 모드에서도 휠 줌이 HUD에 반영되어야 한다.
        onZoomChange={handleZoomChange}
        onTap={selectAt}
      />

      <HandModel
        landmarksRef={hand.landmarksRef}
        handednessRef={hand.handednessRef}
        active={handOn}
        nightMode={nightMode}
      />

      <HandOverlay
        landmarksRef={hand.landmarksRef}
        handRef={hand.handRef}
        feedbackRef={handFeedbackRef}
        active={handOn}
        nightMode={nightMode}
      />

      {layers.labels && (
        <ConstellationLabels
          anchors={anchors}
          skyMatRef={skyMatRef}
          cameraRef={cameraRef}
          containerRef={rootRef}
          nightMode={nightMode}
          activeId={activeConstellation}
          aimedId={aimed?.id ?? null}
          onAimLabel={setAimedLabel}
          onSelect={(id) => {
            setActiveConstellation(id);
            setSelectedStar(null);
            setSelected(constellationToObject(id));
            frameConstellation(id);
          }}
        />
      )}

      {layers.bodies && (
        <BodyLabels
          bodiesRef={bodiesRef}
          skyMatRef={skyMatRef}
          cameraRef={cameraRef}
          containerRef={rootRef}
          lang={lang}
          activeId={selectedBody}
          onSelect={(id) => {
            const b = bodiesRef.current.find((x) => x.id === id);
            if (b) openBody(b);
          }}
        />
      )}

      <CompassStrip readoutRef={readoutRef} reference="true" />
      <AltitudeLadder readoutRef={readoutRef} />

      {/* 나가기. 설정 안에만 두면 처음 온 사람은 홈으로 돌아가는 길을 못 찾는다.
          뒤로 가는 동작은 왼쪽 위라는 규약을 위치 화면·안내 카드와 같이 따른다. */}
      <button
        type="button"
        onClick={() => router.push("/")}
        aria-label={t("홈으로 나가기", "Back to home")}
        title={t("홈으로 나가기", "Back to home")}
        className="pointer-events-auto absolute top-16 z-30 flex h-10 w-10 items-center justify-center rounded-full border border-hairline bg-surface/70 backdrop-blur-md transition-colors hover:border-foreground"
        style={{ left: "calc(env(safe-area-inset-left) + 10px)" }}
      >
        <svg
          viewBox="0 0 20 20"
          width="16"
          height="16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.4"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden
        >
          <path d="M12 4 6 10l6 6" />
        </svg>
      </button>

      {/* 실제 상태를 그대로 넘긴다 — 실패를 '꺼짐'으로 뭉개면 원인이 안 보인다. */}
      <GestureGuide
        action={action}
        handStatus={handWanted ? hand.status : "idle"}
        hasSelection={!!selected}
        coarsePointer={coarsePointer}
      />

      {/* 손 인식을 켰을 때만. 영상이 나오는지 / 선이 얹히는지로
          카메라 문제와 인식 문제를 가른다. */}
      {handWanted && (
        <CameraPreview
          videoRef={hand.videoRef}
          landmarksRef={hand.landmarksRef}
          statsRef={hand.statsRef}
          status={hand.status}
        />
      )}

      {/* 이름은 화면에 한 번만. 라벨 레이어가 켜져 있으면 조준한 별자리 이름은
          이미 제자리에 떠 있고(그때 함께 밝아진다), 레티클에 또 적으면 같은
          단어가 두 번 보인다. 라벨을 끈 사람에게만 여기서 알려준다. */}
      <Reticle
        snapped={!!snapped}
        // 이름표를 겨눠야 안내가 뜨므로, 이름은 이미 그 자리에 있다.
        name={null}
        // 패널이 열려 있으면 이미 열려 있는 것이라 안내가 소음이다.
        // 행성은 이름표 대신 점 자체를 겨눈다 — 점이 조준선 안에 들면 안내를 켠다.
        hint={(aimedLabel || aimedBody) && !selected ? openHint : null}
      />


      <SkyHud
        az={readout.az}
        alt={readout.alt}
        zoom={action.zoom}
        layers={layers}
        onToggleLayer={(k) => setLayers((l) => ({ ...l, [k]: !l[k] }))}
        nightMode={nightMode}
        onToggleNight={() => setNightMode((v) => !v)}
        handOn={handOn}
        handStatus={hand.status}
        onToggleHand={() => {
          if (handOn) {
            setHandWanted(false);
            hand.stop();
          } else {
            setHandWanted(true);
            void hand.start();
          }
        }}
        // 도시명이 없으면(지도에서 직접 찍은 경우) 좌표를 보여준다.
        // '위치 설정'이라고만 뜨면 방금 고른 위치가 반영됐는지 알 수 없다.
        locationLabel={
          observer.label ??
          `${Math.abs(observer.lat).toFixed(1)}°${observer.lat >= 0 ? "N" : "S"} ${Math.abs(observer.lon).toFixed(1)}°${observer.lon >= 0 ? "E" : "W"}`
        }
        skyNote={
          skyPhase === "day"
            ? t("지금은 낮입니다. 해가 지면 이 하늘이 보입니다.", "It's daytime. This sky appears after sunset.")
            : skyPhase === "twilight"
              ? t("박명입니다. 밝은 별부터 하나씩 보입니다.", "Twilight. The brightest stars show first.")
              : null
        }
        onOpenLocation={() => setLocationOpen(true)}
        onOpenSearch={() => setSearchOpen(true)}
        onOpenSettings={() => setSettingsOpen((v) => !v)}
        settingsOpen={settingsOpen}
        onRecenter={() => {
          // ⚠️ quatRef만 바꾸면 안 된다. 방위·고도의 진짜 상태는 VirtualControls
          //    안에 있어서, 다음 드래그에 옛 값으로 되돌아가 화면이 튄다.
          const cmd = activeCmd();
          cmd?.unlock();
          viewBeforeRef.current = null;
          cmd?.set({ az: 0, alt: 20, zoom: 1 }, RECENTER_TAU);
        }}
      />

      <SkySearch
        open={searchOpen}
        items={searchItems}
        locate={locateItem}
        suggest={suggestItems}
        onPick={pickSearch}
        onClose={() => setSearchOpen(false)}
      />

      {/* 잠깐 뜨는 안내. 나침반 바로 아래에 둔다 — 아래쪽은 모바일에서 패널 시트가,
          오른쪽은 데스크톱에서 패널 서랍이 차지한다. 패널이 열려 있으면 서랍(max-w-md)
          만큼 비켜 남은 하늘 가운데에 띄운다. */}
      <AnimatePresence>
        {notice && (
          <motion.div
            key="notice"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.25 }}
            className={`pointer-events-none absolute left-0 z-50 flex justify-center px-16 ${
              selected ? "right-0 sm:right-[28rem]" : "right-0"
            }`}
            style={{ top: "calc(env(safe-area-inset-top) + 56px)" }}
          >
            <p className="type-caption max-w-sm rounded-2xl border border-hairline bg-surface/90 px-4 py-2.5 text-center backdrop-blur-md">
              {notice}
            </p>
          </motion.div>
        )}
      </AnimatePresence>

      <ObjectPanel
        object={selected}
        onClose={closeSelection}
        // 손으로는 스크롤할 수 없다. 읽는 속도로 설명을 조금씩 올려 준다.
        autoScroll={handOn}
      />

      <LocationPicker
        open={locationOpen}
        firstRun={false}
        lat={observer.lat}
        lon={observer.lon}
        label={observer.label}
        gpsStatus={observer.gpsStatus}
        gpsFix={observer.gpsFix}
        onPick={(la, lo, name) =>
          observer.setLocation(la, lo, "manual", name ?? undefined)
        }
        onUseGps={() => void observer.requestGps()}
        onConfirm={() => setLocationOpen(false)}
        onBack={() => setLocationOpen(false)}
      />
    </motion.div>
  );
}
