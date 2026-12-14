/**
 * Condições da coleta preenchidas sozinhas (antes eram perguntadas a cada
 * animal): período do dia pelo relógio e luz pelo brilho das fotos.
 */

/** Período do dia pelo relógio do celular. */
export function timeOfDayNow(date = new Date()): "manha" | "tarde" | "noite" {
  const h = date.getHours();
  if (h >= 5 && h < 12) return "manha";
  if (h >= 12 && h < 18) return "tarde";
  return "noite";
}

/**
 * Luz estimada pelo brilho médio das fotos (0 a 255). É uma estimativa
 * grosseira: separa sol forte, céu nublado/sombra e pouca luz.
 */
export function lightFromBrightness(avg: number | null, period: string): string | null {
  if (avg === null) return null;
  if (period === "noite") return "artificial";
  if (avg >= 150) return "sol";
  if (avg >= 80) return "nebuloso";
  return "pouca_luz";
}
