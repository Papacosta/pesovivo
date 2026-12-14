"""Fotos "do jeito do pasto" tiradas na coleta com balança.

Na coleta com balança a pessoa tira as fotos de sempre (ponto de captura com
distância medida) e, além delas, 1 ou 2 fotos na mão, de onde estiver, como
fará no pasto. O comprimento do animal medido nas duas é comparado:

- fotos do ponto de captura: escala exata (distância medida com trena);
- fotos do jeito do pasto: escala calculada pelo ângulo do celular, pela
  altura em que a pessoa o segura e pela linha dos cascos.

A razão entre as duas mostra quanto a conta do pasto erra. Com animais
suficientes ela vira um fator de correção, aplicado no treino do modelo
portátil e na pesagem na mão.
"""
from __future__ import annotations

from statistics import median
from typing import Any, Dict, Iterable, Optional, Tuple

import numpy as np

from .features import extract_mask_features
from .geometry import GroundGeometry, fixed_point_cm_per_px, geometry_from_mask

HANDHELD_STYLE = "handheld"
# Animais com os dois tipos de foto necessários para corrigir a escala.
MIN_ANIMALS_FOR_CORRECTION = 5
# Correção fora desta faixa indica erro grosseiro (altura do celular errada,
# por exemplo): não aplica, só mostra.
MAX_CORRECTION_DEVIATION = 0.35


def is_handheld(sensors: Optional[Dict[str, Any]]) -> bool:
    return bool(sensors) and sensors.get("capture_style") == HANDHELD_STYLE


def handheld_camera(sensors: Dict[str, Any]) -> Dict[str, Any]:
    """Dados do celular que a geometria do chão precisa."""
    camera = dict(sensors.get("camera") or {})
    orientation = sensors.get("orientation") or {}
    for key in ("beta", "gamma"):
        if camera.get(key) is None:
            camera[key] = orientation.get(key)
    return camera


def photo_scale(
    mask: np.ndarray,
    *,
    sensors: Optional[Dict[str, Any]],
    capture_point_distance_cm: Optional[float],
) -> Tuple[Optional[float], Optional[GroundGeometry]]:
    """Escala cm/pixel da foto: geometria do chão (na mão) ou ponto de captura.

    Levanta GeometryError quando a foto na mão não permite calcular a distância.
    """
    h, w = mask.shape[:2]
    if is_handheld(sensors):
        geo = geometry_from_mask(mask, handheld_camera(sensors or {}))
        return geo.cm_per_px, geo
    return fixed_point_cm_per_px(capture_point_distance_cm, w, h), None


def length_cm(mask: np.ndarray, cm_per_px: Optional[float]) -> Optional[float]:
    if not cm_per_px:
        return None
    h, w = mask.shape[:2]
    return extract_mask_features(mask, w, h)["length_px"] * cm_per_px


def scale_check(items: Iterable[Tuple[str, bool, Optional[float]]]) -> Dict[str, Any]:
    """Compara o comprimento medido no pasto com o do ponto de captura.

    `items`: (id da coleta, é foto na mão?, comprimento em cm). Devolve o
    resumo; `correction` só vem preenchido com animais suficientes e erro
    plausível. Multiplicar a escala das fotos na mão por 1/correction corrige.
    """
    fixed: Dict[str, list] = {}
    hand: Dict[str, list] = {}
    for group, handheld, value in items:
        if value is None or value <= 0:
            continue
        (hand if handheld else fixed).setdefault(group, []).append(float(value))
    ratios = [median(hand[g]) / median(fixed[g]) for g in hand if g in fixed]
    if not ratios:
        return {"n_animals": 0, "ratio_median": None, "error_pct_median": None, "correction": None}
    ratio = median(ratios)
    correction = None
    if len(ratios) >= MIN_ANIMALS_FOR_CORRECTION and abs(ratio - 1.0) <= MAX_CORRECTION_DEVIATION:
        correction = round(ratio, 4)
    return {
        "n_animals": len(ratios),
        "ratio_median": round(ratio, 4),
        "error_pct_median": round(median(abs(r - 1.0) for r in ratios) * 100.0, 1),
        "correction": correction,
        "min_animals_for_correction": MIN_ANIMALS_FOR_CORRECTION,
    }
