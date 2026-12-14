"""Pesagem nova pelo brinco (sem cadastrar o animal antes)."""
import pytest
from pydantic import ValidationError

from app.schemas import WeighingIn


def test_aceita_so_o_brinco():
    w = WeighingIn(ear_tag=" 1042 ", weight_kg=412)
    assert w.animal_id is None
    assert w.ear_tag.strip() == "1042"


def test_aceita_o_id_do_animal():
    assert WeighingIn(animal_id="abc", weight_kg=412).animal_id == "abc"


def test_exige_brinco_ou_animal():
    with pytest.raises(ValidationError):
        WeighingIn(weight_kg=412)
    with pytest.raises(ValidationError):
        WeighingIn(ear_tag="   ", weight_kg=412)
