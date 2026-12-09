"use client";

import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useLanguage } from "@/lib/i18n";

export interface SearchItem {
  key: string;
  kind: "body" | "star" | "constellation";
  /** 해·달·행성·별자리는 id, 별은 카탈로그 인덱스. */
  id: string | number;
  /** 지금 언어로 보여 줄 이름. */
  label: string;
  /** 이름 옆에 작게 붙는 원래 이름(로마자·라틴어). 같으면 null. */
  alt: string | null;
  /** 찾을 때 대조하는 말들. 소문자, 공백 없이. */
  terms: string[];
  /** 정렬용. 밝을수록(작을수록) 위. 별자리는 순위. */
  weight: number;
}

interface Props {
  open: boolean;
  items: SearchItem[];
  /**
   * 지금 하늘에서 어디 있는지 한 줄. 목록에 보이는 것만 부르므로 비싸지 않다.
   * 지평선 아래면 { up: false }.
   */
  locate: (item: SearchItem) => { up: boolean; text: string };
  /** 검색어가 비었을 때 보여 줄 것 — 지금 떠 있는 것들. */
  suggest: () => SearchItem[];
  onPick: (item: SearchItem) => void;
  onClose: () => void;
}

const MAX_RESULTS = 12;

/** 대조용으로 다듬는다. 대소문자·공백·가운뎃점·하이픈을 무시한다. */
export const normalizeTerm = (s: string) => s.toLowerCase().replace(/[\s·'’\-]/g, "");
const norm = normalizeTerm;

/**
 * 하늘 검색.
 *
 * 하늘을 끌며 뒤지는 것만으로는 '목성이 어디 있지?'에 답할 수 없다. 이름을
 * 치면 그 자리로 돌아보고 설명을 연다. 지평선 아래면 언제 뜨는지 알려 준다 —
 * 항해사가 별을 찾던 방식 그대로, 이름에서 방향으로 간다.
 */
export default function SkySearch({ open, items, locate, suggest, onPick, onClose }: Props) {
  const { lang } = useLanguage();
  const t = (ko: string, en: string) => (lang === "ko" ? ko : en);
  const [q, setQ] = useState("");
  const [cursor, setCursor] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  // 열릴 때마다 비우고 입력에 초점을 준다
  useEffect(() => {
    if (!open) return;
    setQ("");
    setCursor(0);
    const id = setTimeout(() => inputRef.current?.focus(), 40);
    return () => clearTimeout(id);
  }, [open]);

  const results = useMemo(() => {
    if (!open) return [];
    const nq = norm(q);
    if (!nq) return suggest().slice(0, MAX_RESULTS);
    const scored: { item: SearchItem; score: number }[] = [];
    for (const it of items) {
      let best = -1;
      for (const term of it.terms) {
        if (term.startsWith(nq)) best = Math.max(best, 2);
        else if (term.includes(nq)) best = Math.max(best, 1);
      }
      if (best < 0) continue;
      // 앞부분이 맞는 것 → 해·달·행성 → 별자리 → 별, 같은 무리 안에서는 밝은 순
      const kindRank = it.kind === "body" ? 2 : it.kind === "constellation" ? 1 : 0;
      scored.push({ item: it, score: best * 1000 + kindRank * 100 - it.weight });
    }
    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, MAX_RESULTS).map((s) => s.item);
  }, [open, q, items, suggest]);

  const pick = (it: SearchItem | undefined) => {
    if (!it) return;
    onPick(it);
  };

  const kindLabel = (k: SearchItem["kind"]) =>
    k === "body" ? t("해·달·행성", "Solar system") : k === "constellation" ? t("별자리", "Constellation") : t("별", "Star");

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key="search"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          className="absolute inset-0 z-40 flex justify-center bg-background/55 px-4"
          style={{ paddingTop: "calc(env(safe-area-inset-top) + 56px)" }}
          // 바깥을 누르면 닫는다. 하늘을 다시 보려는 동작이다.
          onPointerDown={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
        >
          <motion.div
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
            className="flex h-fit max-h-[70dvh] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-hairline bg-surface/97 shadow-2xl"
          >
            <div className="flex items-center gap-3 border-b border-hairline px-4">
              <svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" aria-hidden className="shrink-0 text-muted">
                <circle cx="9" cy="9" r="5.5" />
                <path d="m13.2 13.2 3.6 3.6" />
              </svg>
              <input
                ref={inputRef}
                value={q}
                onChange={(e) => {
                  setQ(e.target.value);
                  setCursor(0);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Escape") onClose();
                  else if (e.key === "ArrowDown") {
                    e.preventDefault();
                    setCursor((c) => Math.min(c + 1, results.length - 1));
                  } else if (e.key === "ArrowUp") {
                    e.preventDefault();
                    setCursor((c) => Math.max(c - 1, 0));
                  } else if (e.key === "Enter") {
                    // 한글 조합 중의 Enter는 글자를 확정하는 것이지 고르는 게 아니다
                    if (e.nativeEvent.isComposing) return;
                    pick(results[cursor]);
                  }
                }}
                placeholder={t("별, 별자리, 행성 이름", "Star, constellation or planet")}
                aria-label={t("하늘에서 찾기", "Search the sky")}
                className="type-body-lg h-14 min-w-0 flex-1 bg-transparent outline-none placeholder:text-muted"
                autoComplete="off"
                spellCheck={false}
              />
              <button
                type="button"
                onClick={onClose}
                className="type-button-cap shrink-0 text-muted transition-colors hover:text-foreground"
              >
                {t("닫기", "Close")}
              </button>
            </div>

            {!q && results.length > 0 && (
              <p className="type-eyebrow px-4 pb-1 pt-3 text-muted">{t("지금 떠 있는 것", "Up right now")}</p>
            )}

            <ul className="overflow-y-auto py-1" data-lenis-prevent>
              {results.length === 0 && (
                <li className="type-caption px-4 py-6 text-center text-muted">
                  {q
                    ? t("찾는 이름이 없습니다. 다른 표기로 쳐 보세요.", "Nothing by that name. Try another spelling.")
                    : t("지금 지평선 위에 보여 줄 것이 없습니다.", "Nothing to show above the horizon right now.")}
                </li>
              )}
              {results.map((it, i) => {
                const where = locate(it);
                return (
                  <li key={it.key}>
                    <button
                      type="button"
                      onClick={() => pick(it)}
                      onPointerEnter={() => setCursor(i)}
                      className="flex w-full items-center justify-between gap-4 px-4 py-2.5 text-left transition-colors"
                      style={{ background: i === cursor ? "var(--hairline-on-dark)" : undefined }}
                    >
                      <span className="min-w-0">
                        <span className="type-caption block truncate font-medium">
                          {it.label}
                          {it.alt && <span className="ml-2 text-xs font-normal text-muted">{it.alt}</span>}
                        </span>
                        <span className="type-caption block text-xs text-muted">{kindLabel(it.kind)}</span>
                      </span>
                      <span
                        className="type-caption shrink-0 text-right text-xs"
                        style={{ color: where.up ? undefined : "var(--color-muted)" }}
                      >
                        {where.text}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
