"use client";

import { useFrame, useThree } from "@react-three/fiber";
import { useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { altAzToWorld, SKY_RADIUS } from "@/lib/sky";

interface Props {
  tint: THREE.Color;
}

/** 셸 반지름. 하늘보다 살짝 안쪽에 둔다. */
const R = SKY_RADIUS * 0.88;

/** 동시에 살아 있는 도약의 최대 수. 여러 마리가 겹치면 '가끔'이 아니게 된다. */
const MAX_EVENTS = 2;
/** 도약 하나가 만드는 물방울 수 (나올 때 + 들어갈 때). */
const DROPS = 44;

const NEXT_MIN = 9;
const NEXT_MAX = 26;

/**
 * 고래 몸길이(도). 14m짜리가 8°면 대략 100m 앞이다.
 * ⚠️ 기준 화각을 넓히면(DEFAULT_H_FOV_DEG) 화면에서 차지하는 픽셀이 그만큼
 *    줄어든다 — 3.4°였을 때 모바일에서 24px밖에 안 돼 형태가 안 읽혔다.
 */
const BODY_DEG = 8;
/** 물방울 중력 (도/초²). */
const GRAVITY = 3.2;

interface Drop {
  az: number;
  vAz: number;
  vAlt: number;
  /** 튀기 시작하는 시각(초, 이벤트 나이 기준). */
  start: number;
  size: number;
}

interface Leap {
  /** 이벤트가 시작된 뒤 흐른 시간(초). */
  age: number;
  /** 도약(공중) 구간의 길이(초). */
  dur: number;
  /** 물보라까지 다 끝나는 시각(초). */
  end: number;
  /** 꼬리가 수면을 치는 시각(초). 몸통은 이때까지 그려진다. */
  tTail: number;
  az0: number;
  dAz: number;
  peak: number;
  alt0: number;
  size: number;
  drops: Drop[];
}

/**
 * 혹등고래 실루엣을 코드로 그린다 (외부 에셋 없음).
 * 왼쪽으로 헤엄칠 때는 셰이더에서 UV를 뒤집으므로 그림은 하나면 된다.
 */
function whaleTexture(): THREE.Texture {
  // 1024×512로 그리되 좌표는 512×256 기준으로 쓴다 — 확대해서 몸이 커져도
  // 윤곽이 뭉개지지 않게 해상도만 두 배로 올린다.
  const S = 2;
  const W = 512 * S;
  const H = 256 * S;
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const g = c.getContext("2d")!;
  g.scale(S, S);

  // ⚠️ 모서리를 lineTo로 꺾지 않는다. 지느러미를 직선으로 이으면 각진 종이
  //    오림처럼 보인다. 전부 곡선으로 잇고 끝만 살짝 뾰족하게 둔다.
  // 돌고래와 달리 머리가 뭉툭하고 몸이 굵다 — 부리가 없고 턱이 크게 둥글다.
  const body = new Path2D();
  body.moveTo(492, 150); // 주둥이 끝
  body.bezierCurveTo(474, 108, 424, 82, 362, 84); // 머리 위 → 등
  body.bezierCurveTo(318, 85, 280, 88, 244, 84); // 등
  body.bezierCurveTo(238, 76, 232, 68, 226, 62); // 등지느러미 앞 (작은 혹 위에 앉는다)
  body.bezierCurveTo(224, 72, 222, 82, 214, 88); // 등지느러미 뒤
  body.bezierCurveTo(170, 94, 130, 104, 102, 116); // 등 → 꼬리자루
  body.bezierCurveTo(80, 98, 52, 78, 22, 70); // 꼬리 위 갈래
  body.bezierCurveTo(40, 92, 48, 106, 52, 120); // 위 갈래 안쪽 → 꼬리 홈
  body.bezierCurveTo(50, 140, 42, 160, 24, 186); // 꼬리 홈 → 아래 갈래
  body.bezierCurveTo(56, 172, 86, 154, 110, 144); // 꼬리자루 아래
  body.bezierCurveTo(160, 170, 240, 200, 338, 204); // 배
  body.bezierCurveTo(320, 226, 284, 248, 248, 256); // 가슴지느러미 뒷날 (길다)
  body.bezierCurveTo(292, 240, 346, 226, 374, 206); // 가슴지느러미 앞날
  body.bezierCurveTo(412, 202, 466, 190, 488, 166); // 턱 밑 → 턱끝
  body.closePath();

  // ── 선화 ──────────────────────────────────────────────────────────
  // 이 화면은 검정 바탕에 흰 스트로크(별자리선·지평선)로 말한다. 고래만 명암을
  // 먹인 입체로 그리면 혼자 다른 세계에서 온 것처럼 보인다 — 같은 선으로 그린다.
  // 안쪽은 검게 채운다: 비워 두면 고래 뒤의 별이 몸을 뚫고 비쳐 형태가 흐려진다.
  //
  // ⚠️ 선 굵기는 화면 크기에서 거꾸로 센다. 몸이 화면에서 150px쯤인데 텍스처는
  //    1024px이라 7배 줄어든다 — 가는 선(1.5)으로 그리면 0.3px가 되어 사라진다.
  g.fillStyle = "rgba(0,0,0,0.92)";
  g.fill(body);

  g.save();
  g.clip(body);
  g.lineCap = "round";
  g.lineJoin = "round";
  g.strokeStyle = "rgba(255,255,255,0.3)";

  // 턱 밑 주름(복부 홈) — 선화에서도 '고래'를 가장 빨리 알아보게 하는 무늬
  g.lineWidth = 3;
  for (let i = 0; i < 7; i++) {
    const x0 = 462 - i * 16;
    const y0 = 178 + i * 3.4;
    g.beginPath();
    g.moveTo(x0, y0);
    g.bezierCurveTo(x0 - 40, y0 + 4, x0 - 86, y0 + 8, x0 - 120, y0 + 11);
    g.stroke();
  }

  // 꼬리지느러미 가운데 선과 가슴지느러미 뼈대 — 판이 아니라 구조로 읽히게
  g.lineWidth = 3;
  g.beginPath();
  g.moveTo(104, 130);
  g.bezierCurveTo(80, 128, 52, 124, 40, 122);
  g.stroke();
  g.beginPath();
  g.moveTo(352, 206);
  g.bezierCurveTo(318, 222, 286, 240, 256, 252);
  g.stroke();

  // 입선 — 눈 아래까지 길게
  g.lineWidth = 3.4;
  g.beginPath();
  g.moveTo(490, 154);
  g.bezierCurveTo(466, 158, 436, 160, 404, 156);
  g.stroke();

  g.restore();

  // 머리와 턱의 혹 — 점으로
  g.fillStyle = "rgba(255,255,255,0.4)";
  for (const [x, y] of [
    [470, 116],
    [452, 102],
    [434, 94],
    [414, 90],
  ] as const) {
    g.beginPath();
    g.arc(x, y, 3.4, 0, Math.PI * 2);
    g.fill();
  }

  // 눈 — 속이 찬 흰 점 하나. 선화에서는 눈이 시선과 방향을 정한다.
  g.fillStyle = "rgba(255,255,255,0.5)";
  g.beginPath();
  g.arc(396, 150, 4.6, 0, Math.PI * 2);
  g.fill();

  // 윤곽 — 가장 굵고 가장 밝다
  g.lineWidth = 4.6;
  g.lineJoin = "round";
  g.strokeStyle = "rgba(255,255,255,0.4)";
  g.stroke(body);

  const t = new THREE.CanvasTexture(c);
  t.anisotropy = 4;
  t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

const BODY_VERT = /* glsl */ `
uniform float uBend;
uniform float uFlip;
varying vec2 vUv;
varying vec3 vWorld;
void main() {
  vUv = uv;
  // 꼬리 쪽일수록 많이 휜다. 판이 뻣뻣하면 '날아가는 스티커'로 보이고,
  // 꼬리가 몸을 따라 늦게 끌려오는 휨이 있어야 헤엄치는 몸으로 읽힌다.
  float tail = uFlip > 0.5 ? uv.x : 1.0 - uv.x;
  vec3 pos = position;
  pos.y += uBend * tail * tail;
  vec4 wp = modelMatrix * vec4(pos, 1.0);
  vWorld = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const BODY_FRAG = /* glsl */ `
precision mediump float;
uniform sampler2D uMap;
uniform vec3  uTint;
// ⚠️ 정점 셰이더와 같은 uniform이라 정밀도를 명시해야 한다(정점은 기본 highp,
// 프래그먼트는 mediump라 어긋나면 프로그램 링크가 실패한다).
uniform highp float uFlip;
varying vec2 vUv;
varying vec3 vWorld;

void main() {
  vec2 uv = vec2(uFlip > 0.5 ? 1.0 - vUv.x : vUv.x, vUv.y);
  vec4 tex = texture2D(uMap, uv);
  if (tex.a < 0.02) discard;

  // ⚠️ 수면 아래는 '투명해지는' 게 아니라 '가려지는' 것이다. 몸 전체를
  //    페이드시키면 유령처럼 스르륵 사라져서 즉시 인위적으로 보인다.
  //    눈이 수면 높이에 있으므로 월드 y=0이 곧 수면이고, 그 아래를 잘라내면
  //    물속으로 파고드는 것처럼 보인다.
  float y = normalize(vWorld).y;
  float cut = smoothstep(-0.0016, 0.0016, y);
  if (cut < 0.01) discard;

  // 수면에 닿는 선은 젖어서 살짝 더 밝다
  float rim = exp(-pow(y / 0.0035, 2.0)) * 0.55;

  // 텍스처에 구워 둔 명암을 그대로 쓴다 — 등이 밝고 배가 어두워야 부피가 생긴다.
  gl_FragColor = vec4(uTint * (tex.rgb + rim), tex.a * cut);
}`;

/**
 * 밤바다에서 혹등고래가 솟구쳐 오른다.
 *
 * ⚠️ 스프라이트가 아니라 메시다. 스프라이트는 프래그먼트에서 월드 좌표를 알 수
 *    없어 수면으로 잘라낼 수가 없다. 카메라를 향해 세운 판이면 modelMatrix가
 *    그대로 월드 변환이라 y=0으로 자르는 게 정확해진다.
 *
 * ⚠️ 씬 객체를 JSX로 만들지 말 것 — r3f가 리렌더마다 prop을 되돌려서
 *    useFrame이 켜 둔 visible이 곧바로 꺼진다 (AGENTS.md 참조).
 */
export default function SeaLife({ tint }: Props) {
  const { gl, camera } = useThree();
  const matRef = useRef<THREE.ShaderMaterial>(null);
  const events = useRef<Leap[]>([]);
  const nextAt = useRef(-1);

  const tex = useMemo(() => whaleTexture(), []);

  const bodies = useMemo(
    () =>
      Array.from({ length: MAX_EVENTS }, () => {
        const geo = new THREE.PlaneGeometry(1, 1, 24, 1);
        const mat = new THREE.ShaderMaterial({
          vertexShader: BODY_VERT,
          fragmentShader: BODY_FRAG,
          uniforms: {
            uMap: { value: tex },
            uTint: { value: new THREE.Color(1, 1, 1) },
            uFlip: { value: 0 },
            uBend: { value: 0 },
          },
          transparent: true,
          depthTest: false,
          depthWrite: false,
          side: THREE.DoubleSide,
        });
        const m = new THREE.Mesh(geo, mat);
        m.visible = false;
        m.renderOrder = 8;
        m.frustumCulled = false;
        return m;
      }),
    [tex],
  );

  useLayoutEffect(() => {
    for (const b of bodies) {
      ((b.material as THREE.ShaderMaterial).uniforms.uTint.value as THREE.Color).copy(tint);
    }
  }, [bodies, tint]);

  useLayoutEffect(() => {
    const t = tex;
    const list = bodies;
    return () => {
      t.dispose();
      for (const b of list) {
        b.geometry.dispose();
        (b.material as THREE.ShaderMaterial).dispose();
      }
    };
  }, [tex, bodies]);

  // ── 물보라 (점) ────────────────────────────────────────────────────
  const geometry = useMemo(() => {
    const n = MAX_EVENTS * DROPS;
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    g.setAttribute("aAlpha", new THREE.BufferAttribute(new Float32Array(n), 1));
    g.setAttribute("aSize", new THREE.BufferAttribute(new Float32Array(n), 1));
    return g;
  }, []);

  useLayoutEffect(() => () => geometry.dispose(), [geometry]);

  const uniforms = useMemo(
    () => ({ uPixelRatio: { value: 1 }, uTint: { value: tint.clone() } }),
    [tint],
  );

  useLayoutEffect(() => {
    const m = matRef.current;
    if (!m) return;
    m.uniforms.uPixelRatio.value = gl.getPixelRatio();
    (m.uniforms.uTint.value as THREE.Color).copy(tint);
  }, [gl, tint]);

  const v = useMemo(() => new THREE.Vector3(), []);

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.1);

    // ── 새 도약 ──────────────────────────────────────────────────────
    if (nextAt.current < 0) nextAt.current = 4 + Math.random() * 8;
    nextAt.current -= dt;
    if (nextAt.current <= 0 && events.current.length < MAX_EVENTS) {
      nextAt.current = NEXT_MIN + Math.random() * (NEXT_MAX - NEXT_MIN);

      // 무거운 몸이라 돌고래보다 느리고 길게 솟았다 떨어진다
      const dur = 2.3 + Math.random() * 1.0;
      const peak = 2.4 + Math.random() * 2.6;
      // 물속에서 충분히 아래에서 출발해야 몸이 서서히 드러난다
      const alt0 = -(3.4 + Math.random() * 2.0);
      const az0 = Math.random() * 360;
      // 가로 폭은 높이에 비례시킨다. 폭이 좁으면 접선이 거의 수직이라 정점에서
      // 한꺼번에 180도 돌아 '제자리에서 홱 뒤집는' 동작이 된다. 폭을 넓혀야
      // 수면을 뚫을 때 ~65°, 정점에서 0°, 들어갈 때 ~-65°로 매끄럽게 이어진다.
      const dAz = (Math.random() < 0.5 ? -1 : 1) * (peak - alt0) * (1.15 + Math.random() * 0.3);
      const evSize = 0.85 + Math.random() * 0.4;
      const lenDeg = BODY_DEG * evSize;

      // 포물선이 수면(고도 0)을 지나는 두 시각. 여기서 물이 튄다.
      const A = peak - alt0;
      const sArm = Math.sqrt(Math.max(0, 1 + alt0 / A));
      const tExit = ((1 - sArm) / 2) * dur;
      const tEntry = ((1 + sArm) / 2) * dur;

      const drops: Drop[] = [];
      const burst = (n: number, at: number, tAtAz: number, power: number) => {
        for (let i = 0; i < n; i++) {
          drops.push({
            az: az0 + dAz * (tAtAz / dur),
            vAz: (Math.random() - 0.5) * 3.2 * power,
            vAlt: (1.1 + Math.random() * 1.9) * power,
            start: at,
            size: 1.6 + Math.random() * 1.8,
          });
        }
      };
      // 나올 때는 몸이 물을 밀어 올리고, 들어갈 때가 더 크게 터진다
      // 꼬리가 마지막에 수면을 칠 때 한 번 더 터진다 — 머리가 들어간 뒤에도 몸은
      // 아직 공중에 있고, 꼬리가 물을 때리는 순간이 브리치의 끝이다.
      let tTail = tEntry + 0.3;
      for (let tt = tEntry; tt < dur * 1.6; tt += 0.02) {
        const u = tt / dur;
        const hAlt = alt0 + (peak - alt0) * 4 * u * (1 - u);
        const hv = (peak - alt0) * 4 * (1 - 2 * u);
        const th = Math.atan2(hv, Math.abs(dAz));
        if (hAlt - Math.sin(th) * lenDeg <= 0) {
          tTail = tt;
          break;
        }
      }
      burst(12, tExit, tExit, 0.9);
      burst(20, tEntry, tEntry, 1.25);
      burst(12, tTail, tTail, 1.0);

      events.current.push({
        age: 0,
        dur,
        end: Math.max(tEntry + 1.1, tTail + 1.1),
        tTail,
        az0,
        dAz,
        peak,
        alt0,
        size: evSize,
        drops,
      });
    }

    // ── 갱신 ─────────────────────────────────────────────────────────
    const pos = geometry.getAttribute("position") as THREE.BufferAttribute;
    const alpha = geometry.getAttribute("aAlpha") as THREE.BufferAttribute;
    const size = geometry.getAttribute("aSize") as THREE.BufferAttribute;
    const arr = pos.array as Float32Array;
    const aArr = alpha.array as Float32Array;
    const sArr = size.array as Float32Array;
    aArr.fill(0);

    let slot = 0;

    for (let e = events.current.length - 1; e >= 0; e--) {
      const ev = events.current[e];
      ev.age += dt;
      if (ev.age >= ev.end) {
        events.current.splice(e, 1);
        continue;
      }
      const base = slot * DROPS;
      const body = bodies[slot];
      slot++;

      // 몸통 — '머리'가 포물선을 그리고 몸이 뒤따른다.
      // ⚠️ 몸 중심을 포물선에 올리면 판자가 날아가는 것처럼 보인다. 실제 고래는
      //    머리가 먼저 수면을 뚫고 몸이 끌려 나오며, 들어갈 때도 머리가 먼저
      //    잠기고 꼬리가 마지막에 물을 친다. 그래서 궤적은 머리 점에 걸고,
      //    몸 중심은 진행 반대 방향으로 몸길이만큼 물려 둔다.
      const t = ev.age / ev.dur;
      const lenDeg = BODY_DEG * ev.size;
      const left = ev.dAz < 0;
      const sgn = left ? -1 : 1;
      const hAlt = ev.alt0 + (ev.peak - ev.alt0) * 4 * t * (1 - t);
      const hAz = ev.az0 + ev.dAz * t;
      const dAltDt = (ev.peak - ev.alt0) * 4 * (1 - 2 * t);
      // 접선 각. 코가 위를 향해 솟고, 정점에서 수평, 내려올 때 코가 아래로 간다.
      const angle = Math.atan2(dAltDt, Math.abs(ev.dAz));
      const tailAlt = hAlt - Math.sin(angle) * lenDeg;

      if (ev.age > ev.tTail + 0.15 || (hAlt < -0.6 && tailAlt < -0.6)) {
        body.visible = false;
      } else {
        // 머리에서 몸의 중심까지 (몸길이의 절반)
        const half = lenDeg * 0.5;
        const cAz = hAz - sgn * Math.cos(angle) * half;
        const cAlt = hAlt - Math.sin(angle) * half;
        altAzToWorld(cAz, cAlt, v).multiplyScalar(R);
        body.position.copy(v);

        // 카메라를 향해 판을 세운다. 그래야 어느 방위에서 봐도 옆모습이다.
        body.lookAt(camera.position);
        body.rotateZ(left ? -angle : angle);
        const bm = body.material as THREE.ShaderMaterial;
        bm.uniforms.uFlip.value = left ? 1 : 0;
        // 공중에서 몸을 비튼다(롤). 판이라 실제 회전은 못 하지만, 납작해졌다
        // 펴지는 폭 변화만으로도 '몸을 돌린다'가 읽힌다.
        const tw = Math.min(1, Math.max(0, (t - 0.15) / 0.7));
        const twist = tw * tw * (3 - 2 * tw);
        const sy = 1 - 0.42 * Math.sin(Math.PI * twist);
        // 포물선은 위로 볼록해서 꼬리가 접선보다 아래로 처진다. 몸을 뒤로 젖혔다
        // 펴는 동작을 얹어 몸이 활처럼 휜다.
        bm.uniforms.uBend.value = -0.1 - 0.12 * Math.sin(Math.PI * Math.min(1, t)) * 0.8;

        const len = lenDeg * (Math.PI / 180) * R;
        body.scale.set(len, (len / 2) * sy, 1);
        body.visible = true;
      }

      // 물보라
      for (let i = 0; i < DROPS; i++) {
        const k = base + i;
        const d = ev.drops[i];
        const tt = ev.age - d.start;
        if (tt <= 0) {
          sArr[k] = 0;
          continue;
        }
        const alt = d.vAlt * tt - GRAVITY * tt * tt;
        if (alt < -0.2) {
          sArr[k] = 0;
          continue;
        }
        altAzToWorld(d.az + d.vAz * tt, alt, v).multiplyScalar(R);
        arr[k * 3] = v.x;
        arr[k * 3 + 1] = v.y;
        arr[k * 3 + 2] = v.z;
        // 물방울은 튀어 오른 뒤 사그라든다
        aArr[k] = Math.max(0, 1 - tt / 1.0);
        sArr[k] = d.size * ev.size;
      }
    }

    for (let i = slot; i < bodies.length; i++) bodies[i].visible = false;

    pos.needsUpdate = true;
    alpha.needsUpdate = true;
    size.needsUpdate = true;
  });

  return (
    <>
      {/* 고래는 가장 가까이 있는 것이라 섬(7)보다도 앞에 그린다 */}
      {bodies.map((b, i) => (
        <primitive key={i} object={b} />
      ))}

      {/* 물보라 — 바다(5)·윤슬(5.5)보다 뒤, 물 위에 얹힌다 */}
      <points geometry={geometry} frustumCulled={false} renderOrder={5.7}>
        <shaderMaterial
          ref={matRef}
          vertexShader={/* glsl */ `
            attribute float aAlpha;
            attribute float aSize;
            uniform float uPixelRatio;
            varying float vAlpha;
            void main() {
              gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
              gl_PointSize = aSize * uPixelRatio;
              vAlpha = aAlpha;
            }
          `}
          fragmentShader={/* glsl */ `
            precision mediump float;
            uniform vec3 uTint;
            varying float vAlpha;
            void main() {
              if (vAlpha < 0.004) discard;
              float d = length(gl_PointCoord - 0.5);
              float a = smoothstep(0.5, 0.05, d) * vAlpha;
              if (a < 0.004) discard;
              gl_FragColor = vec4(uTint * vec3(0.92, 0.96, 1.0), a);
            }
          `}
          uniforms={uniforms}
          transparent
          depthWrite={false}
          depthTest={false}
          blending={THREE.AdditiveBlending}
        />
      </points>
    </>
  );
}
