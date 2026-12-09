"use client";

import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { useLanguage } from "@/lib/i18n";
import type { HandStatus } from "@/lib/useHandTracking";
import type { HandAction } from "./HandControls";

interface Props {
  action: HandAction;
  /**
   * ⚠️ 켬/꺼짐 두 값으로 뭉개면 안 된다. 실패도 '꺼져 있음'으로 보여서,
   *    사용자는 자기가 끈 줄 알고 왜 안 되는지 영영 알 수 없다.
   */
  handStatus: HandStatus;
  /** 상세 정보 패널이 열려 있는지 여부 */
  hasSelection?: boolean;
  /** 터치 화면인가. 손 인식이 꺼져 있을 때 '클릭'과 '누르기' 중 무엇을 적을지 정한다. */
  coarsePointer?: boolean;
}

/** 왼쪽 가장자리에서 이 거리 안에서 시작한 스와이프만 서랍을 연다(px). */
const EDGE_ZONE = 22;
/** 서랍이 열리는 최소 스와이프 거리(px). */
const OPEN_SLOP = 52;
/**
 * 가로가 세로보다 이 배수 이상이어야 서랍으로 친다.
 * ⚠️ 왼쪽 끝에서 하늘을 끄는 동작과 겹친다 — 방향까지 보지 않으면
 *    하늘을 둘러보려 할 때마다 도움말이 튀어나온다.
 */
const OPEN_RATIO = 2.2;

type RowId = "open" | "pinch" | "grasp";
type Row = { id: RowId; ko: string; en: string; glyph: string };
type PointerRow = { ko: string; en: string; glyph: string; effectKo: string; effectEn: string };

const ROWS: Row[] = [
  { id: "open", ko: "손바닥 펴고 움직이기", en: "Move open palm", glyph: "✋" },
  { id: "pinch", ko: "엄지·검지 벌리기·좁히기", en: "Spread / narrow thumb & index", glyph: "🤏" },
  { id: "grasp", ko: "주먹 쥐었다 펴기", en: "Close, then open hand", glyph: "✊" },
];

/**
 * 제스처 사전 겸 실시간 인식 표시.
 *
 * 손동작 인터페이스에는 어포던스가 없다 — 버튼이 없으니 무엇을 할 수 있는지
 * 화면이 알려주지 않으면 사용자는 손을 어떻게 움직여야 할지 알 수 없다.
 * 그래서 이 목록은 장식이 아니라 인터페이스 그 자체이며, 지금 인식된 제스처를
 * 되비쳐 주는 것으로 '내 손이 잡히고 있다'는 확인까지 겸한다.
 */
export default function GestureGuide({
  action,
  handStatus,
  hasSelection = false,
  coarsePointer = false,
}: Props) {
  const { lang } = useLanguage();
  const t = (ko: string, en: string) => (lang === "ko" ? ko : en);

  // ⚠️ 손 인식이 꺼져 있는데 손동작 표를 흐리게 보여 주면, 마우스를 쥔 사람은
  //    무엇으로 조작하는지 끝내 알 수 없다. 지금 실제로 쓰는 입력의 조작법을 적는다.
  //    켜는 중(pending·loading)은 곧 손으로 바뀌므로 손동작 표를 그대로 둔다.
  const handMode =
    handStatus === "running" || handStatus === "pending" || handStatus === "loading";
  const pointerRows: PointerRow[] = coarsePointer
    ? [
        { glyph: "☝", ko: "한 손가락으로 끌기", en: "Drag with one finger", effectKo: "둘러보기", effectEn: "Look around" },
        { glyph: "✌", ko: "두 손가락 벌리기·좁히기", en: "Pinch with two fingers", effectKo: "확대 · 축소", effectEn: "Zoom" },
        { glyph: "•", ko: "별이나 이름 누르기", en: "Tap a star or name", effectKo: "자세히 보기", effectEn: "Inspect" },
      ]
    : [
        { glyph: "↔", ko: "끌기", en: "Drag", effectKo: "둘러보기", effectEn: "Look around" },
        { glyph: "±", ko: "휠 굴리기", en: "Scroll", effectKo: "확대 · 축소", effectEn: "Zoom" },
        { glyph: "•", ko: "별이나 이름 클릭", en: "Click a star or name", effectKo: "자세히 보기", effectEn: "Inspect" },
      ];

  /** 지금 상태를 한 줄로. 실패는 원인과 다음 행동까지 적는다. */
  const note = (() => {
    switch (handStatus) {
      case "running":
        return action.kind === "idle"
          ? t(
              "아직 손이 보이지 않습니다. 카메라 앞에 손바닥을 펴 보세요. 손이 잡히면 뼈대가 그려집니다.",
              "No hand yet. Hold an open palm up to the camera; a skeleton appears once it locks on.",
            )
          : null;
      case "pending":
        return t("카메라를 여는 중…", "Opening the camera…");
      case "loading":
        return t("손 인식 모델을 불러오는 중…", "Loading the hand model…");
      case "denied":
        return t(
          "카메라를 열지 못했습니다. 주소창의 자물쇠에서 카메라를 허용해 주세요.",
          "The camera didn't open. Allow it from the lock icon in the address bar.",
        );
      case "busy":
        return t(
          "카메라를 다른 앱이 쓰고 있습니다. 그 앱을 닫고 다시 켜 주세요.",
          "Another app is using the camera. Close it and turn this back on.",
        );
      case "insecure":
        return t(
          "보안 연결에서만 카메라를 쓸 수 있습니다 (https 또는 localhost).",
          "The camera needs a secure connection (https or localhost).",
        );
      case "unsupported":
      case "not-found":
        return t("이 기기에서는 손 인식을 쓸 수 없습니다.", "Hand tracking isn't available here.");
      case "failed":
        return t(
          "손 인식 모델을 불러오지 못했습니다. 새로고침 후 다시 시도해 주세요.",
          "The hand model failed to load. Reload and try again.",
        );
      default:
        return t(
          "오른쪽 아래 손 버튼을 누르면 손으로 항해할 수 있습니다.",
          "Press the hand button at bottom right to sail by hand.",
        );
    }
  })();
  const [open, setOpen] = useState(false);

  // 주먹은 '쥐었다 펴기'의 앞 절반이라 같은 줄을 밝힌다. 무장된 채로 손을
  // 펴는 도중(none)에도 그 줄이 켜져 있어야 '지금 펴면 된다'가 이어진다.
  const activeId: RowId | null =
    action.armed || action.kind === "fist"
      ? "grasp"
      : action.kind === "open"
        ? "open"
        : action.kind === "pinch"
          ? "pinch"
          : null;

  const effect = (id: RowId) => {
    switch (id) {
      case "open":
        return t("하늘 끌기", "Drag the sky");
      // 한 축에 양방향이라 한 줄로 적는다.
      case "pinch":
        return t("확대 · 축소", "Zoom in · out");
      case "grasp":
        // 무장되면 '다음에 무슨 일이 일어나는지'를 적는다
        if (action.armed) return hasSelection ? t("펴면 닫힘", "Open to close") : t("펴면 열림", "Open to inspect");
        return hasSelection ? t("닫기", "Close") : t("자세히 보기", "Inspect");
    }
  };

  // 손 인식을 켜는 순간에만 잠깐 펼친다 — 그때가 조작법이 필요한 유일한 순간이고,
  // 계속 띄워 두면 하늘의 왼쪽 위를 영구히 가린다.
  const prev = useRef<HandStatus>(handStatus);
  useEffect(() => {
    const failed =
      handStatus === "denied" ||
      handStatus === "busy" ||
      handStatus === "failed" ||
      handStatus === "not-found" ||
      handStatus === "unsupported" ||
      handStatus === "insecure";

    // 실패는 닫지 않는다. 4초 뒤 사라지면 왜 안 되는지 읽을 새가 없다.
    if (failed && prev.current !== handStatus) {
      setOpen(true);
      prev.current = handStatus;
      return;
    }
    if (handStatus === "running" && prev.current !== "running") {
      setOpen(true);
      const id = setTimeout(() => setOpen(false), 4200);
      prev.current = handStatus;
      return () => clearTimeout(id);
    }
    prev.current = handStatus;
  }, [handStatus]);

  // 왼쪽 가장자리에서 오른쪽으로 스윽 밀면 열린다.
  useEffect(() => {
    let start: { x: number; y: number } | null = null;
    const down = (e: PointerEvent) => {
      start = e.clientX <= EDGE_ZONE ? { x: e.clientX, y: e.clientY } : null;
    };
    const move = (e: PointerEvent) => {
      if (!start) return;
      const dx = e.clientX - start.x;
      const dy = Math.abs(e.clientY - start.y);
      // 아래로 새는 동작이면 하늘을 끄는 것이다 — 손을 뗄 때까지 포기한다.
      if (dy > 24 && dy * OPEN_RATIO > Math.abs(dx)) {
        start = null;
        return;
      }
      if (dx > OPEN_SLOP && dx > dy * OPEN_RATIO) {
        setOpen(true);
        start = null;
      }
    };
    const up = () => {
      start = null;
    };
    window.addEventListener("pointerdown", down);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    return () => {
      window.removeEventListener("pointerdown", down);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
  }, []);

  const activeRow = ROWS.find((r) => r.id === activeId);

  return (
    <div
      // 바로 위(top-16)에 나가기 버튼이 있다. 같은 열에 세워 둬야 왼쪽 위가
      // '화면 밖으로 / 도움말' 두 가지 일만 하는 자리로 읽힌다.
      className="pointer-events-none absolute left-0 top-[7.25rem] z-30 flex items-start gap-2"
      style={{ paddingLeft: "calc(env(safe-area-inset-left) + 10px)" }}
    >
      {/* 접혔을 때의 손잡이. 인식된 제스처를 여기서도 되비쳐 주므로,
          펼치지 않아도 '내 손이 잡히고 있다'는 확인은 계속 된다. */}
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label={t("조작법", "Controls")}
        className="pointer-events-auto flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-hairline bg-surface/70 text-base leading-none backdrop-blur-md transition-colors hover:border-foreground"
        style={{
          borderColor:
            handStatus === "running" && activeRow
              ? "var(--accent-reticle)"
              : undefined,
        }}
      >
        {handStatus === "running" && activeRow ? activeRow.glyph : "?"}
      </button>

      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            key="guide"
            initial={{ opacity: 0, x: -12 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -12 }}
            // 시스템이 여닫는 게 아니라 손가락이 끌어낸 것에 가깝지만, 스프링을
            // 쓰면 목록이 출렁여 읽기 힘들다. 짧은 duration으로 민다.
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
            onClick={() => setOpen(false)}
          >
      {/* 임의의 하늘 위에 놓이므로 글래스 패널이 필요하다 — 별자리 이름과
          겹쳤을 때 둘 다 못 읽게 되는 걸 막는 유일한 방법이다. */}
      <div className="pointer-events-auto rounded-2xl border border-hairline bg-surface/80 p-3 backdrop-blur-md">
      {!handMode ? (
        <ul className="flex flex-col gap-1.5">
          {pointerRows.map((r) => (
            <li key={r.glyph} className="flex items-center gap-2">
              <span
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-hairline text-[11px] leading-none"
                aria-hidden
              >
                {r.glyph}
              </span>
              <span className="type-eyebrow whitespace-nowrap leading-none">{t(r.ko, r.en)}</span>
              <span className="type-eyebrow ml-auto whitespace-nowrap pl-3 leading-none text-muted">
                {t(r.effectKo, r.effectEn)}
              </span>
            </li>
          ))}
        </ul>
      ) : (
      <ul className="flex flex-col gap-1.5">
        {ROWS.map((r) => {
          const on = handStatus === "running" && activeId === r.id;
          return (
            <motion.li
              key={r.id}
              className="flex items-center gap-2"
              animate={{ opacity: on ? 1 : 0.34 }}
              transition={{ duration: 0.2 }}
            >
              {/* 인식되는 순간 살짝 커진다 — 제스처가 '먹었다'는 즉각적인 확인이며,
                  손동작 인터페이스에서 이 피드백은 장식이 아니라 기능이다. */}
              <motion.span
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-[11px] leading-none"
                animate={{
                  scale: on ? 1.12 : 1,
                  borderColor: on ? "var(--accent-reticle)" : "var(--hairline-on-dark)",
                }}
                transition={{ type: "spring", stiffness: 500, damping: 22 }}
                aria-hidden
              >
                {r.glyph}
              </motion.span>
              <span className="type-eyebrow whitespace-nowrap leading-none">
                {t(r.ko, r.en)}
              </span>
              <span
                className="type-eyebrow ml-auto whitespace-nowrap leading-none"
                style={{ color: on ? "var(--accent-reticle)" : "var(--color-muted)" }}
              >
                {effect(r.id)}
              </span>
            </motion.li>
          );
        })}
      </ul>
      )}

      {note && (
        <p className="type-caption mt-2.5 max-w-52 border-t border-hairline pt-2.5 text-muted">
          {note}
        </p>
      )}
      </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
