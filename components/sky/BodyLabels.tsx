"use client";

import { useEffect, useRef } from "react";
import * as THREE from "three";
import { radecToVec3 } from "@/lib/sky";
import { BODY_NAMES, type SolarBody } from "@/lib/solarBodies";

interface Props {
  /** SkyExperience가 1초마다 갱신한다. 행성은 그보다 빨리 움직이지 않는다. */
  bodiesRef: React.RefObject<SolarBody[]>;
  skyMatRef: React.RefObject<THREE.Matrix4>;
  cameraRef: React.RefObject<THREE.Camera | null>;
  containerRef: React.RefObject<HTMLElement | null>;
  lang: "ko" | "en";
  /** 열려 있는 천체. 더 밝게 띄운다. */
  activeId: string | null;
  onSelect?: (id: string) => void;
}

/** 이 아래로 지면 이름표도 숨긴다. 지면 돔이 해·달·행성을 덮는 높이와 맞춘다. */
const HORIZON_CUT = Math.sin((-0.5 * Math.PI) / 180);
/** 점에서 이름까지의 간격(px). 점을 가리지 않으면서 같은 것으로 읽히는 거리다. */
const GAP_PX = 9;
const FADE_TAU = 0.12;

/**
 * 해·달·행성 이름표.
 *
 * 행성은 별과 똑같은 점으로 그려져서, 이름이 없으면 사용자는 하늘에서 가장
 * 밝은 점이 목성이라는 걸 알 길이 없다. 별자리 이름표와 달리 점 '옆'에 붙인다 —
 * 별자리 이름은 넓은 영역을 가리키지만 행성 이름은 점 하나를 가리킨다.
 *
 * 좌표는 매 프레임 DOM에 직접 쓴다(ConstellationLabels와 같은 이유).
 */
export default function BodyLabels({
  bodiesRef,
  skyMatRef,
  cameraRef,
  containerRef,
  lang,
  activeId,
  onSelect,
}: Props) {
  const nodes = useRef(new Map<string, HTMLButtonElement | null>());
  const alphas = useRef(new Map<string, number>());
  const activeRef = useRef(activeId);
  useEffect(() => {
    activeRef.current = activeId;
  }, [activeId]);

  useEffect(() => {
    const v = new THREE.Vector3();
    let raf = 0;
    let last = performance.now();

    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      const dt = Math.min((now - last) / 1000, 0.1);
      last = now;
      const cam = cameraRef.current as THREE.PerspectiveCamera | null;
      const el = containerRef.current;
      if (!cam || !el) return;
      const w = el.clientWidth;
      const h = el.clientHeight;
      const k = 1 - Math.exp(-dt / FADE_TAU);

      const seen = new Set<string>();
      for (const b of bodiesRef.current) {
        const node = nodes.current.get(b.id);
        if (!node) continue;
        radecToVec3(b.ra, b.dec, 1, v).applyMatrix4(skyMatRef.current);
        let target = 0;
        if (v.y >= HORIZON_CUT) {
          v.multiplyScalar(100).project(cam);
          if (v.z <= 1 && Math.abs(v.x) <= 1.05 && Math.abs(v.y) <= 1.05) {
            const x = ((v.x + 1) / 2) * w;
            const y = ((1 - v.y) / 2) * h;
            // 해·달은 원반이라 반지름만큼 더 비켜 선다
            const discPx = cam.fov > 0 ? (b.angularDiameter / 2 / cam.fov) * h : 0;
            node.style.transform = `translate3d(${x + discPx + GAP_PX}px, ${y}px, 0) translate(0, -50%)`;
            target = 1;
          }
        }
        seen.add(b.id);
        const prev = alphas.current.get(b.id) ?? 0;
        const cur = prev + (target - prev) * k;
        alphas.current.set(b.id, cur);
        const tier = activeRef.current === b.id ? 1 : 0.82;
        node.style.opacity = String(cur * tier);
        node.style.pointerEvents = cur > 0.35 ? "auto" : "none";
      }
      // 계산이 실패해 빠진 천체는 숨긴다
      for (const [id, node] of nodes.current) {
        if (!node || seen.has(id)) continue;
        node.style.opacity = "0";
        node.style.pointerEvents = "none";
        alphas.current.set(id, 0);
      }
    };

    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [bodiesRef, skyMatRef, cameraRef, containerRef]);

  return (
    <div className="pointer-events-none absolute inset-0 z-10 overflow-hidden">
      {BODY_NAMES.map((b) => (
        <button
          key={b.id}
          ref={(el) => {
            if (el) nodes.current.set(b.id, el);
            else nodes.current.delete(b.id);
          }}
          type="button"
          onClick={() => onSelect?.(b.id)}
          // 별자리 이름(대문자 자간)과 다른 서체로 둬서 '점 하나의 이름'으로 읽히게 한다
          className="type-caption hud-shadow absolute left-0 top-0 whitespace-nowrap py-1 pr-2 text-xs font-medium text-white will-change-transform"
          style={{ opacity: 0 }}
        >
          {lang === "ko" ? b.ko : b.en}
        </button>
      ))}
    </div>
  );
}
