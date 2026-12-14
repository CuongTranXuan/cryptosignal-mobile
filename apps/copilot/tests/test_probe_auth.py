"""Auth for forced model probe (POST probe, GET models with refresh=1)."""

from __future__ import annotations

from httpx import ASGITransport, AsyncClient

from tests.test_model_probe import ROWS, make_app, make_service, mixed_chat, probe_env  # noqa: F401
from tests.probe_fixtures import stub_transport


async def test_post_probe_requires_verified_device(probe_env, tmp_path, monkeypatch):
    service = make_service(stub_transport(models=ROWS, chat=mixed_chat))
    app = make_app(service, tmp_path, monkeypatch)
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        denied = await client.post("/v1/copilot/models/probe")
        assert denied.status_code == 401
        assert denied.json()["code"] == "device_required"
        assert service.probe_runs == 0
        await client.get("/v1/copilot/health")
        allowed = await client.post("/v1/copilot/models/probe")
        assert allowed.status_code == 200
        assert service.probe_runs == 1


async def test_admin_bearer_can_force_probe(probe_env, tmp_path, monkeypatch):
    monkeypatch.setenv("COPILOT_ADMIN_TOKEN", "t" * 32)
    service = make_service(stub_transport(models=ROWS, chat=mixed_chat))
    app = make_app(service, tmp_path, monkeypatch)
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        allowed = await client.post(
            "/v1/copilot/models/probe",
            headers={"Authorization": "Bearer " + "t" * 32},
        )
    assert allowed.status_code == 200