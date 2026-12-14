import { useCallback, useEffect, useRef, useState } from "react";
import TiltIndicator from "./TiltIndicator";
import SensorChips from "./SensorChips";
import {
  startCamera,
  stopCamera,
  captureFrame,
  getCamera,
  startOrientation,
  stopOrientation,
  requestOrientationPermission,
  startAmbientLight,
  stopAmbientLight,
  readGeolocation,
  collectSensorSnapshot,
  getOrientation,
  onOrientationChange,
  probeDepthSupport,
  type CapturedFrame,
} from "../sensors";
import { quickQuality, type QuickQuality } from "../lib/imageQuality";
import { localSettings } from "../lib/queue";
import { cameraRollDeg, screenAngle } from "../lib/handheldGeometry";
import type { SensorSnapshot } from "../types";

export interface CapturedShot {
  id: string;
  blob: Blob;
  width: number;
  height: number;
  sensors: SensorSnapshot;
  quality: QuickQuality;
  previewUrl: string;
  /** Foto "do jeito do pasto": na mão, de onde a pessoa estiver. */
  handheld?: boolean;
}

/** Fotos "do jeito do pasto" por coleta (extras, além das do ponto). */
export const MAX_PASTURE_PHOTOS = 2;
const MAX_ROLL_DEG = 15;

interface CameraViewProps {
  minPhotos: number;
  maxPhotos: number;
  photos: CapturedShot[];
  onCapture: (shot: CapturedShot) => void;
  onRemovePhoto: (id: string) => void;
  /** Mostra o botão de foto "do jeito do pasto" (coleta com balança). */
  pastureShots?: boolean;
  /** Fotos por toque no botão principal (rajada; as tremidas são descartadas). */
  burst?: number;
}

const BURST_INTERVAL_MS = 250;

export default function CameraView({
  minPhotos,
  maxPhotos,
  photos,
  onCapture,
  onRemovePhoto,
  pastureShots = false,
  burst = 1,
}: CameraViewProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const viewRef = useRef<HTMLDivElement | null>(null);
  const [pinchHint, setPinchHint] = useState(false);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tilt, setTilt] = useState<number | null>(null);
  const [pitch, setPitch] = useState<number | null>(null);
  const [roll, setRoll] = useState<number | null>(null);
  const [cameraInfo, setCameraInfo] = useState<ReturnType<typeof getCamera> | null>(null);
  const [lastQuality, setLastQuality] = useState<QuickQuality | null>(null);
  const [depth, setDepth] = useState<{ supported: boolean; reason: string }>({ supported: false, reason: "" });
  const [override, setOverride] = useState(false);
  const [sensorsOn, setSensorsOn] = useState(false);
  const [lastSnapshot, setLastSnapshot] = useState<SensorSnapshot | null>(null);
  const maxTilt = localSettings.maxTilt;

  async function enableSensors() {
    const granted = await requestOrientationPermission();
    if (granted) {
      startOrientation();
      startAmbientLight();
      setSensorsOn(true);
    }
  }

  // ---------------- permissões e inicialização ----------------
  useEffect(() => {
    let cancelled = false;
    let streamCleanup: (() => void) | null = null;

    (async () => {
      const granted = await requestOrientationPermission();
      if (!cancelled) {
        if (granted) startOrientation();
        startAmbientLight();
        void readGeolocation(); // opcional, silencioso
        void probeDepthSupport().then((d) => !cancelled && setDepth(d));
        const off = onOrientationChange(() => {
          const o = getOrientation();
          setTilt(o.tilt_deg);
          setPitch(o.pitch_deg ?? null);
          setRoll(o.roll_deg ?? null);
        });
        cleanupRef.current.push(off);
      }
      if (videoRef.current) {
        try {
          await startCamera(videoRef.current);
          streamCleanup = stopCamera;
          if (!cancelled) {
            setReady(true);
            setCameraInfo(getCamera());
          }
        } catch (err) {
          if (!cancelled) {
            const name = (err as DOMException)?.name ?? "";
            setError(
              name === "NotAllowedError"
                ? "Permissão da câmera negada. Habilite o acesso nas configurações do navegador."
                : name === "NotFoundError"
                  ? "Nenhuma câmera encontrada neste dispositivo."
                  : `Falha ao abrir a câmera: ${name || "erro desconhecido"}. Verifique se o site está em HTTPS (ou localhost).`
            );
          }
        }
      }
    })();

    return () => {
      cancelled = true;
      streamCleanup?.();
      stopOrientation();
      stopAmbientLight();
    };
  }, []);

  const cleanupRef = useRef<(() => void)[]>([]);

  // iPhone: a permissão de movimento só pode ser pedida num toque da pessoa.
  // Em vez de um botão a mais, pede no primeiro toque em qualquer lugar da
  // tela (por exemplo, ao tocar no campo do brinco). Depois de concedida, o
  // iPhone não pergunta de novo.
  useEffect(() => {
    const needsGesture =
      typeof (window as unknown as { DeviceOrientationEvent?: { requestPermission?: unknown } })
        .DeviceOrientationEvent?.requestPermission === "function";
    if (!needsGesture) return;
    const onFirstTouch = () => {
      document.removeEventListener("click", onFirstTouch, true);
      document.removeEventListener("touchend", onFirstTouch, true);
      if (getOrientation().available) return;
      void requestOrientationPermission().then((granted) => {
        if (!granted) return;
        startOrientation();
        setSensorsOn(true);
      });
    };
    document.addEventListener("click", onFirstTouch, true);
    document.addEventListener("touchend", onFirstTouch, true);
    return () => {
      document.removeEventListener("click", onFirstTouch, true);
      document.removeEventListener("touchend", onFirstTouch, true);
    };
  }, []);

  // Dois dedos em cima da câmera NÃO podem aumentar o app inteiro (a pessoa
  // perde a tela de vista). Aqui a foto precisa ser em 1×, porque o modelo
  // compara o tamanho do animal na imagem com a distância medida no ponto de
  // captura. Então a pinça só mostra um aviso.
  useEffect(() => {
    const el = viewRef.current;
    if (!el) return;
    let hideTimer: ReturnType<typeof setTimeout> | null = null;
    const block = (e: TouchEvent) => {
      if (e.touches.length < 2) return;
      e.preventDefault();
      setPinchHint(true);
      if (hideTimer) clearTimeout(hideTimer);
      hideTimer = setTimeout(() => setPinchHint(false), 3000);
    };
    const stopGesture = (e: Event) => e.preventDefault();
    el.addEventListener("touchstart", block, { passive: false });
    el.addEventListener("touchmove", block, { passive: false });
    el.addEventListener("gesturestart", stopGesture);
    el.addEventListener("gesturechange", stopGesture);
    el.addEventListener("gestureend", stopGesture);
    return () => {
      if (hideTimer) clearTimeout(hideTimer);
      el.removeEventListener("touchstart", block);
      el.removeEventListener("touchmove", block);
      el.removeEventListener("gesturestart", stopGesture);
      el.removeEventListener("gesturechange", stopGesture);
      el.removeEventListener("gestureend", stopGesture);
    };
  }, []);

  // foto capturada
  const tiltBlocked = tilt !== null && tilt > maxTilt;
  const pointPhotos = photos.filter((p) => !p.handheld);
  const pasturePhotos = photos.filter((p) => p.handheld);
  const canCapture = ready && (pointPhotos.length < maxPhotos) && (!tiltBlocked || override);
  const [pastureHint, setPastureHint] = useState<string | null>(null);

  const [burstHint, setBurstHint] = useState<string | null>(null);

  /** Tira uma foto e devolve pronta (sem entregar ainda). */
  const shoot = useCallback(async (handheld: boolean): Promise<CapturedShot | null> => {
    const video = videoRef.current;
    if (!video) return null;
    const frame: CapturedFrame = await captureFrame(video);
    const snapshot = await collectSensorSnapshot({ withGeolocation: false });
    if (handheld) {
      // Mesmos dados que a pesagem na mão usa para calcular a distância.
      const o = getOrientation();
      snapshot.capture_style = "handheld";
      snapshot.camera = {
        ...snapshot.camera,
        beta: o.beta,
        gamma: o.gamma,
        alpha: o.alpha,
        screen_angle: screenAngle(),
        zoom: 1,
        hardware_zoom: 1,
        crop_zoom: 1,
        focal_eq_mm: localSettings.focalEqMm,
        phone_height_cm: localSettings.phoneHeightCm,
      } as typeof snapshot.camera;
    }
    const quality = quickQuality(frame.canvas);
    if (snapshot.ambient_light.available === false) {
      snapshot.ambient_light = {
        available: false,
        lux: Math.round(quality.brightness * 4),
        source: "image_fallback",
      };
    }
    setLastSnapshot(snapshot);
    // Libera a imagem da memória já (celular simples).
    frame.canvas.width = 0;
    frame.canvas.height = 0;
    return {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      blob: frame.blob,
      width: frame.width,
      height: frame.height,
      sensors: snapshot,
      quality,
      previewUrl: URL.createObjectURL(frame.blob),
      handheld,
    };
  }, []);

  const handleCapture = useCallback(async (handheld = false) => {
    const shot = await shoot(handheld);
    if (!shot) return;
    setLastQuality(shot.quality);
    setOverride(false);
    onCapture(shot);
  }, [onCapture, shoot]);

  /** Botão principal: rajada de fotos do ponto; descarta as tremidas. */
  const [shooting, setShooting] = useState(false);
  async function handlePointCapture() {
    const n = Math.max(1, Math.min(burst, maxPhotos - pointPhotos.length));
    if (n === 1) {
      await handleCapture(false);
      return;
    }
    setShooting(true);
    setBurstHint(null);
    try {
      const shots: CapturedShot[] = [];
      for (let i = 0; i < n; i++) {
        if (i > 0) await new Promise((r) => setTimeout(r, BURST_INTERVAL_MS));
        const shot = await shoot(false);
        if (shot) shots.push(shot);
      }
      const sharp = shots.filter((s) => !s.quality.isBlurry);
      // Se todas saíram tremidas, guarda assim mesmo (o servidor também avisa)
      // para não travar a coleta; senão, só as nítidas.
      const keep = sharp.length > 0 ? sharp : shots;
      shots.filter((s) => !keep.includes(s)).forEach((s) => URL.revokeObjectURL(s.previewUrl));
      if (sharp.length === 0 && shots.length > 0) {
        setBurstHint("As fotos saíram tremidas. Se der, segure firme e toque de novo.");
      } else if (sharp.length < shots.length) {
        setBurstHint(`${shots.length - sharp.length} foto(s) tremida(s) descartada(s).`);
      }
      keep.forEach((s) => onCapture(s));
      if (keep.length) setLastQuality(keep[keep.length - 1].quality);
      setOverride(false);
    } finally {
      setShooting(false);
    }
  }

  async function handlePastureCapture() {
    setPastureHint(null);
    let o = getOrientation();
    if (o.beta === null || o.gamma === null) {
      await enableSensors();
      o = getOrientation();
    }
    if (o.beta === null || o.gamma === null) {
      setPastureHint("Sem o ângulo do celular não dá para conferir a distância. Toque em “Ativar o nível do celular”.");
      return;
    }
    if (Math.abs(cameraRollDeg(o.beta, o.gamma, screenAngle())) > MAX_ROLL_DEG) {
      setPastureHint("Celular torto: deixe o horizonte reto e toque de novo.");
      return;
    }
    await handleCapture(true);
  }

  const blockReason = !ready
    ? "Aguarde a câmera abrir."
    : pointPhotos.length >= maxPhotos
      ? `Limite de ${maxPhotos} fotos atingido. Remova uma para tirar outra.`
      : tiltBlocked && !override
        ? `Celular inclinado (${tilt?.toFixed(1)}°, limite ${maxTilt}°). Endireite o tripé.`
        : null;

  return (
    <div>
      {!ready && !error && (
        <p className="card" role="status">
          Abrindo câmera…
        </p>
      )}
      {error && (
        <div className="alert alert-error" role="alert">
          <strong>Não foi possível usar a câmera.</strong>
          {error}
          <div className="small" style={{ marginTop: 6 }}>
            O navegador só libera a câmera em sites seguros (endereço com https). Se o problema continuar,
            reabra o app pelo ícone da tela inicial.
          </div>
        </div>
      )}

      <div
        ref={viewRef}
        style={{
          position: "relative",
          borderRadius: 12,
          overflow: "hidden",
          background: "#000",
          // Um dedo ainda rola a página; dois dedos não dão zoom no app.
          touchAction: "pan-y",
          userSelect: "none",
          WebkitUserSelect: "none",
        }}
      >
        <video
          ref={videoRef}
          playsInline
          muted
          aria-label="Imagem ao vivo da câmera"
          style={{ width: "100%", display: "block", minHeight: 260 }}
        />
        {/* Guia de enquadramento: bordas, linhas centrais e silhueta do animal */}
        <svg
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          style={{ position: "absolute", inset: 0, width: "100%", height: "100%", pointerEvents: "none" }}
          aria-hidden="true"
        >
          <rect x="1" y="1" width="98" height="98" fill="none" stroke="rgba(255,255,255,0.6)" strokeWidth="0.5" strokeDasharray="4 3" />
          <line x1="50" y1="1" x2="50" y2="83" stroke="rgba(255,255,255,0.35)" strokeWidth="0.4" strokeDasharray="3 3" />
          <line x1="6" y1="43" x2="94" y2="43" stroke="rgba(255,255,255,0.35)" strokeWidth="0.4" strokeDasharray="3 3" />
          <ellipse cx="50" cy="55" rx="30" ry="13" fill="none" stroke="rgba(255,255,255,0.45)" strokeWidth="0.6" />
          <ellipse cx="18" cy="50" rx="5" ry="9" fill="none" stroke="rgba(255,255,255,0.45)" strokeWidth="0.6" />
          <line x1="34" y1="66" x2="36" y2="84" stroke="rgba(255,255,255,0.45)" strokeWidth="0.6" />
          <line x1="66" y1="66" x2="64" y2="84" stroke="rgba(255,255,255,0.45)" strokeWidth="0.6" />
        </svg>
        {pinchHint && (
          <div
            role="status"
            style={{
              position: "absolute",
              left: 8,
              right: 8,
              bottom: 8,
              padding: "8px 12px",
              borderRadius: 10,
              background: "rgba(0,0,0,0.75)",
              color: "#fff",
              fontSize: "0.9rem",
              fontWeight: 600,
              textAlign: "center",
            }}
          >
            Aqui a foto é sem zoom. Para enquadrar, chegue mais perto ou afaste-se.
          </div>
        )}
      </div>
      <p className="small muted" style={{ margin: "6px 0 8px" }}>
        Encaixe o animal inteiro de lado, dentro da silhueta. Nesta tela não tem zoom: se o animal não couber,
        afaste-se; se estiver pequeno, chegue mais perto.
      </p>

      <TiltIndicator tiltDeg={tilt} pitch={pitch} roll={roll} maxTilt={maxTilt} />
      {tilt === null && !sensorsOn && (
        <button type="button" className="btn btn-secondary btn-block" style={{ marginBottom: 8 }} onClick={enableSensors}>
          Ativar o nível do celular
        </button>
      )}

      {/* Lembrete sem caixinhas: o app confere sozinho tremido, animal cortado
          e animal não encontrado (avisos em "Últimas coletas"). */}
      <p className="small" style={{ margin: "0 0 8px" }}>
        <strong>Antes de fotografar:</strong> animal parado, de lado, inteiro, em terreno plano e sem ninguém na frente.
      </p>

      {lastQuality && (
        <div className={`alert ${lastQuality.warning ? "alert-warn" : ""}`} role="status">
          <strong>{lastQuality.warning ? "Confira a última foto" : "Última foto ok"}</strong>
          {lastQuality.warning ?? "Nitidez e iluminação parecem boas."}
        </div>
      )}

      <button
        type="button"
        className="btn btn-primary btn-block btn-lg"
        onClick={() => void handlePointCapture()}
        disabled={!canCapture || shooting}
        aria-describedby="captura-motivo"
      >
        {shooting
          ? "Fotografando… fique parado"
          : burst > 1 && maxPhotos - pointPhotos.length > 1
            ? `📷 Tirar ${Math.min(burst, maxPhotos - pointPhotos.length)} fotos (${pointPhotos.length} de ${maxPhotos})`
            : `📷 Tirar foto (${pointPhotos.length} de ${maxPhotos})`}
      </button>
      {burstHint && (
        <p className="small" role="status" style={{ margin: "6px 0 0", color: "var(--warning)" }}>
          {burstHint}
        </p>
      )}
      <p id="captura-motivo" className="small" style={{ margin: "6px 0 0", color: blockReason ? "var(--warning)" : "var(--text-muted)" }}>
        {blockReason ?? "Pronto para fotografar."}
      </p>
      {tiltBlocked && !override && (
        <button type="button" className="btn btn-warning btn-block" style={{ marginTop: 8 }} onClick={() => setOverride(true)}>
          Fotografar mesmo inclinado
        </button>
      )}

      {pastureShots && (
        <section className="card" style={{ marginTop: 12 }} aria-labelledby="foto-pasto">
          <h3 id="foto-pasto" className="card-title" style={{ marginTop: 0 }}>
            Do jeito do pasto (opcional)
          </h3>
          <p className="small" style={{ marginTop: 0 }}>
            Depois das fotos do ponto, tire {MAX_PASTURE_PHOTOS === 2 ? "1 ou 2 fotos" : "fotos"} como vai fazer no pasto:
            celular <strong>na mão</strong>, na altura de sempre (
            <a href="#/ajustes">{localSettings.phoneHeightCm} cm</a>), de onde você estiver, com o animal inteiro de lado e
            os cascos aparecendo. O app compara com as fotos do ponto para descobrir quanto a conta do pasto erra.
          </p>
          <button
            type="button"
            className="btn btn-secondary btn-block"
            disabled={!ready || pasturePhotos.length >= MAX_PASTURE_PHOTOS}
            onClick={() => void handlePastureCapture()}
          >
            📷 Foto do jeito do pasto ({pasturePhotos.length} de {MAX_PASTURE_PHOTOS})
          </button>
          {pastureHint && (
            <p className="small" role="status" style={{ color: "var(--warning)", margin: "6px 0 0" }}>
              {pastureHint}
            </p>
          )}
        </section>
      )}

      {photos.length > 0 && (
        <section className="card" style={{ marginTop: 12 }} aria-label="Fotos tiradas">
          <ul style={{ display: "flex", gap: 12, overflowX: "auto", padding: "8px 4px", margin: 0, listStyle: "none" }}>
            {photos.map((p, i) => (
              <li key={p.id} style={{ position: "relative", flexShrink: 0 }}>
                <img
                  src={p.previewUrl}
                  alt={`Foto ${i + 1}${p.handheld ? " (do jeito do pasto)" : ""}`}
                  style={{ width: 88, height: 88, objectFit: "cover", borderRadius: 8, display: "block" }}
                />
                {p.handheld && (
                  <span
                    aria-hidden="true"
                    style={{
                      position: "absolute",
                      left: 4,
                      bottom: 4,
                      padding: "1px 6px",
                      borderRadius: 6,
                      background: "rgba(0,0,0,0.7)",
                      color: "#fff",
                      fontSize: "0.75rem",
                      fontWeight: 700,
                    }}
                  >
                    pasto
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => {
                    onRemovePhoto(p.id);
                    URL.revokeObjectURL(p.previewUrl);
                  }}
                  style={{
                    position: "absolute",
                    top: -10,
                    right: -10,
                    borderRadius: "50%",
                    width: 44,
                    height: 44,
                    background: "var(--danger)",
                    color: "#fff",
                    border: "3px solid #fff",
                    fontSize: "1rem",
                    cursor: "pointer",
                  }}
                  aria-label={`Remover foto ${i + 1}`}
                >
                  ✕
                </button>
              </li>
            ))}
          </ul>
          {pointPhotos.length < minPhotos && (
            <p className="small" style={{ color: "var(--warning)", margin: "4px 0 0" }}>
              Tire de {minPhotos} a {maxPhotos} fotos do ponto. Faltam {minPhotos - pointPhotos.length}.
            </p>
          )}
        </section>
      )}

      <details className="card" style={{ padding: "4px 12px", marginTop: 12 }}>
        <summary className="small">Informações técnicas dos sensores</summary>
        <SensorChips snapshot={lastSnapshot} />
        <p className="small muted">
          Profundidade (WebXR): {depth.supported ? "suportada neste aparelho" : depth.reason || "indisponível"}
        </p>
        {sensorsOn && (
          <button type="button" className="btn btn-secondary btn-sm" onClick={enableSensors}>
            Reativar sensores
          </button>
        )}
        {cameraInfo && (
          <pre style={{ fontSize: "0.75rem", whiteSpace: "pre-wrap", margin: "8px 0" }}>
            {JSON.stringify(cameraInfo, null, 2)}
          </pre>
        )}
      </details>
    </div>
  );
}
