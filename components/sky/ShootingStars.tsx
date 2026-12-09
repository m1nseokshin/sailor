"use client";

import { useFrame, useThree } from "@react-three/fiber";
import { useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { altAzToWorld, SKY_RADIUS } from "@/lib/sky";

const POOL = 3;
/** 꼬리를 이루는 점의 수. 많을수록 꼬리가 부드럽게 옅어진다. */
const SEG = 16;
const NEXT_MIN = 6;
const NEXT_MAX = 16;

interface Meteor {
  active: boolean;
  age: number;
  dur: number;
  az: number;
  alt: number;
  /** 하늘 위에서 가는 방향(도 단위 단위벡터). x=방위 쪽, y=고도 쪽 */
  dx: number;
  dy: number;
  speed: number;
  len: number;
}

/**
 * 별똥별.
 *
 * ⚠️ 하늘 그룹 '밖'(관측자 고정)이어야 한다. 별똥별은 대기에서 타는 것이라
 *    천구와 함께 돌지 않는다 — 하늘을 끌어도 같은 자리에서 그어져야 맞다.
 *
 * 지금 보고 있는 방향 근처에서만 만든다. 360° 어디서나 만들면 화면 밖에서 혼자
 * 지나가 버려 거의 본 사람이 없다. 별똥별은 짧고(0.5~1초) 한 번에 하나다.
 *
 * ⚠️ useFrame이 켜고 끄는 값(visible, 위치, 색)은 JSX에 적지 않는다. 객체를
 *    직접 만들어 <primitive>로 넘겨야 리렌더가 되돌리지 않는다(AGENTS.md 27).
 */
export default function ShootingStars({ tint }: { tint: THREE.Color }) {
  const { camera } = useThree();

  const lines = useMemo(
    () =>
      Array.from({ length: POOL }, () => {
        const g = new THREE.BufferGeometry();
        g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(SEG * 3), 3));
        g.setAttribute("color", new THREE.BufferAttribute(new Float32Array(SEG * 4), 4));
        const m = new THREE.LineBasicMaterial({
          vertexColors: true,
          transparent: true,
          depthTest: false,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        });
        const l = new THREE.Line(g, m);
        l.frustumCulled = false;
        l.renderOrder = 4.5;
        l.visible = false;
        return l;
      }),
    [],
  );

  useLayoutEffect(
    () => () => {
      for (const l of lines) {
        l.geometry.dispose();
        (l.material as THREE.Material).dispose();
      }
    },
    [lines],
  );

  const tintRef = useRef(tint);
  useLayoutEffect(() => {
    tintRef.current = tint;
  }, [tint]);

  const meteors = useRef<Meteor[]>(
    Array.from({ length: POOL }, () => ({
      active: false,
      age: 0,
      dur: 1,
      az: 0,
      alt: 0,
      dx: 1,
      dy: 0,
      speed: 0,
      len: 0,
    })),
  );
  const nextAt = useRef(-1);
  const v = useMemo(() => new THREE.Vector3(), []);
  const dir = useMemo(() => new THREE.Vector3(), []);

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.1);

    if (nextAt.current < 0) nextAt.current = 3 + Math.random() * 5;
    nextAt.current -= dt;
    if (nextAt.current <= 0) {
      nextAt.current = NEXT_MIN + Math.random() * (NEXT_MAX - NEXT_MIN);
      const slot = meteors.current.find((m) => !m.active);
      if (slot) {
        // 지금 보는 방향(방위·고도)
        camera.getWorldDirection(dir);
        const viewAz = (Math.atan2(dir.x, -dir.z) * 180) / Math.PI;
        const viewAlt = (Math.asin(Math.max(-1, Math.min(1, dir.y))) * 180) / Math.PI;
        // 시야 안쪽에서 시작. 수평선 위에서만(바다 위로는 떨어지지 않는다).
        slot.az = viewAz + (Math.random() - 0.5) * 36;
        slot.alt = Math.min(75, Math.max(14, viewAlt + (Math.random() - 0.3) * 26));
        // 대체로 아래로, 좌우 어느 쪽이든 비스듬히
        const ang = (Math.PI / 180) * (20 + Math.random() * 50);
        const side = Math.random() < 0.5 ? -1 : 1;
        slot.dx = Math.cos(ang) * side;
        slot.dy = -Math.sin(ang);
        slot.speed = 38 + Math.random() * 30; // 도/초
        slot.dur = 0.55 + Math.random() * 0.45;
        slot.len = 10 + Math.random() * 10; // 꼬리 길이(도)
        slot.age = 0;
        slot.active = true;
      }
    }

    for (let i = 0; i < POOL; i++) {
      const m = meteors.current[i];
      const line = lines[i];
      if (!m.active) {
        line.visible = false;
        continue;
      }
      m.age += dt;
      if (m.age >= m.dur) {
        m.active = false;
        line.visible = false;
        continue;
      }
      const u = m.age / m.dur;
      // 켜졌다가 꼬리를 끌며 꺼진다. 앞쪽이 빨리 오르고 천천히 식는다.
      const env = Math.sin(Math.PI * Math.pow(u, 0.7));

      const pos = (line.geometry.getAttribute("position") as THREE.BufferAttribute).array as Float32Array;
      const col = (line.geometry.getAttribute("color") as THREE.BufferAttribute).array as Float32Array;
      const t = tintRef.current;
      const travelled = m.speed * m.age;
      for (let k = 0; k < SEG; k++) {
        // k=0이 머리, k=SEG-1이 꼬리 끝
        const back = travelled - (k / (SEG - 1)) * m.len;
        const alt = m.alt + m.dy * Math.max(0, back);
        const az = m.az + (m.dx * Math.max(0, back)) / Math.max(0.3, Math.cos((alt * Math.PI) / 180));
        altAzToWorld(az, alt, v).multiplyScalar(SKY_RADIUS * 0.985);
        pos[k * 3] = v.x;
        pos[k * 3 + 1] = v.y;
        pos[k * 3 + 2] = v.z;
        const f = 1 - k / (SEG - 1);
        const a = Math.pow(f, 1.2) * env;
        col[k * 4] = t.r;
        col[k * 4 + 1] = t.g;
        col[k * 4 + 2] = t.b;
        col[k * 4 + 3] = a;
      }
      (line.geometry.getAttribute("position") as THREE.BufferAttribute).needsUpdate = true;
      (line.geometry.getAttribute("color") as THREE.BufferAttribute).needsUpdate = true;
      line.visible = true;
    }
  });

  return (
    <>
      {lines.map((l, i) => (
        <primitive key={i} object={l} />
      ))}
    </>
  );
}
