"""Conferência das fotos "do jeito do pasto" contra o ponto de captura."""
import pytest

from app.services.pasture_check import MIN_ANIMALS_FOR_CORRECTION, is_handheld, scale_check
from app.services.training import correct_handheld_row


def test_sem_foto_do_pasto():
    r = scale_check([("c1", False, 180.0), ("c1", False, 182.0)])
    assert r["n_animals"] == 0
    assert r["correction"] is None


def test_razao_por_animal_e_correcao_com_animais_suficientes():
    items = []
    for i in range(MIN_ANIMALS_FOR_CORRECTION):
        items += [(f"c{i}", False, 200.0), (f"c{i}", False, 200.0), (f"c{i}", True, 220.0)]
    r = scale_check(items)
    assert r["n_animals"] == MIN_ANIMALS_FOR_CORRECTION
    assert r["ratio_median"] == pytest.approx(1.10)
    assert r["error_pct_median"] == pytest.approx(10.0)
    assert r["correction"] == pytest.approx(1.10)


def test_poucos_animais_mostra_mas_nao_corrige():
    r = scale_check([("c1", False, 200.0), ("c1", True, 190.0)])
    assert r["n_animals"] == 1
    assert r["ratio_median"] == pytest.approx(0.95)
    assert r["correction"] is None


def test_erro_grosseiro_nao_vira_correcao():
    items = []
    for i in range(MIN_ANIMALS_FOR_CORRECTION):
        items += [(f"c{i}", False, 100.0), (f"c{i}", True, 200.0)]
    r = scale_check(items)
    assert r["ratio_median"] == pytest.approx(2.0)
    assert r["correction"] is None


def test_ignora_medida_ausente():
    r = scale_check([("c1", False, None), ("c1", True, 200.0)])
    assert r["n_animals"] == 0


def test_correcao_da_linha_da_foto_na_mao():
    row = {"length_cm": 220.0, "body_height_cm": 110.0, "thorax_height_cm": 66.0, "area_m2": 1.21, "bcs": 5}
    out = correct_handheld_row(row, 1.1)
    assert out["length_cm"] == pytest.approx(200.0)
    assert out["body_height_cm"] == pytest.approx(100.0)
    assert out["area_m2"] == pytest.approx(1.0)
    assert out["bcs"] == 5
    assert correct_handheld_row(row, None) is row


def test_reconhece_foto_do_pasto():
    assert is_handheld({"capture_style": "handheld"})
    assert not is_handheld({})
    assert not is_handheld(None)


def test_escala_da_foto_do_pasto_e_do_ponto():
    import numpy as np

    from app.services.pasture_check import length_cm, photo_scale

    mask = np.zeros((1080, 1920), dtype=bool)
    mask[500:800, 700:1300] = True  # "animal" de 600 px de comprimento
    sensors = {
        "capture_style": "handheld",
        "orientation": {"beta": 80.0, "gamma": 0.0},
        "camera": {"screen_angle": 0, "zoom": 1, "phone_height_cm": 140.0},
    }
    scale, geo = photo_scale(mask, sensors=sensors, capture_point_distance_cm=None)
    assert geo is not None and geo.ground_distance_cm > 0
    assert scale == pytest.approx(geo.cm_per_px)
    assert length_cm(mask, scale) > 0

    fixed, geo2 = photo_scale(mask, sensors={}, capture_point_distance_cm=300.0)
    assert geo2 is None and fixed > 0
    assert length_cm(mask, None) is None
