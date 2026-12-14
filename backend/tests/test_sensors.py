"""Testes de normalização e validação dos sensores."""
import pytest

from app.config import settings
from app.services.sensors import DEFAULT_SENSOR_PAYLOAD, normalize_sensor_payload


def test_payload_vazio_retorna_default():
    payload, warnings = normalize_sensor_payload(None)
    assert payload["orientation"]["available"] is False
    assert payload["camera"]["available"] is False
    assert payload["depth"]["available"] is False
    # Deve avisar sobre profundidade indisponível.
    assert any("profundidade" in w.lower() for w in warnings)


def test_celular_em_pe_e_nivelado_nao_e_torto():
    # Em pé no tripé (beta=90), lente reta: era ~90° na conta antiga.
    raw = {"orientation": {"available": True, "alpha": 0, "beta": 90, "gamma": 0, "absolute": True}}
    payload, warnings = normalize_sensor_payload(raw)
    assert payload["orientation"]["tilt_deg"] == pytest.approx(0.0, abs=0.01)
    assert payload["orientation"]["pitch_deg"] == pytest.approx(0.0, abs=0.01)
    assert not any("inclinado" in w.lower() for w in warnings)


def test_lente_para_baixo_conta_como_desnivel():
    # beta=80: lente 10° abaixo do horizonte.
    raw = {"orientation": {"available": True, "beta": 80, "gamma": 0}}
    payload, warnings = normalize_sensor_payload(raw)
    assert payload["orientation"]["pitch_deg"] == pytest.approx(10.0, abs=0.01)
    assert payload["orientation"]["tilt_deg"] == pytest.approx(10.0, abs=0.01)
    assert any("inclinado" in w.lower() for w in warnings)


def test_imagem_torta_conta_como_desnivel():
    # Em pé, girado 8° em volta da lente (horizonte torto). Pela convenção
    # W3C esse giro aparece como beta = 90 - 8 e gamma = -90.
    raw = {"orientation": {"available": True, "beta": 82, "gamma": -90}}
    payload, warnings = normalize_sensor_payload(raw)
    assert payload["orientation"]["tilt_deg"] == pytest.approx(8.0, abs=0.5)
    assert any("inclinado" in w.lower() for w in warnings)


def test_celular_deitado_de_lado_usa_angulo_da_tela():
    # Paisagem (tela girada 90°): beta=0, gamma=-90 é o celular em pé de lado.
    raw = {"orientation": {"available": True, "beta": 0, "gamma": -90, "screen_angle": 90}}
    payload, _ = normalize_sensor_payload(raw)
    assert payload["orientation"]["tilt_deg"] == pytest.approx(0.0, abs=0.5)


def test_fallback_luz_por_imagem():
    # Sensor de luz indisponível; brilho da imagem = 80 (escuro ~320 lux)
    raw = {"ambient_light": {"available": False}}
    payload, warnings = normalize_sensor_payload(raw, image_brightness=60.0)
    assert payload["ambient_light"]["available"] is False
    assert payload["ambient_light"]["source"] == "image_fallback"
    assert payload["ambient_light"]["lux"] == 240
    assert any("luz" in w.lower() for w in warnings)


def test_zoom_diferente_de_1x():
    raw = {
        "camera": {
            "available": True,
            "zoom": 1.5,
            "settings": {},
            "capabilities": {},
            "image_capture_supported": True,
        }
    }
    _, warnings = normalize_sensor_payload(raw)
    assert any("zoom" in w.lower() for w in warnings)


def test_sensor_score():
    # Sem nenhum sensor: score 0.
    payload, _ = normalize_sensor_payload({})
    assert payload["quality"]["sensor_score"] == 0

    # Com orientação e câmera disponíveis: 20 + 20 = 40
    raw = {
        "orientation": {"available": True},
        "camera": {"available": True},
    }
    payload, _ = normalize_sensor_payload(raw)
    assert payload["quality"]["sensor_score"] == 40

    # Todos disponíveis -> 100 (cap)
    full = {k: {"available": True} for k in DEFAULT_SENSOR_PAYLOAD if isinstance(DEFAULT_SENSOR_PAYLOAD[k], dict)}
    full["quality"] = DEFAULT_SENSOR_PAYLOAD["quality"]
    payload, _ = normalize_sensor_payload(full)
    assert payload["quality"]["sensor_score"] == 100


def test_geoloc_e_depth_preservados():
    raw = {
        "geolocation": {"available": True, "latitude": -23.5, "longitude": -46.6, "accuracy_m": 10, "timestamp": 123},
        "depth": {"available": True, "distance_m": 3.2, "method": "webxr-depth"},
    }
    payload, _ = normalize_sensor_payload(raw)
    assert payload["geolocation"]["latitude"] == -23.5
    assert payload["depth"]["distance_m"] == 3.2
    assert payload["depth"]["method"] == "webxr-depth"