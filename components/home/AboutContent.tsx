"use client";

import type { ReactNode } from "react";
import AboutFilm from "@/components/about/AboutFilm";
import ConstellationAtlas from "@/components/about/ConstellationAtlas";
import Reveal from "@/components/ui/Reveal";
import { useLanguage } from "@/lib/i18n";

/** 본문 문단 — 같은 클래스를 여덟 번 적지 않으려고 */
function Para({ delay, children }: { delay: number; children: ReactNode }) {
  return (
    <Reveal delay={delay}>
      <p className="type-body-lg mx-auto mt-6 max-w-xl text-pretty text-foreground-mute">
        {children}
      </p>
    </Reveal>
  );
}

export default function AboutContent() {
  const { lang } = useLanguage();
  const t = (ko: string, en: string) => (lang === "ko" ? ko : en);

  // 순서: 필름(보여 준다) → 왜 만들었나(말한다) → 성도(직접 만져 본다) →
  // 정확성(확인한다). 필름이 h1을 갖는다 — 첫 화면의 첫 문장이다.
  return (
    <>
      <AboutFilm />

      <div className="px-6 pb-28 pt-28 sm:px-12 sm:pb-36 sm:pt-36 md:px-16 lg:px-24">
        <div className="mx-auto max-w-3xl text-center">
          <Reveal y={12}>
            <p className="type-eyebrow text-muted">{t("만든 이유", "Why it exists")}</p>
          </Reveal>
          <Reveal delay={0.08}>
            <h2 className="type-display-xl mt-4 text-balance">
              {t("외우는 별자리 대신, 찾아보는 별자리", "Constellations to find, not to memorise")}
            </h2>
          </Reveal>

          {/* ── 계기 ───────────────────────────────────────────────── */}
          <section className="mt-20">
            <Reveal>
              <h3 className="type-display-lg text-balance">
                {t("바다 위의 유일한 지도", "The only map at sea")}
              </h3>
            </Reveal>
            <Para delay={0.1}>
              {t(
                "별자리는 원래 감상거리가 아니었습니다. 육지가 보이지 않는 바다에서 자기 위치를 알아낼 수 있는 유일한 수단이었고 사람들은 그걸 읽는 법을 목숨 걸고 배웠습니다. 북극성의 고도가 곧 위도라는 사실 하나로 수백 년 동안 배가 대양을 건넜습니다.",
                "Constellations were not scenery. Out of sight of land they were the only way to know where you were, and people learned to read them because their lives depended on it. Ships crossed oceans for centuries on a single fact: the altitude of Polaris is your latitude.",
              )}
            </Para>
            <Para delay={0.18}>
              {t(
                "별자리 공부는 대부분 책과 영상으로 이름과 모양을 외우는 데서 끝납니다. 그 별이 하늘 어디에 있는지, 사람들이 왜 그 별을 바라봤는지는 남지 않습니다. 이 플랫폼은 설명을 듣기 전에 먼저 하늘을 직접 겨누고 별을 찾아보게 만들었습니다. 항해사가 되어 보면 별과 항해의 관계가 저절로 이해됩니다.",
                "Studying constellations mostly ends with memorising names and shapes from books and videos. Where the star sits in the sky, and why people looked at it, doesn't stay. This platform lets you aim at the sky and find stars before anyone explains them. Once you have been the navigator, the link between stars and navigation makes sense on its own.",
              )}
            </Para>
          </section>

          {/* ── 실험 ───────────────────────────────────────────────── */}
          <section className="mt-20">
            <Reveal>
              <h3 className="type-display-lg text-balance">
                {t("두 가지 배움의 방식", "Two ways of learning")}
              </h3>
            </Reveal>
            <Para delay={0.1}>
              {t(
                "첫째, 몸으로 직접 찾습니다. 손을 움직여 하늘을 돌리고 별을 겨누는 동작이 곧 학습입니다. 버튼이 없어서 무엇을 할 수 있는지 화면이 먼저 알려 주고, 인식된 손은 스켈레톤으로 되비춥니다. 그래서 제스처 목록을 도움말 창에 숨기지 않고 화면에 늘 띄워 두었습니다.",
                "First, you find things with your body. Moving your hand to turn the sky and aim at a star is the lesson. With no buttons, the screen says what is possible and mirrors the tracked hand back as a skeleton, so the gesture list stays on screen instead of hiding in a help panel.",
              )}
            </Para>
            <Para delay={0.18}>
              {t(
                "둘째, 진짜 하늘로 배웁니다. 그림을 붙이는 대신 세차·장동·지방항성시를 실제로 풀었습니다. 북극성의 고도가 정확히 관측지의 위도로 나오는 걸 화면에서 직접 확인할 수 있습니다. 한 번 확인하고 나면 별자리가 그림이 아니라 위치와 원리를 가진 하늘로 읽히기 시작합니다.",
                "Second, you learn from the real sky. Instead of placing artwork, it actually solves precession, nutation and local sidereal time. You can check on screen that Polaris sits at exactly your latitude, and once you have, constellations stop being pictures and start being a sky with positions and principles.",
              )}
            </Para>
          </section>
        </div>
      </div>

      {/* ── 88개 성도 ─────────────────────────────────────────────── */}
      <ConstellationAtlas />

      <div className="px-6 pb-36 pt-28 sm:px-12 sm:pt-36 md:px-16 lg:px-24">
        <div className="mx-auto max-w-3xl text-center">
          {/* ── 정확성 ─────────────────────────────────────────────── */}
          <section>
            <Reveal>
              <h2 className="type-display-lg text-balance">
                {t("정확도와 한계", "Accuracy and its limits")}
              </h2>
            </Reveal>
            <Para delay={0.1}>
              {t(
                "별 위치는 0.01° 안쪽으로 맞습니다. 달의 지평시차(최대 1°)까지 넣었습니다. 이걸 빼면 화면 속 달이 실제 달에서 달 지름 두 개만큼 빗나갑니다. 대기굴절은 넣지 않았습니다. 하늘 전체를 강체로 돌리는 구조라 고도마다 다른 굴절을 줄 수 없어서, 지평선의 별이 약 0.5° 낮게 그려집니다. 화면에서 6픽셀쯤입니다.",
                "Star positions are good to better than 0.01°. The Moon's topocentric parallax, up to a degree, is included; leave it out and the rendered Moon sits two Moon-widths off the real one. Atmospheric refraction is not. The whole sky turns as one rigid shell, so there is no way to bend it by a different amount at each altitude, and a star on the horizon is drawn about 0.5° low. That is roughly six pixels.",
              )}
            </Para>
            <Para delay={0.18}>
              {t(
                "손 인식은 조명에 약합니다. 역광이거나 아주 어두우면 관절 추정이 끊기는데, 스켈레톤이 사라지니 바로 알 수 있습니다. 그때도 드래그와 휠로 똑같이 항해할 수 있습니다. 어떻게 실패하든 막다른 길이 되지 않게 만들었습니다.",
                "Hand tracking is fragile in bad light. Backlight or near-darkness breaks the joint estimate, and you can see it happen because the skeleton disappears. Dragging and scrolling then get you to exactly the same place: no failure path is a dead end.",
              )}
            </Para>
          </section>

        </div>
      </div>
    </>
  );
}
