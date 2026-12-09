"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { asset } from "./asset";
import { readHand, type HandState, type Landmark } from "./gestures";

export type HandStatus =
  | "idle"
  | "insecure"
  | "unsupported"
  | "loading"
  | "pending"
  | "running"
  | "denied"
  | "busy"
  | "not-found"
  | "failed";

/**
 * 전면 카메라 + MediaPipe HandLandmarker.
 *
 * 영상은 화면에 보여주지 않는다 — 인식 입력으로만 쓰고, 사용자에게는 손 스켈레톤만
 * 그려 준다. <video>는 DOM에 있어야 프레임이 디코딩되므로 제거하지 말고
 * 화면 밖으로 숨긴다(display:none이면 일부 브라우저가 디코딩을 멈춘다).
 */
interface HandResult {
  landmarks: Landmark[][];
  handedness?: { categoryName: string }[][];
  handednesses?: { categoryName: string }[][];
}

export function useHandTracking(active: boolean) {
  const [status, setStatus] = useState<HandStatus>("idle");
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const landmarkerRef = useRef<{
    detectForVideo: (v: HTMLVideoElement, t: number) => HandResult;
    close: () => void;
  } | null>(null);

  /** 최신 손 상태. 60fps 리렌더를 피하려고 ref에 둔다. */
  const handRef = useRef<HandState | null>(null);
  /** 스켈레톤 그리기용 원시 랜드마크 (미러링 전). */
  const landmarksRef = useRef<Landmark[] | null>(null);
  /** MediaPipe가 판정한 손 좌우. 3D 손 모델의 좌/우 메시를 고르는 데 쓴다. */
  const handednessRef = useRef<"Left" | "Right" | null>(null);
  const rafRef = useRef(0);
  const lastVideoTime = useRef(-1);
  const lastInferRef = useRef(0);

  const stop = useCallback(() => {
    cancelAnimationFrame(rafRef.current);
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    handRef.current = null;
    landmarksRef.current = null;
    // 멈춘 뒤에도 status가 running이면 소비자가 '켜져 있다'고 오판한다
    setStatus((prev) => (prev === "running" ? "idle" : prev));
  }, []);

  const start = useCallback(async (): Promise<HandStatus> => {
    if (typeof window === "undefined") return "unsupported";
    if (!window.isSecureContext) {
      setStatus("insecure");
      return "insecure";
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setStatus("unsupported");
      return "unsupported";
    }

    // 1) 카메라 먼저. 사용자 제스처 직후에 불러야 권한 팝업이 뜬다.
    setStatus("pending");
    try {
      // 손을 비추는 용도이므로 전면 카메라. ideal이지 exact가 아니다 —
      // exact는 후면 카메라만 있는 기기에서 OverconstrainedError를 던진다.
      streamRef.current = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: "user" },
          width: { ideal: 640 },
          height: { ideal: 480 },
          frameRate: { ideal: 30 },
        },
        audio: false,
      });
    } catch (err) {
      const name = (err as DOMException)?.name;
      const s: HandStatus =
        name === "NotAllowedError" || name === "SecurityError"
          ? "denied"
          : name === "NotReadableError" || name === "AbortError"
            ? "busy"
            : "not-found";
      setStatus(s);
      return s;
    }

    const v = videoRef.current;
    if (v) {
      v.srcObject = streamRef.current;
      try {
        await v.play();
      } catch {
        /* playsInline + muted면 통과한다 */
      }
    }

    // 2) 모델 로드. WASM과 .task 모두 자체 호스팅이라 오프라인·basePath 모두 안전하다.
    setStatus("loading");
    try {
      const { FilesetResolver, HandLandmarker } = await import("@mediapipe/tasks-vision");
      const fileset = await FilesetResolver.forVisionTasks(asset("/mediapipe/wasm"));
      const options = (delegate: "GPU" | "CPU") => ({
        baseOptions: {
          modelAssetPath: asset("/models/hand_landmarker.task"),
          delegate,
        },
        runningMode: "VIDEO" as const,
        // 손 하나만 본다. 두 손을 켜면 인식 부하가 두 배가 되고,
        // 지금 제스처 어휘에는 한 손이면 충분하다.
        numHands: 1,
        minHandDetectionConfidence: 0.5,
        minHandPresenceConfidence: 0.5,
        minTrackingConfidence: 0.5,
      });

      // ⚠️ GPU 델리게이트는 WebGL 컨텍스트를 하나 더 만든다. 하늘이 이미
      //    하나를 쓰고 있어서 기기에 따라 여기서 실패하는데, 그때 통째로
      //    포기하면 사용자에겐 '손 인식이 안 된다'로만 보인다. CPU로 물러선다.
      let landmarker;
      try {
        landmarker = await HandLandmarker.createFromOptions(fileset, options("GPU"));
      } catch {
        landmarker = await HandLandmarker.createFromOptions(fileset, options("CPU"));
      }
      landmarkerRef.current = landmarker as unknown as typeof landmarkerRef.current;
    } catch {
      stop();
      setStatus("failed");
      return "failed";
    }

    setStatus("running");
    return "running";
  }, [stop]);

  /**
   * <video>가 마운트되는 순간 스트림을 붙인다.
   *
   * ⚠️ 이게 없으면 손 인식이 통째로 죽는다. <video>는 하늘 화면에서만
   *    마운트되는데, 인트로의 '항해 시작'에서 start()를 부르면 그 시점에
   *    videoRef.current가 null이라 srcObject를 붙일 곳이 없다. 그런데 권한도
   *    받고 모델도 뜨기 때문에("Graph successfully started running") 로그는
   *    멀쩡해 보이고, readyState만 0에서 안 올라간 채 추론이 한 번도 안 돈다.
   */
  const attachVideo = useCallback((el: HTMLVideoElement | null) => {
    videoRef.current = el;
    if (el && streamRef.current && el.srcObject !== streamRef.current) {
      el.srcObject = streamRef.current;
      void el.play().catch(() => {
        /* playsInline + muted면 통과한다 */
      });
    }
  }, []);

  /**
   * 진단용 계수. 손 인식이 '그냥 안 될' 때 어디서 막혔는지 가르는 유일한 단서다.
   *   infers 0        → 추론이 아예 안 불린다 (영상이 안 흐른다)
   *   infers↑ hits 0  → 추론은 도는데 손을 못 찾는다 (조명·거리·프레이밍)
   *   errors↑         → 추론이 던진다 (lastError를 볼 것)
   */
  const statsRef = useRef({ infers: 0, hits: 0, errors: 0, lastError: "" });

  // 인식 루프
  useEffect(() => {
    if (status !== "running") return;

    // 카메라는 30fps인데 rAF는 60Hz다. 추론을 60번 돌려봐야 절반은 같은 프레임이고,
    // 추론이 이 앱에서 가장 비싼 작업이라 그대로 두면 렌더 프레임을 잡아먹는다.
    // 24Hz면 손동작 판정에 충분하고, 팬은 어차피 속도 적분이라 부드럽게 이어진다.
    const INFER_INTERVAL = 1000 / 24;

    const tick = () => {
      rafRef.current = requestAnimationFrame(tick);
      const now = performance.now();
      if (now - lastInferRef.current < INFER_INTERVAL) return;

      const v = videoRef.current;
      const lm = landmarkerRef.current;
      if (!v || !lm) return;
      // 어떤 순서로 마운트됐든 스트림이 붙어 있게 한다 — 마지막 안전망이다.
      if (streamRef.current && v.srcObject !== streamRef.current) {
        v.srcObject = streamRef.current;
        void v.play().catch(() => {});
      }
      if (v.readyState < 2) return;
      // 같은 프레임을 두 번 넣으면 MediaPipe가 타임스탬프 오류를 던진다
      if (v.currentTime === lastVideoTime.current) return;
      lastVideoTime.current = v.currentTime;
      lastInferRef.current = now;

      let res: HandResult;
      try {
        res = lm.detectForVideo(v, now);
        statsRef.current.infers++;
      } catch (err) {
        // ⚠️ 조용히 삼키면 안 된다. 매 프레임 던지고 있어도 화면에는 아무 일도
        //    일어나지 않아서 '그냥 안 되는' 상태가 된다.
        statsRef.current.errors++;
        statsRef.current.lastError = (err as Error)?.message?.slice(0, 120) ?? "unknown";
        return;
      }

      const hand = res.landmarks?.[0];
      if (!hand || hand.length < 21) {
        handRef.current = null;
        landmarksRef.current = null;
        handednessRef.current = null;
        return;
      }
      landmarksRef.current = hand;
      // 버전에 따라 필드 이름이 handedness / handednesses 로 갈린다
      const cat = (res.handedness ?? res.handednesses)?.[0]?.[0]?.categoryName;
      handednessRef.current = cat === "Left" || cat === "Right" ? cat : handednessRef.current;
      statsRef.current.hits++;
      const state = readHand(hand, true);
      handRef.current = state;
    };

    rafRef.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafRef.current);
  }, [status]);

  // 백그라운드로 가면 카메라를 놓는다. 죽은 트랙을 붙들고 있으면 마지막 프레임이
  // 얼어붙은 채 인식이 계속 실패한다.
  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === "hidden") {
        streamRef.current?.getVideoTracks().forEach((t) => (t.enabled = false));
      } else {
        streamRef.current?.getVideoTracks().forEach((t) => (t.enabled = true));
      }
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);

  useEffect(() => {
    if (!active) stop();
  }, [active, stop]);

  useEffect(
    () => () => {
      stop();
      landmarkerRef.current?.close();
      landmarkerRef.current = null;
    },
    [stop],
  );

  return { status, videoRef, attachVideo, handRef, landmarksRef, handednessRef, statsRef, start, stop };
}
