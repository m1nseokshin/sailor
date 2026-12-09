"use client";

import { AnimatePresence, motion, useMotionValue, type PanInfo } from "motion/react";
import { useEffect, useRef, useState } from "react";
import type { Figure } from "@/lib/figure";
import { useLanguage } from "@/lib/i18n";

export interface SkyFact {
  labelKo: string;
  labelEn: string;
  value: string;
  /**
   * 값 아래에 붙는 한 줄 풀이. '1.36'이나 '+11° 58′'만 있으면 처음 보는 사람은
   * 그게 무슨 뜻인지 모른다. 있으면 다른 언어 라벨 자리를 대신한다.
   */
  hintKo?: string;
  hintEn?: string;
  /** 값이 숫자가 아니라 말이면 true. 고정폭 숫자 서체 대신 본문 서체로 쓴다. */
  prose?: boolean;
}

export interface SkyObject {
  kind: "star" | "constellation" | "body";
  /** 부제 (예: "오리온자리 · α Orionis") */
  eyebrow: string;
  title: string;
  description?: string;
  facts: SkyFact[];
  /** 별자리를 이루는 주요 별. 밝은 순. */
  members?: { name: string; desig: string | null; mag: number }[];
  /** 별자리 그림만 떼어낸 평면 도형. */
  figure?: Figure;
  /** 해·달·행성 사진. 설명 위에 얹는다. */
  image?: { src: string; alt: string; credit: string };
}

interface Props {
  object: SkyObject | null;
  onClose: () => void;
  /**
   * 설명을 읽는 속도로 저절로 내려 준다. 손 조작 중에는 스크롤할 방법이 없어서,
   * 이게 없으면 첫 화면 아래의 유래·구성 별·수치를 영영 못 읽는다.
   */
  autoScroll?: boolean;
}

const PEEK_HEIGHT = 120; // 미니 상태 높이 (px)

/** 자동 스크롤 속도(px/s). 본문 한 줄(27px)을 2초쯤에 넘긴다 — 소리 내어 읽는 속도다. */
const AUTO_SCROLL_PX_PER_SEC = 14;
/** 열린 뒤 움직이기 시작할 때까지(ms). 제목과 그림을 먼저 볼 시간이다. */
const AUTO_SCROLL_DELAY_MS = 2500;
/** 사용자가 직접 스크롤·터치하면 이만큼 멈췄다 다시 간다(ms). 손이 먼저다. */
const AUTO_SCROLL_RESUME_MS = 4000;

/**
 * 별자리 그림.
 *
 * 하늘에서 그 별자리만 떼어 내 보여준다. 별 크기는 화면의 하늘과 같은 규칙
 * (등급이 낮을수록 크게)을 따라야 '같은 것'으로 읽힌다.
 *
 * 선이 먼저 그려지고 별이 그 위에 얹힌다 — 순서를 뒤집으면 선이 별 한가운데를
 * 가로질러 별이 반으로 갈라져 보인다.
 */
function FigureChart({ figure }: { figure: Figure }) {
  const r = (mag: number) => 0.9 + 2.1 * Math.max(0, Math.min(1, (5.5 - mag) / 6.5));
  return (
    <div className="mt-5 rounded-xl border border-hairline bg-background/60 p-3 sm:mt-8">
      <svg
        viewBox="0 0 100 100"
        className="block w-full"
        style={{ aspectRatio: "1 / 1" }}
        aria-hidden
      >
        {figure.lines.map(([a, b], i) => (
          <line
            key={i}
            x1={figure.points[a].x}
            y1={figure.points[a].y}
            x2={figure.points[b].x}
            y2={figure.points[b].y}
            stroke="currentColor"
            strokeWidth={0.45}
            strokeOpacity={0.42}
            strokeLinecap="round"
          />
        ))}
        {figure.points.map((p, i) => (
          <circle key={i} cx={p.x} cy={p.y} r={r(p.mag)} fill="currentColor" />
        ))}
      </svg>
    </div>
  );
}

/** 스프링 프리셋. 시트가 손가락을 따라오다 멈추는 감각을 만든다. */
const SHEET_SPRING = { type: "spring" as const, stiffness: 420, damping: 40, mass: 0.9 };
/** 속도가 이 값을 넘으면 거리와 무관하게 그 방향으로 확정한다 (px/s). */
const FLING_VELOCITY = 550;

/**
 * 선택한 천체 패널.
 *
 * 모바일에서는 바텀시트, ≥sm에서는 우측 드로어. 벤치마크 프로젝트의 InfoPanel
 * 패턴을 이식하되 드래그를 Motion에 맡겼다 — 손으로 짠 버전은 '얼마나 내렸나'만
 * 볼 수 있었고 '얼마나 빠르게 내렸나'는 못 봤다. 짧게 톡 튕겨서 닫는 동작이
 * 안 되면 네이티브 시트처럼 느껴지지 않는다.
 */
export default function ObjectPanel({ object, onClose, autoScroll = false }: Props) {
  const { lang } = useLanguage();
  const [expanded, setExpanded] = useState(false);
  const [isNarrow, setIsNarrow] = useState(false);
  const dragY = useMotionValue(0);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (object) setExpanded(false);
  }, [object]);
  // 손 조작 중에는 늘 펼쳐 둔다 — 접힌 시트(120px)에서는 흘려 줄 본문이 안 보이고,
  // 손으로는 시트를 끌어올릴 수도 없다.
  const open = expanded || autoScroll;

  // ── 자동 스크롤 ──────────────────────────────────────────────────
  // DOM에 직접 쓴다. 초당 60회 state를 바꾸면 패널 전체가 다시 그려진다.
  useEffect(() => {
    if (!object || !autoScroll) return;
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = 0;

    let raf = 0;
    let last = performance.now();
    let pausedUntil = last + AUTO_SCROLL_DELAY_MS;
    // scrollTop은 정수로 반올림되므로 소수 위치를 따로 들고 간다.
    // 안 그러면 14px/s × 16ms = 0.2px가 매번 버려져서 영영 안 움직인다.
    let pos = 0;

    const pause = () => {
      pausedUntil = performance.now() + AUTO_SCROLL_RESUME_MS;
    };
    el.addEventListener("wheel", pause, { passive: true });
    el.addEventListener("pointerdown", pause);
    el.addEventListener("touchstart", pause, { passive: true });

    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      const dt = Math.min((now - last) / 1000, 0.1);
      last = now;
      if (now < pausedUntil) {
        // 사용자가 옮겨 둔 자리에서 이어 간다
        pos = el.scrollTop;
        return;
      }
      const max = el.scrollHeight - el.clientHeight;
      if (pos >= max) return;
      pos = Math.min(max, pos + AUTO_SCROLL_PX_PER_SEC * dt);
      el.scrollTop = pos;
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      el.removeEventListener("wheel", pause);
      el.removeEventListener("pointerdown", pause);
      el.removeEventListener("touchstart", pause);
    };
  }, [object, autoScroll]);

  useEffect(() => {
    const sync = () => setIsNarrow(window.innerWidth < 640);
    sync();
    window.addEventListener("resize", sync);
    return () => window.removeEventListener("resize", sync);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const height = open ? "75dvh" : `${PEEK_HEIGHT}px`;

  /**
   * 드래그를 놓았을 때의 판정.
   * 속도를 먼저 본다 — 사용자가 의도를 이미 표현했는데 거리로 뒤집으면 답답하다.
   */
  const handleDragEnd = (_: unknown, info: PanInfo) => {
    const { offset, velocity } = info;

    if (velocity.y > FLING_VELOCITY) {
      // 아래로 튕김: 펼쳐져 있으면 접고, 접혀 있으면 닫는다
      if (expanded) setExpanded(false);
      else onClose();
      return;
    }
    if (velocity.y < -FLING_VELOCITY) {
      setExpanded(true);
      return;
    }

    // 속도가 애매하면 거리로 판정
    if (expanded) {
      if (offset.y > 140) setExpanded(false);
    } else {
      if (offset.y > 60) onClose();
      else if (offset.y < -40) setExpanded(true);
    }
  };

  return (
    <AnimatePresence>
      {object && (
        <motion.aside
          key="object-panel"
          // 세로(모바일) / 가로(데스크톱) 진입 방향이 다르다
          initial={isNarrow ? { y: "100%" } : { x: "100%" }}
          animate={isNarrow ? { y: 0 } : { x: 0 }}
          // ⚠️ 닫히는 동안(스프링이라 2초 가까이)에도 패널이 오른쪽 버튼 열을 덮어
          //    클릭을 가로챈다. 닫자마자 찾기를 누르면 아무 일도 안 일어났다.
          //    나가는 순간 포인터부터 놓는다.
          exit={
            isNarrow
              ? { y: "100%", pointerEvents: "none" }
              : { x: "100%", pointerEvents: "none" }
          }
          transition={SHEET_SPRING}
          style={{
            height: isNarrow ? height : undefined,
            y: isNarrow ? dragY : undefined,
          }}
          // 시트를 위로 끌어 펼치고 아래로 끌어 닫는다. 위쪽 여유를 조금만 주어
          // 스프링이 되튕기는 느낌을 남긴다.
          drag={isNarrow ? "y" : false}
          dragConstraints={{ top: 0, bottom: 0 }}
          dragElastic={{ top: 0.12, bottom: 0.55 }}
          dragMomentum={false}
          onDragEnd={handleDragEnd}
          className="fixed z-40 flex flex-col bg-surface/97
            inset-x-0 bottom-0 rounded-t-2xl border-t border-hairline shadow-2xl
            sm:inset-x-auto sm:bottom-auto sm:right-0 sm:top-0 sm:h-full sm:w-full sm:max-w-md sm:rounded-none sm:border-l sm:border-t-0"
        >
          <motion.div
            layout
            transition={SHEET_SPRING}
            className="relative flex h-full w-full flex-col"
          >
            {/* 모바일 드래그 핸들 겸 미니 헤더 */}
            <div
              onClick={() => setExpanded((v) => !v)}
              className="flex cursor-grab select-none flex-col items-center justify-center pb-2 pt-3 active:cursor-grabbing sm:hidden"
            >
              <div className="mb-2 h-1.5 w-12 rounded-full bg-muted/60" />
              <AnimatePresence initial={false}>
                {!open && (
                  <motion.div
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.18 }}
                    className="w-full px-6"
                  >
                    <p className="type-eyebrow mb-0.5 text-xs leading-relaxed text-muted">
                      {object.eyebrow}
                    </p>
                    <h3 className="type-display-lg text-3xl text-foreground">
                      {object.title}
                    </h3>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label={lang === "ko" ? "패널 닫기" : "Close panel"}
              className="type-button-cap absolute right-5 top-3.5 z-10 flex h-8 w-8 items-center justify-center rounded-full border border-hairline transition-colors hover:border-foreground sm:right-6 sm:top-20 sm:h-10 sm:w-10"
            >
              ✕
            </button>

            <div
              ref={scrollRef}
              onScroll={() => {
                if (!expanded) setExpanded(true);
              }}
              className="flex-1 overflow-y-auto px-6 pb-12 pt-2 sm:px-8 sm:pt-24"
            >
              <div className={!open ? "hidden sm:block" : "block"}>
                <p className="type-eyebrow mb-1 text-sm leading-loose text-muted sm:text-base">
                  {object.eyebrow}
                </p>
                {/* '카시오페이아자리'처럼 긴 이름은 큰 글씨에서 끝 글자 하나만 다음 줄로
                    떨어진다. 한 단계 줄여 한 줄에 담는다. */}
                <h2
                  className={`type-display-lg ${
                    object.title.length > 6 ? "text-3xl sm:text-4xl" : "text-4xl sm:text-5xl"
                  }`}
                >
                  {object.title}
                </h2>
              </div>

              {/* 그림이 먼저다. 별자리는 '어떤 모양인가'가 첫 질문이고,
                  이름과 숫자는 그 모양을 확인한 뒤에야 의미가 붙는다. */}
              {object.figure && <FigureChart figure={object.figure} />}

              {object.image && (
                <figure className="mt-5 sm:mt-8">
                  {/* 사진 배경이 검정이라 패널과 경계가 사라져 천체만 떠 보인다 */}
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={object.image.src}
                    alt={object.image.alt}
                    className="mx-auto max-h-64 w-full rounded-lg bg-black object-contain"
                  />
                  <figcaption className="type-caption mt-2 text-xs text-muted">
                    {object.image.credit}
                  </figcaption>
                </figure>
              )}

              {object.description && (
                <p className="type-body-lg mt-4 text-foreground-mute sm:mt-8">
                  {object.description}
                </p>
              )}

              {object.members && object.members.length > 0 && (
                <section className="mt-8 sm:mt-10">
                  <div className="flex items-baseline justify-between gap-4">
                    <p className="type-eyebrow text-muted">
                      {lang === "ko" ? "이 별자리를 이루는 별" : "Stars in this figure"}
                    </p>
                    {/* 등급은 숫자가 작을수록 밝다. 처음 보는 사람에게는 거꾸로라서
                        여기서 한 번 말해 두지 않으면 목록이 반대로 읽힌다. */}
                    <p className="type-caption text-xs text-muted">
                      {lang === "ko" ? "등급 · 작을수록 밝음" : "Magnitude · lower is brighter"}
                    </p>
                  </div>
                  <ul className="mt-2 border-t border-hairline">
                    {object.members.map((m, i) => (
                      <motion.li
                        key={`${m.name}-${i}`}
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        transition={{ duration: 0.25, delay: 0.04 + i * 0.025 }}
                        className="flex items-baseline justify-between gap-4 border-b border-hairline py-2.5"
                      >
                        <span className="type-caption">
                          {m.name}
                          {m.desig && m.desig !== m.name && (
                            // 바이어 부호는 그리스 '소문자'가 정식 표기다.
                            // .type-eyebrow의 uppercase가 γ를 Γ로 바꿔버리므로 끈다.
                            <span className="type-eyebrow ml-2 text-xs normal-case text-muted">
                              {m.desig}
                            </span>
                          )}
                        </span>
                        {/* 등급 막대 — 숫자만 보면 밝기 차이가 감으로 안 온다.
                            낮은 숫자가 밝다는 규약도 여기서 시각적으로 해소된다. */}
                        <span className="flex shrink-0 items-center gap-2">
                          <span
                            className="h-px bg-current"
                            style={{
                              width: 44,
                              // 카탈로그 한계등급이 8이다. 6.5로 두면 7등성부터
                              // 막대가 음수가 되어 전부 최저값으로 붙어 버린다.
                              opacity: Math.max(0.12, Math.min(1, (8 - m.mag) / 9)),
                            }}
                            aria-hidden
                          />
                          <span className="type-mono-hud w-10 text-right">
                            {m.mag.toFixed(2)}
                          </span>
                        </span>
                      </motion.li>
                    ))}
                  </ul>
                </section>
              )}

              <dl className="mt-8 border-t border-hairline sm:mt-10">
                {object.facts.map((fact, i) => (
                  <motion.div
                    key={fact.labelEn}
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    // 값이 위에서부터 차례로 들어온다. 하늘의 모션과 싸우지 않게
                    // opacity만 쓴다 (DESIGN.md: HUD 등장은 transform 금지).
                    transition={{ duration: 0.25, delay: 0.04 + i * 0.03 }}
                    className="flex items-center justify-between gap-6 border-b border-hairline py-3.5"
                  >
                    <dt className="min-w-0">
                      <span className="type-caption block font-medium">
                        {lang === "ko" ? fact.labelKo : fact.labelEn}
                      </span>
                      {(lang === "ko" ? fact.hintKo : fact.hintEn) ? (
                        <span className="type-caption mt-0.5 block text-xs text-muted">
                          {lang === "ko" ? fact.hintKo : fact.hintEn}
                        </span>
                      ) : (
                        <span className="type-eyebrow mt-0.5 block text-xs text-muted">
                          {lang === "ko" ? fact.labelEn : fact.labelKo}
                        </span>
                      )}
                    </dt>
                    <dd
                      className={
                        fact.prose
                          ? "type-caption max-w-[55%] shrink-0 text-right"
                          : "type-mono-hud shrink-0 text-right"
                      }
                    >
                      {fact.value}
                    </dd>
                  </motion.div>
                ))}
              </dl>
            </div>
          </motion.div>
        </motion.aside>
      )}
    </AnimatePresence>
  );
}
