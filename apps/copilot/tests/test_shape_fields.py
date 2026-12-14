"""Optional PatternShape fields (extend, locked, hidden)."""

from cryptosignal_copilot.schema import PatternShape


def _minimal_trendline(**extra: object) -> dict:
    return {
        "id": "t1",
        "symbol": "BTCUSDT",
        "interval": "1h",
        "kind": "trendline",
        "name": "test",
        "status": "committed",
        "source": "human",
        "confidence": 1.0,
        "points": [
            {"time": 1, "price": 10.0},
            {"time": 2, "price": 11.0},
        ],
        "priceLow": None,
        "priceHigh": None,
        **extra,
    }


def test_shape_with_extend_locked_hidden_validates() -> None:
    shape = PatternShape.model_validate(
        _minimal_trendline(extend="both", locked=True, hidden=True)
    )
    assert shape.extend == "both"
    assert shape.locked is True
    assert shape.hidden is True


def test_shape_without_optional_fields_validates() -> None:
    shape = PatternShape.model_validate(_minimal_trendline())
    assert shape.extend is None
    assert shape.locked is False
    assert shape.hidden is False


def test_text_shape_validates() -> None:
    shape = PatternShape.model_validate(
        {
            **_minimal_trendline(),
            "kind": "text",
            "label": "Hỗ trợ",
            "points": [{"time": 1, "price": 10.0}],
        }
    )
    assert shape.kind == "text"
    assert shape.label == "Hỗ trợ"


def test_text_with_two_points_raises() -> None:
    import pytest
    from pydantic import ValidationError

    with pytest.raises(ValidationError):
        PatternShape.model_validate(
            {
                **_minimal_trendline(),
                "kind": "text",
                "label": "x",
                "points": [
                    {"time": 1, "price": 10.0},
                    {"time": 2, "price": 11.0},
                ],
            }
        )