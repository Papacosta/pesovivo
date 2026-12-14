"""Apagar arquivos de foto: só dentro da pasta de fotos."""
from types import SimpleNamespace

from app.services import storage
from app.services.storage import remove_photo_files


def test_apaga_fotos_e_ignora_caminho_fora_da_pasta(tmp_path, monkeypatch):
    photos = tmp_path / "photos"
    (photos / "2026/12").mkdir(parents=True)
    a = photos / "2026/12/a.jpg"
    a.write_bytes(b"x")
    fora = tmp_path / "segredo.txt"
    fora.write_text("nao apagar")
    monkeypatch.setattr(storage, "settings", SimpleNamespace(photos_dir=photos))

    n = remove_photo_files(["2026/12/a.jpg", "2026/12/nao-existe.jpg", "../segredo.txt"])

    assert n == 1
    assert not a.exists()
    assert fora.exists()
