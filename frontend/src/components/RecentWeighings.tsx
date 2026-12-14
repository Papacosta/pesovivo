/**
 * Últimas coletas com balança, com botão para apagar a que foi feita por
 * engano ou só para teste (apaga a pesagem e as fotos dela).
 */
import { useEffect, useState } from "react";
import { api, apiError } from "../api";
import { formatDateTime } from "../lib/format";
import { showToast } from "../lib/toast";
import type { Animal, Weighing } from "../types";

const LIMIT = 10;

export default function RecentWeighings({ animals }: { animals: Animal[] }) {
  const [items, setItems] = useState<Weighing[] | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);

  useEffect(() => {
    api.listWeighings(LIMIT).then(setItems).catch(() => setItems(null));
  }, []);

  if (!items || items.length === 0) return null;

  const tagOf = (w: Weighing) => w.ear_tag ?? animals.find((a) => a.id === w.animal_id)?.ear_tag;

  async function remove(w: Weighing) {
    const tag = tagOf(w);
    const what = [tag ? `brinco ${tag}` : null, `${w.weight_kg} kg`, formatDateTime(w.weighed_at), `${w.photos.length} foto(s)`]
      .filter(Boolean)
      .join(", ");
    if (!window.confirm(`Apagar esta coleta (${what})?\n\nAs fotos também serão apagadas. Não dá para desfazer.`)) return;
    setDeleting(w.id);
    try {
      await api.deleteWeighing(w.id);
      setItems((list) => (list ?? []).filter((x) => x.id !== w.id));
      showToast("Coleta apagada.", "success");
    } catch (e) {
      showToast(`Não foi possível apagar: ${apiError(e)}`, "error");
    } finally {
      setDeleting(null);
    }
  }

  return (
    <section className="card" style={{ marginTop: 16 }} aria-labelledby="ultimas-coletas">
      <h2 id="ultimas-coletas" className="card-title" style={{ marginTop: 0 }}>
        Últimas coletas
      </h2>
      <p className="small muted" style={{ marginTop: 0 }}>
        Fez uma coleta por engano ou só para testar? Apague aqui para ela não entrar no aprendizado.
      </p>
      <ul className="list">
        {items.map((w) => {
          const tag = tagOf(w);
          const first = w.photos[0];
          return (
            <li key={w.id} style={{ alignItems: "center", gap: 10 }}>
              {first ? (
                <img
                  src={api.photoUrl(first.id)}
                  alt=""
                  loading="lazy"
                  style={{ width: 56, height: 56, objectFit: "cover", borderRadius: 8, flexShrink: 0 }}
                />
              ) : null}
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 700 }}>
                  {tag ? `Brinco ${tag}` : "Animal"} · {w.weight_kg} kg
                </div>
                <div className="small muted">
                  {formatDateTime(w.weighed_at)} · {summary(w)}
                </div>
                {warningsOf(w).map((msg) => (
                  <div key={msg} className="small" style={{ color: "var(--warning)" }}>
                    {msg}
                  </div>
                ))}
              </div>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                style={{ color: "var(--danger)", flexShrink: 0 }}
                disabled={deleting === w.id}
                onClick={() => void remove(w)}
              >
                {deleting === w.id ? "Apagando…" : "Apagar"}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

const isPasture = (p: Weighing["photos"][number]) => p.sensors?.capture_style === "handheld";

function summary(w: Weighing): string {
  const pasture = w.photos.filter(isPasture).length;
  const point = w.photos.length - pasture;
  return `${point} foto(s)${pasture ? ` + ${pasture} do pasto` : ""}`;
}

/** Avisos de enquadramento que o servidor achou (só com a segmentação ligada). */
function warningsOf(w: Weighing): string[] {
  const cut = w.photos.filter((p) => p.quality?.mask_touches_border).length;
  const none = w.photos.filter((p) => p.quality?.warnings?.some((m) => m.startsWith("Nenhum animal"))).length;
  const pastureFail = w.photos.filter((p) => p.quality?.warnings?.some((m) => m.startsWith("Foto do jeito do pasto"))).length;
  const out: string[] = [];
  if (cut) out.push(`⚠ ${cut} foto(s) com o animal cortado na borda`);
  if (none) out.push(`⚠ ${none} foto(s) sem animal encontrado`);
  if (pastureFail) out.push(`⚠ ${pastureFail} foto(s) do pasto sem distância calculada`);
  return out;
}
