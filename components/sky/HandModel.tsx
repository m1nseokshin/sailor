"use client";

import { useEffect, useRef } from "react";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { asset } from "@/lib/asset";
import type { Landmark } from "@/lib/gestures";

interface Props {
  landmarksRef: React.RefObject<Landmark[] | null>;
  /** MediaPipe가 판정한 손 좌우. 없으면 오른손 모델을 쓴다. */
  handednessRef: React.RefObject<"Left" | "Right" | null>;
  active: boolean;
  nightMode: boolean;
}

/**
 * WebXR 'generic-hand' 모델 (MIT, @webxr-input-profiles/assets).
 * 관절 25개가 Armature 아래 평평하게(부모-자식 없이) 놓여 있어서, 각 관절의
 * 월드 위치·방향을 직접 써 넣으면 된다. 이름은 WebXR Hand Input 관절과 같다.
 */
const JOINTS = [
  "wrist",
  "thumb-metacarpal",
  "thumb-phalanx-proximal",
  "thumb-phalanx-distal",
  "thumb-tip",
  "index-finger-metacarpal",
  "index-finger-phalanx-proximal",
  "index-finger-phalanx-intermediate",
  "index-finger-phalanx-distal",
  "index-finger-tip",
  "middle-finger-metacarpal",
  "middle-finger-phalanx-proximal",
  "middle-finger-phalanx-intermediate",
  "middle-finger-phalanx-distal",
  "middle-finger-tip",
  "ring-finger-metacarpal",
  "ring-finger-phalanx-proximal",
  "ring-finger-phalanx-intermediate",
  "ring-finger-phalanx-distal",
  "ring-finger-tip",
  "pinky-finger-metacarpal",
  "pinky-finger-phalanx-proximal",
  "pinky-finger-phalanx-intermediate",
  "pinky-finger-phalanx-distal",
  "pinky-finger-tip",
] as const;

/**
 * MediaPipe의 좌우 판정을 어느 메시에 연결하는가.
 *
 * 전면 카메라 영상은 좌우가 뒤집혀 있지 않지만, MediaPipe는 '거울상 입력'을 가정해
 * 좌우를 매긴다(진짜 오른손에 "Left"). 화면에 그릴 때 x를 한 번 뒤집으니 손 모양은
 * 다시 그 판정과 같은 쪽이 된다 — 그래서 판정을 그대로 쓴다.
 * ⚠️ 틀리면 살이 뒤집혀(안팎 반전) 어둡고 납작하게 보인다. 실제 카메라에서 그렇게
 *    보이면 이 값만 true로 바꾼다.
 */
const SWAP_HANDEDNESS = false;

/**
 * 관절 → MediaPipe 랜드마크. MediaPipe는 손가락마다 MCP·PIP·DIP·TIP 4점이고
 * 중수골(metacarpal) 관절이 없다. 그 자리는 손목→MCP 사이를 보간한다.
 * 엄지는 CMC·MCP·IP·TIP 4점이 WebXR의 4관절과 그대로 맞는다.
 */
const MP: ({ a: number; b?: number; t?: number })[] = [
  { a: 0 },
  { a: 1 },
  { a: 2 },
  { a: 3 },
  { a: 4 },
  { a: 0, b: 5, t: 0.33 },
  { a: 5 },
  { a: 6 },
  { a: 7 },
  { a: 8 },
  { a: 0, b: 9, t: 0.33 },
  { a: 9 },
  { a: 10 },
  { a: 11 },
  { a: 12 },
  { a: 0, b: 13, t: 0.33 },
  { a: 13 },
  { a: 14 },
  { a: 15 },
  { a: 16 },
  { a: 0, b: 17, t: 0.33 },
  { a: 17 },
  { a: 18 },
  { a: 19 },
  { a: 20 },
];

/** 각 관절이 가리킬 다음 관절. 손끝은 앞 관절의 방향을 그대로 이어받는다(-1). */
const NEXT = [
  -1, // wrist — 손바닥 기준틀로 따로 푼다
  2, 3, 4, -1, // thumb
  6, 7, 8, 9, -1, // index
  11, 12, 13, 14, -1, // middle
  16, 17, 18, 19, -1, // ring
  21, 22, 23, 24, -1, // pinky
];

/** 손바닥 기준틀을 세우는 관절: 손목, 중지 MCP, 검지 MCP, 새끼 MCP */
const W = 0;
const MID = 11;
const IDX = 6;
const PNK = 21;

const _f = new THREE.Vector3();
const _s = new THREE.Vector3();
const _z = new THREE.Vector3();
const _m = new THREE.Matrix4();

/** 앞(손목→중지)과 옆(새끼→검지)으로 오른손 직교 기준틀을 세운다. */
function palmQuat(
  w: THREE.Vector3,
  mid: THREE.Vector3,
  idx: THREE.Vector3,
  pnk: THREE.Vector3,
  out: THREE.Quaternion,
) {
  _f.subVectors(mid, w).normalize();
  _s.subVectors(idx, pnk);
  _s.addScaledVector(_f, -_s.dot(_f)).normalize();
  _z.crossVectors(_s, _f);
  _m.makeBasis(_s, _f, _z);
  return out.setFromRotationMatrix(_m);
}

interface Rig {
  root: THREE.Group;
  bones: THREE.Object3D[];
  restPos: THREE.Vector3[];
  restQuat: THREE.Quaternion[];
  restPalm: THREE.Quaternion;
  restLen: number;
  mat: THREE.MeshLambertMaterial;
  geoms: THREE.BufferGeometry[];
}

/**
 * 인식된 손을 반투명 3D 손 모델로 그린다. 카메라 영상은 여전히 화면에 띄우지 않는다.
 *
 * 스켈레톤 선과 같은 원칙이다 — 하늘 위에 얹히는 것이라 밝고 불투명하면 별을
 * 가린다. 그래서 몸 전체는 옅게, 윤곽(프레넬)만 또렷하게 해서 '유령 손'으로 둔다.
 *
 * ⚠️ 하늘 WebGL 씬에 넣지 않고 별도 캔버스·렌더러를 쓴다. 손은 화면 좌표계에 사는
 *    UI라서 직교 카메라 하나면 되고, 하늘 그룹의 회전과 섞이면 안 된다.
 */
export default function HandModel({ landmarksRef, handednessRef, active, nightMode }: Props) {
  const hostRef = useRef<HTMLCanvasElement>(null);
  const nightRef = useRef(nightMode);
  // 렌더 중에 ref를 쓰지 않고 이펙트에서 맞춘다. 모델 이펙트를 다시 만들지 않으려는 것.
  useEffect(() => {
    nightRef.current = nightMode;
  }, [nightMode]);

  useEffect(() => {
    if (!active) return;
    const canvas = hostRef.current;
    if (!canvas) return;

    let disposed = false;
    const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
    renderer.setClearColor(0x000000, 0);
    const scene = new THREE.Scene();
    const camera = new THREE.OrthographicCamera(0, 1, 0, -1, -4000, 4000);
    scene.add(new THREE.HemisphereLight(0xffffff, 0x445066, 2.2));
    const sun = new THREE.DirectionalLight(0xffffff, 1.4);
    sun.position.set(-0.4, 0.8, 1);
    scene.add(sun);

    const resize = () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(w, h, false);
      camera.left = 0;
      camera.right = w;
      camera.top = 0;
      camera.bottom = -h;
      camera.updateProjectionMatrix();
    };
    resize();
    window.addEventListener("resize", resize);

    // 반투명 재질. 안쪽은 옅고 가장자리(프레넬)는 진하다.
    const makeMaterial = () => {
      const mat = new THREE.MeshLambertMaterial({
        color: 0xffffff,
        emissive: 0x6b7280,
        transparent: true,
        opacity: 0.3,
        depthWrite: false,
        // 캔버스가 premultiplied라 색에 알파를 미리 곱해야 한다. 안 곱하면 같은
        // 색이 배경에 한 번 더 더해져서 '반투명'이 아니라 밝은 회색 덩어리가 된다.
        premultipliedAlpha: true,
      });
      mat.onBeforeCompile = (shader) => {
        shader.uniforms.uFade = { value: 1 };
        (mat.userData as { shader?: typeof shader }).shader = shader;
        shader.fragmentShader = shader.fragmentShader
          .replace("void main() {", "uniform float uFade;\nvoid main() {")
          .replace(
            "#include <premultiplied_alpha_fragment>",
            `// 직교 카메라라 시선은 어디서나 (0,0,1)이다. vViewPosition으로 방향을
            // 잡으면 화면 가장자리일수록 시선이 기울어져 전체가 '가장자리'가 된다.
            float fres = pow(1.0 - abs(normalize(vNormal).z), 1.8);
            gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(1.0), fres * 0.6);
            gl_FragColor.a = clamp(opacity + fres * 0.7, 0.0, 1.0) * uFade;
            #include <premultiplied_alpha_fragment>`,
          );
      };
      return mat;
    };

    const loader = new GLTFLoader();
    const load = (file: string) =>
      new Promise<THREE.Group>((res, rej) =>
        loader.load(asset(file), (g) => res(g.scene), undefined, rej),
      );

    const rigs: Partial<Record<"Left" | "Right", Rig>> = {};
    const build = (root: THREE.Group): Rig => {
      const mat = makeMaterial();
      const geoms: THREE.BufferGeometry[] = [];
      // 깊이만 먼저 쓰는 패스. 반투명 메시는 손가락 관절처럼 살이 겹치는 자리에서
      // 두 겹이 다 그려져 밝은 띠가 생긴다. 색 없이 깊이만 먼저 써 두면 가장
      // 앞쪽 한 겹만 통과한다.
      const depthMat = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: true });
      mat.userData.depthMat = depthMat;
      const skinned: THREE.SkinnedMesh[] = [];
      root.traverse((o) => {
        const m = o as THREE.SkinnedMesh;
        if (m.isSkinnedMesh) skinned.push(m);
      });
      for (const m of skinned) {
        m.material = mat;
        m.frustumCulled = false;
        m.renderOrder = 2;
        geoms.push(m.geometry);
        const pre = new THREE.SkinnedMesh(m.geometry, depthMat);
        pre.bind(m.skeleton, m.bindMatrix);
        pre.frustumCulled = false;
        pre.renderOrder = 1;
        m.parent?.add(pre);
      }
      root.updateMatrixWorld(true);
      const bones = JOINTS.map((n) => root.getObjectByName(n)!);
      const restPos = bones.map((b) => b.getWorldPosition(new THREE.Vector3()));
      const restQuat = bones.map((b) => b.getWorldQuaternion(new THREE.Quaternion()));
      const restPalm = palmQuat(
        restPos[W],
        restPos[MID],
        restPos[IDX],
        restPos[PNK],
        new THREE.Quaternion(),
      );
      const restLen = restPos[MID].distanceTo(restPos[W]);
      root.visible = false;
      scene.add(root);
      return { root, bones, restPos, restQuat, restPalm, restLen, mat, geoms };
    };

    void Promise.all([load("/models/hand-right.glb"), load("/models/hand-left.glb")])
      .then(([r, l]) => {
        if (disposed) return;
        rigs.Right = build(r);
        rigs.Left = build(l);
      })
      .catch(() => {
        /* 모델을 못 불러오면 그리지 않는다 — 조작에는 영향이 없다. */
      });

    // ── 프레임 루프 ───────────────────────────────────────────────
    const T = Array.from({ length: 25 }, () => new THREE.Vector3());
    const qPalm = new THREE.Quaternion();
    const qRp = new THREE.Quaternion();
    const qInv = new THREE.Quaternion();
    const qj = new THREE.Quaternion();
    const dq = new THREE.Quaternion();
    const d0 = new THREE.Vector3();
    const d1 = new THREE.Vector3();
    const tint = new THREE.Color();
    const qJoint: THREE.Quaternion[] = Array.from({ length: 25 }, () => new THREE.Quaternion());

    let raf = 0;
    let last = performance.now();
    let fade = 0;
    // 좌우 판정은 몇 프레임 연속으로 같아야 바꾼다. 손을 펼 때 한두 프레임
    // 뒤집히는 판정에 따라 메시가 깜빡이면 안 된다.
    let side: "Left" | "Right" = "Right";
    let candidate: "Left" | "Right" = "Right";
    let streak = 0;

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const dt = Math.min((now - last) / 1000, 0.1);
      last = now;

      const lm = landmarksRef.current;
      fade += ((lm ? 1 : 0) - fade) * (1 - Math.exp(-dt / 0.18));

      const label = handednessRef.current;
      if (label) {
        if (label === candidate) streak++;
        else {
          candidate = label;
          streak = 1;
        }
        if (streak >= 6) side = candidate;
      }

      const w = window.innerWidth;
      const h = window.innerHeight;
      for (const k of ["Left", "Right"] as const) {
        const rg = rigs[k];
        if (rg) rg.root.visible = false;
      }
      const rig = rigs[SWAP_HANDEDNESS ? (side === "Left" ? "Right" : "Left") : side];
      if (!rig || !lm || fade < 0.01) {
        renderer.render(scene, camera);
        return;
      }

      // 랜드마크 → 화면 좌표(y 위로). 전면 카메라는 좌우가 뒤집혀 있어 x를 반전한다
      // (HandOverlay와 같은 규약). 깊이는 화면 폭 기준 같은 스케일로 쓴다.
      const mp = (i: number, out: THREE.Vector3) =>
        out.set((1 - lm[i].x) * w, -lm[i].y * h, -lm[i].z * w);
      const tmpB = new THREE.Vector3();
      for (let j = 0; j < 25; j++) {
        const m = MP[j];
        mp(m.a, T[j]);
        if (m.b !== undefined) {
          mp(m.b, tmpB);
          T[j].lerp(tmpB, m.t ?? 0);
        }
      }

      // 손바닥 기준틀: 모델 기본 자세 → 지금 자세
      palmQuat(T[W], T[MID], T[IDX], T[PNK], qPalm);
      qInv.copy(rig.restPalm).invert();
      qRp.copy(qPalm).multiply(qInv);
      const scale = T[MID].distanceTo(T[W]) / rig.restLen;

      for (let j = 0; j < 25; j++) {
        const nx = NEXT[j];
        qj.copy(qRp).multiply(rig.restQuat[j]);
        if (nx >= 0) {
          // 뼈의 방향을 다음 관절 쪽으로 돌린다
          d0.subVectors(rig.restPos[nx], rig.restPos[j]).applyQuaternion(qRp).normalize();
          d1.subVectors(T[nx], T[j]).normalize();
          dq.setFromUnitVectors(d0, d1);
          qJoint[j].copy(dq).multiply(qj);
        } else if (j === W) {
          qJoint[j].copy(qj);
        } else {
          // 손끝: 앞 관절의 방향을 그대로
          qJoint[j].copy(qJoint[j - 1]);
        }
        const b = rig.bones[j];
        b.position.copy(T[j]);
        b.quaternion.copy(qJoint[j]);
        b.scale.setScalar(scale);
      }

      // 색: 밤 모드에서는 적색(암순응 보존), 아니면 흰색
      tint.set(nightRef.current ? 0xff6a52 : 0xffffff);
      rig.mat.color.copy(tint);
      rig.mat.emissive.copy(tint).multiplyScalar(0.5);
      const sh = (rig.mat.userData as { shader?: { uniforms: { uFade: { value: number } } } }).shader;
      if (sh) sh.uniforms.uFade.value = fade;

      rig.root.visible = true;
      rig.root.updateMatrixWorld(true);
      renderer.render(scene, camera);
    };
    raf = requestAnimationFrame(frame);

    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
      for (const k of ["Left", "Right"] as const) {
        const rg = rigs[k];
        if (!rg) continue;
        rg.mat.dispose();
        (rg.mat.userData.depthMat as THREE.Material | undefined)?.dispose();
        for (const g of rg.geoms) g.dispose();
      }
      renderer.dispose();
    };
  }, [active, landmarksRef, handednessRef]);

  if (!active) return null;

  return (
    <canvas
      ref={hostRef}
      // 피드백 링(HandOverlay, z-20)보다 아래에 둔다 — 링이 손 위에 얹혀야 읽힌다.
      className="pointer-events-none absolute inset-0 z-[19] h-full w-full"
      aria-hidden
    />
  );
}
