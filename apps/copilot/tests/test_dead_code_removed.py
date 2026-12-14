from pathlib import Path

ROOT = Path(__file__).resolve().parents[1] / "src" / "cryptosignal_copilot"
NAMES = (
    "def coerce_structured_output_mode",
    "def history_token_estimate",
    "def build_rules_only_result",
    "def compact_candle_rows",
    "def gemini_supports_reasoning",
    "def imperative_patterns",
    "def coerce_agent_marker",
    "def get_chart_state_store",
    "def load_sessions_db_path",
    "def _noop_tick",
)


def test_dead_helpers_are_gone():
    blob = "\n".join(p.read_text() for p in ROOT.rglob("*.py"))
    for name in NAMES:
        assert name not in blob, name
    assert not (ROOT / "output_language_validate.py").exists()
    assert not (ROOT / "autoscan").exists()