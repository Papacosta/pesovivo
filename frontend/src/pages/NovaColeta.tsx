/**
 * Coletar com balança, numa tela só e pensada para muitos animais seguidos:
 * brinco → peso → um toque (3 fotos) → Salvar. Depois de salvar a tela já
 * fica pronta para o próximo animal (ponto lembrado, câmera aberta).
 *
 * - O brinco é digitado; se for novo, o servidor cadastra o animal sozinho.
 * - Horário e luz são preenchidos sozinhos (relógio e brilho das fotos).
 * - Jejum e observações ficam em "Mais detalhes", fechado.
 */
import { useEffect, useRef, useState } from "react";
import CameraView, { type CapturedShot } from "../components/CameraView";
import { api } from "../api";
import { cacheGet, cacheSet, enqueue, localSettings, syncQueue } from "../lib/queue";
import { CATEGORY_LABELS, nowIso, uuid } from "../lib/format";
import { showToast } from "../lib/toast";
import { setUnsavedWork } from "../lib/navGuard";
import { lightFromBrightness, timeOfDayNow } from "../lib/conditions";
import PageHeader from "../components/PageHeader";
import CategoryPicker from "../components/CategoryPicker";
import RecentWeighings from "../components/RecentWeighings";
import type { Animal, CapturePoint } from "../types";

const MIN_PHOTOS = 3;
const MAX_PHOTOS = 5;
const BURST = 3;
/** Faixa plausível de peso vivo de bovinos (evita erro de digitação, ex.: 4120). */
const MIN_WEIGHT = 20;
const MAX_WEIGHT = 1500;

export default function NovaColeta() {
  const [points, setPoints] = useState<CapturePoint[]>(() => cacheGet<CapturePoint[]>("capturePoints", []));
  const [animals, setAnimals] = useState<Animal[]>(() => cacheGet<Animal[]>("animals", []));
  const [capturePointId, setCapturePointId] = useState<string>(localSettings.capturePointId ?? "");
  const [changingPoint, setChangingPoint] = useState(false);
  const [earTag, setEarTag] = useState("");
  const [category, setCategory] = useState("");
  const [weight, setWeight] = useState("");
  const [fasting, setFasting] = useState<boolean | null>(null);
  const [notes, setNotes] = useState("");
  const [photos, setPhotos] = useState<CapturedShot[]>([]);
  const [saving, setSaving] = useState(false);
  const [tried, setTried] = useState(false);
  const [recentKey, setRecentKey] = useState(0);
  const tagRef = useRef<HTMLInputElement | null>(null);

  function refreshAnimals() {
    api
      .listAnimals()
      .then((list) => {
        setAnimals(list);
        cacheSet("animals", list);
      })
      .catch(() => undefined);
  }

  useEffect(() => {
    api
      .listCapturePoints()
      .then((list) => {
        setPoints(list);
        cacheSet("capturePoints", list);
      })
      .catch(() => undefined);
    refreshAnimals();
  }, []);

  // Ponto de captura: o último usado, ou o único cadastrado. Fica lembrado.
  const selectedPoint =
    points.find((p) => p.id === capturePointId) ?? (points.length === 1 ? points[0] : null);
  useEffect(() => {
    if (selectedPoint) localSettings.capturePointId = selectedPoint.id;
  }, [selectedPoint]);

  const tag = earTag.trim();
  const known = tag ? animals.find((a) => a.ear_tag.toLowerCase() === tag.toLowerCase()) ?? null : null;
  const weightNum = Number(weight.replace(",", "."));
  const weightError = !weight
    ? "Informe o peso da balança."
    : !Number.isFinite(weightNum) || weightNum < MIN_WEIGHT || weightNum > MAX_WEIGHT
      ? `O peso deve ficar entre ${MIN_WEIGHT} e ${MAX_WEIGHT} kg. Confira se não sobrou ou faltou um dígito.`
      : null;
  const pointCount = photos.filter((p) => !p.handheld).length;
  const pastureCount = photos.length - pointCount;
  const missing = [
    !selectedPoint && "ponto de captura",
    !tag && "brinco",
    weightError && "peso",
    pointCount < MIN_PHOTOS && `${MIN_PHOTOS - pointCount} foto(s)`,
  ].filter(Boolean) as string[];

  // Fotos tiradas e ainda não salvas: avisa antes de sair da tela.
  useEffect(() => {
    setUnsavedWork(photos.length > 0 ? `Há ${photos.length} foto(s) desta coleta que ainda não foram salvas.` : null);
    return () => setUnsavedWork(null);
  }, [photos.length]);

  async function handleSave() {
    setTried(true);
    if (missing.length > 0 || !selectedPoint) {
      if (!tag) tagRef.current?.focus();
      else if (weightError) document.getElementById("peso")?.focus();
      return;
    }
    setSaving(true);
    try {
      const weighingId = uuid();
      const createdAt = Date.now();
      const capturedAt = nowIso();
      const period = timeOfDayNow();
      const pointShots = photos.filter((p) => !p.handheld);
      const avgBrightness = pointShots.length
        ? pointShots.reduce((sum, p) => sum + p.quality.brightness, 0) / pointShots.length
        : null;

      await enqueue({
        kind: "weighing",
        id: weighingId,
        createdAt,
        payload: {
          id: weighingId,
          // Animal conhecido vai pelo id; brinco novo é cadastrado pelo servidor.
          ...(known ? { animal_id: known.id } : { ear_tag: tag, category: category || null }),
          capture_point_id: selectedPoint.id,
          weight_kg: weightNum,
          weighed_at: capturedAt,
          light_condition: lightFromBrightness(avgBrightness, period),
          time_of_day: period,
          fasting,
          notes: notes || null,
        },
      });

      for (let i = 0; i < photos.length; i++) {
        const shot = photos[i];
        await enqueue({
          kind: "photo",
          id: shot.id,
          createdAt: createdAt + i + 1,
          weighingId,
          blob: shot.blob,
          capturedAt,
          sensors: shot.sensors,
          width: shot.width,
          height: shot.height,
        });
      }

      // Pronto para o próximo animal: limpa só o que é deste animal.
      photos.forEach((p) => URL.revokeObjectURL(p.previewUrl));
      setPhotos([]);
      setUnsavedWork(null);
      setEarTag("");
      setCategory("");
      setWeight("");
      setFasting(null);
      setNotes("");
      setTried(false);
      window.scrollTo({ top: 0, behavior: "smooth" });
      tagRef.current?.focus();

      showToast(`Brinco ${tag} salvo. Pode pesar o próximo.`, "success");
      const result = await syncQueue();
      if (result.pending > 0 && result.errors.length) {
        showToast("Sem conexão: a coleta fica no celular e é enviada quando a internet voltar.", "info");
      }
      refreshAnimals();
      setRecentKey((k) => k + 1);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      <PageHeader
        title="Coletar com balança"
        description="Brinco, peso e um toque na foto. É com essas coletas que o app aprende a estimar o peso."
      />

      {/* Ponto de captura: lembrado; a escolha só aparece quando precisa. */}
      {points.length === 0 ? (
        <div className="alert alert-warn" role="status">
          <strong>Falta o ponto de captura</strong>
          <a href="#/pontos">Cadastre onde o celular fica fixo</a> (distância e altura) antes de coletar.
        </div>
      ) : selectedPoint && !changingPoint ? (
        <p className="small muted" style={{ margin: "0 0 8px" }}>
          Ponto: <strong>{selectedPoint.name}</strong> · {selectedPoint.distance_cm} cm de distância,{" "}
          {selectedPoint.camera_height_cm} cm de altura
          {points.length > 1 && (
            <>
              {" · "}
              <a
                href="#/coletar"
                onClick={(e) => {
                  e.preventDefault();
                  setChangingPoint(true);
                }}
              >
                trocar
              </a>
            </>
          )}
        </p>
      ) : (
        <div className="card">
          <div className="field">
            <label htmlFor="ponto" className="field-label">
              Ponto de captura
            </label>
            <select
              id="ponto"
              value={selectedPoint?.id ?? ""}
              onChange={(e) => {
                setCapturePointId(e.target.value);
                setChangingPoint(false);
              }}
              aria-invalid={tried && !selectedPoint}
            >
              <option value="">Selecione o ponto…</option>
              {points.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} — {p.distance_cm} cm de distância, {p.camera_height_cm} cm de altura
                </option>
              ))}
            </select>
          </div>
        </div>
      )}

      <div className="card">
        <div className="form-row two">
          <div className="field">
            <label htmlFor="brinco" className="field-label">
              Brinco
            </label>
            <input
              id="brinco"
              ref={tagRef}
              type="text"
              autoComplete="off"
              list="brincos-conhecidos"
              value={earTag}
              onChange={(e) => setEarTag(e.target.value)}
              placeholder="Ex.: 1042"
              aria-invalid={tried && !tag}
              aria-describedby="brinco-info"
            />
            <datalist id="brincos-conhecidos">
              {animals.map((a) => (
                <option key={a.id} value={a.ear_tag} />
              ))}
            </datalist>
            <span id="brinco-info" className="field-hint">
              {!tag
                ? "Número do brinco."
                : known
                  ? `Já cadastrado${known.category ? ` · ${CATEGORY_LABELS[known.category] ?? known.category}` : ""}.`
                  : "Animal novo: é cadastrado ao salvar."}
            </span>
          </div>
          <div className="field">
            <label htmlFor="peso" className="field-label">
              Peso (kg)
            </label>
            <input
              id="peso"
              type="text"
              inputMode="decimal"
              autoComplete="off"
              value={weight}
              onChange={(e) => setWeight(e.target.value)}
              placeholder="Ex.: 412"
              aria-invalid={tried && Boolean(weightError)}
              aria-describedby="peso-info"
            />
            <span id="peso-info" className={tried && weightError ? "field-error" : "field-hint"}>
              {tried && weightError ? weightError : "Peso da balança."}
            </span>
          </div>
        </div>
        {tag && !known && (
          <CategoryPicker id="nc-cat" label="Categoria (opcional)" value={category} onChange={setCategory} />
        )}
      </div>

      <CameraView
        minPhotos={MIN_PHOTOS}
        maxPhotos={MAX_PHOTOS}
        photos={photos}
        onCapture={(shot) => setPhotos((prev) => [...prev, shot])}
        onRemovePhoto={(id) => setPhotos((prev) => prev.filter((p) => p.id !== id))}
        pastureShots
        burst={BURST}
      />

      <details className="card" style={{ padding: "4px 12px", marginTop: 12 }}>
        <summary className="small">Mais detalhes (opcional): jejum e observações</summary>
        <div className="field" style={{ marginTop: 8 }}>
          <label htmlFor="jejum" className="field-label">
            O animal estava em jejum?
          </label>
          <select
            id="jejum"
            value={fasting === null ? "" : String(fasting)}
            onChange={(e) => setFasting(e.target.value === "" ? null : e.target.value === "true")}
          >
            <option value="">Não sei / não informado</option>
            <option value="true">Sim</option>
            <option value="false">Não</option>
          </select>
        </div>
        <div className="field">
          <label htmlFor="obs" className="field-label">
            Observações
          </label>
          <textarea
            id="obs"
            rows={2}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Ex.: animal agitado, sombra parcial…"
          />
        </div>
      </details>

      <button
        type="button"
        className="btn btn-primary btn-block btn-lg"
        style={{ marginTop: 12 }}
        disabled={saving}
        onClick={() => void handleSave()}
        aria-describedby="salvar-ajuda"
      >
        {saving
          ? "Salvando…"
          : `Salvar coleta (${pointCount} de ${MIN_PHOTOS}–${MAX_PHOTOS} fotos${pastureCount ? ` + ${pastureCount} do pasto` : ""})`}
      </button>
      <p
        id="salvar-ajuda"
        className="small"
        role={tried && missing.length ? "alert" : undefined}
        style={{ textAlign: "center", color: tried && missing.length ? "var(--danger)" : "var(--text-muted)" }}
      >
        {missing.length
          ? `Falta: ${missing.join(", ")}.`
          : "Pronto para salvar. Sem internet, a coleta fica no celular e é enviada depois."}
      </p>

      <RecentWeighings key={recentKey} animals={animals} />
    </div>
  );
}
