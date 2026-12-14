from __future__ import annotations

import asyncio
import json
import logging
import os
from collections.abc import AsyncIterator, Callable
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from functools import partial
from typing import Any

from fastapi import FastAPI, Header, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import ValidationError

from cryptosignal_copilot.admin import admin_token_from_env, check_admin
from cryptosignal_copilot.agent import AgentRunner, PydanticAiRunner
from cryptosignal_copilot.analyze_prep import AnalyzePrepError, prepare_analyze
from cryptosignal_copilot.autoscan.scheduler import AutoScanScheduler, scheduler_from_env
from cryptosignal_copilot.body_limit import BodyLimitMiddleware, max_body_bytes_from_env
from cryptosignal_copilot.chart_autosave import AnalyzeRecorder
from cryptosignal_copilot.chart_state import (
    ChartKeyError,
    ChartStateNotFoundError,
    ChartStatePut,
    ChartStateStore,
    ChartStateTooLargeError,
    NonFiniteNumberError,
    RevisionConflictError,
    check_limits,
    duplicate_ids,
    loads_finite,
    normalize_key,
    validation_detail,
)
from cryptosignal_copilot import connections as llm_connections
from cryptosignal_copilot import recipes as analysis_recipes
from cryptosignal_copilot.chart_styles import list_styles_payload
from cryptosignal_copilot.config import (
    LlmConfigError,
    health_payload,
    is_production,
    load_llm_config,
    validate_llm_env_on_startup,
)
from cryptosignal_copilot.db.errors import DB_RETRY_AFTER_S, DB_UNAVAILABLE_ERRORS
from cryptosignal_copilot.db.migrate import run_db_migrations_with_retry
from cryptosignal_copilot.device import (
    DeviceMiddleware,
    DeviceSettings,
    device_settings_from_env,
    request_owner,
    verified_device,
)
from cryptosignal_copilot.env_file import load_env_file
from cryptosignal_copilot.feedback_store import FeedbackStore, get_feedback_store
from cryptosignal_copilot.intent_prep import normalize_session_intent, resolve_analyze_intent
from cryptosignal_copilot.logging_setup import configure_logging
from cryptosignal_copilot.model_catalog import ModelsCatalog, get_models_catalog
from cryptosignal_copilot.model_probe import (
    ModelProbeService,
    ProbeRateLimited,
)
from cryptosignal_copilot.provider_errors import error_payload
from cryptosignal_copilot.rate_limit import SlidingWindowRateLimiter, client_ip
from cryptosignal_copilot.schema import (
    AnalyzeRequest,
    CreateSessionRequest,
    FeedbackAction,
    UpdateSessionRequest,
)
from cryptosignal_copilot.sessions_store import (
    SessionNotFoundError,
    SessionsStore,
    get_sessions_store,
)
from cryptosignal_copilot.symbol_tick import get_tick_cache, prefetch_tick_size
from cryptosignal_copilot.vi_text import (
    ADMIN_DENIED_VI,
    ERR_DB_UNAVAILABLE,
    ERR_DEVICE_REQUIRED,
    ERR_DUPLICATE_SHAPE_ID,
    ERR_INVALID_NUMBER,
    ERR_INVALID_VIEW_RANGE,
    chart_too_large_vi,
)

logger = logging.getLogger(__name__)


def sse(event: str, data: dict) -> str:
    return f"event: {event}\ndata: {json.dumps(data)}\n\n"


def session_not_found_response() -> JSONResponse:
    """Unknown or another device's session; `error` stays for older clients."""
    return JSONResponse(
        {"error": "session not found", "code": "session_not_found"}, status_code=404
    )


def db_unavailable_response(**extra: object) -> JSONResponse:
    return JSONResponse(
        {**error_payload("db_unavailable", ERR_DB_UNAVAILABLE), **extra},
        status_code=503,
        headers={"Retry-After": str(DB_RETRY_AFTER_S)},
    )


DEV_CORS_ORIGINS = (
    "http://localhost:3100,http://127.0.0.1:3100,http://localhost:3000,http://127.0.0.1:3000"
)


class CorsConfigError(RuntimeError):
    pass


def cors_settings() -> tuple[list[str], bool]:
    """`CORS_ORIGINS` (legacy `COPILOT_CORS_ORIGINS`). Production behind nginx is
    same-origin, so its default is no cross-origin access, and `*` is refused there."""
    raw = os.environ.get("CORS_ORIGINS")
    if raw is None:
        raw = os.environ.get("COPILOT_CORS_ORIGINS")
    if raw is None:
        raw = "" if is_production() else DEV_CORS_ORIGINS
    if raw.strip() == "*":
        if is_production():
            raise CorsConfigError("CORS_ORIGINS=* is not allowed with COPILOT_ENV=production")
        return ["*"], False
    origins = [o.strip() for o in raw.split(",") if o.strip()]
    return origins, True


@dataclass
class _Drain:
    """One device's analyze coalescing: only its latest request runs after the current one."""

    latest: AnalyzeRequest | None = None
    draining: bool = False
    done: asyncio.Event = field(default_factory=asyncio.Event)


def create_app(
    runner: AgentRunner | None = None,
    *,
    models_catalog: ModelsCatalog | None = None,
    sessions_store: SessionsStore | None = None,
    feedback_store: FeedbackStore | None = None,
    model_probe: ModelProbeService | None = None,
    chart_store: ChartStateStore | None = None,
    autoscan: AutoScanScheduler | None = None,
    device: DeviceSettings | None = None,
) -> FastAPI:
    use_runner: AgentRunner = runner if runner is not None else PydanticAiRunner()
    catalog = models_catalog if models_catalog is not None else get_models_catalog()
    probe = model_probe if model_probe is not None else ModelProbeService(catalog)
    scheduler = autoscan if autoscan is not None else scheduler_from_env()
    device_settings = device if device is not None else device_settings_from_env()
    admin_token = admin_token_from_env()

    @asynccontextmanager
    async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
        # Slim tick cache: one small local file read; refreshes happen per symbol later.
        get_tick_cache().load()
        # Warm the probe cache in the background; never block startup on the upstream.
        try:
            cfg = load_llm_config()
        except LlmConfigError:
            cfg = None
        if cfg is not None and cfg.style == "openai" and probe.settings.enabled:
            probe.start_background(cfg)
        scheduler.start()
        try:
            yield
        finally:
            await scheduler.stop()

    app = FastAPI(lifespan=lifespan)

    async def _db_unavailable(_request: Request, exc: Exception) -> JSONResponse:
        logger.warning("db unavailable: %s", exc)
        return db_unavailable_response()

    for exc_type in DB_UNAVAILABLE_ERRORS:
        app.add_exception_handler(exc_type, _db_unavailable)
    app.state.autoscan = scheduler
    # Innermost of the three, so its 413 still gets CORS headers and the device cookie.
    app.add_middleware(BodyLimitMiddleware, max_bytes=max_body_bytes_from_env())
    cors_origins, cors_credentials = cors_settings()
    app.add_middleware(
        CORSMiddleware,
        allow_origins=cors_origins,
        allow_credentials=cors_credentials,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    # Added last = outermost: every /v1/copilot response can carry the device cookie.
    app.add_middleware(DeviceMiddleware, settings=device_settings)

    rate_limiter = SlidingWindowRateLimiter()
    store = sessions_store if sessions_store is not None else get_sessions_store()
    feedback = feedback_store if feedback_store is not None else get_feedback_store()
    # Same database as the sessions (chart_states.session_id references copilot_sessions).
    charts = (
        chart_store if chart_store is not None else ChartStateStore(database_url=store.database_url)
    )

    state_lock = asyncio.Lock()
    # Keyed by device ("" = unscoped), so one device never supersedes another's run.
    drains: dict[str, _Drain] = {}

    # `/health` is the bare liveness/readiness alias (same body and codes) for probes and
    # humans hitting the API port directly; every other route lives under /v1/copilot.
    @app.get("/health")
    @app.get("/v1/copilot/health")
    async def health():
        try:
            cfg = load_llm_config()
        except LlmConfigError:
            return JSONResponse({"error": "LLM config missing"}, status_code=503)
        try:
            await asyncio.to_thread(store.ping)
        except DB_UNAVAILABLE_ERRORS:
            return db_unavailable_response(db="unavailable")
        return {**health_payload(cfg), "db": "ok"}

    def _probe_applies(style: str) -> bool:
        return style == "openai" and probe.settings.enabled

    def _rate_limited_response(exc: ProbeRateLimited) -> JSONResponse:
        body = error_payload("probe_rate_limited", "Vui lòng đợi trước khi kiểm tra lại mô hình")
        body["retry_after_s"] = exc.retry_after_s
        return JSONResponse(body, status_code=429, headers={"Retry-After": str(exc.retry_after_s)})

    def _force_probe_allowed(request: Request, authorization: str | None) -> bool:
        if verified_device(request.state):
            return True
        if authorization and check_admin(authorization, admin_token) is None:
            return True
        return False

    def _device_required_response() -> JSONResponse:
        return JSONResponse(
            error_payload("device_required", ERR_DEVICE_REQUIRED), status_code=401
        )

    async def _connection_models_body(owner: str | None, q: str | None):
        """When the device has BYOK rows, list models from those connections only."""
        if not owner:
            return None
        rows = llm_connections.list_connections(owner)
        enabled = [row for row in rows if row.enabled]
        if not enabled:
            return None
        merged: list[dict[str, Any]] = []
        default_model: str | None = None
        for row in enabled:
            try:
                conn_cfg = llm_connections.config_for(owner, row.id)
            except KeyError:
                continue
            try:
                row_catalog = ModelsCatalog(fetch_models=catalog._fetch_models)
                snapshot = await row_catalog.get_snapshot(conn_cfg)
            except Exception:
                continue
            if default_model is None and snapshot.default_model:
                default_model = snapshot.default_model
            models = list(snapshot.models)
            if q and q.strip():
                needle = q.strip().lower()
                models = [
                    m for m in models if needle in m.id.lower() or needle in m.label.lower()
                ]
            for model in models:
                merged.append(
                    {
                        **model.to_api_dict(),
                        "connection_id": row.id,
                        "latency_ms": None,
                        "status": "unverified",
                    }
                )
        return {
            "default_model": default_model,
            "fetched_at": None,
            "models": merged,
            "requested_default": default_model,
            "default_fallback": False,
            "probed_at": None,
            "ttl_s": int(probe.settings.ttl_s),
            "stale": False,
            "probe_in_progress": False,
            "upstream_reachable": True,
            "upstream_error": None,
        }

    async def _unprobed_models_body(cfg, q: str | None):
        """Probe disabled (env or non-OpenAI style): previous catalog behaviour + new fields."""
        try:
            snapshot = await catalog.get_snapshot(cfg)
        except Exception:
            stale = catalog.stale_snapshot()
            if stale is None:
                return JSONResponse(
                    error_payload("models_unavailable", "Không lấy được danh sách mô hình"),
                    status_code=503,
                )
            snapshot = stale
        models = list(snapshot.models)
        if q and q.strip():
            needle = q.strip().lower()
            models = [m for m in models if needle in m.id.lower() or needle in m.label.lower()]
        body = snapshot.to_api_dict()
        body["models"] = [
            {**m.to_api_dict(), "latency_ms": None, "status": "unverified"} for m in models
        ]
        body.update(
            {
                "requested_default": snapshot.default_model,
                "default_fallback": False,
                "probed_at": None,
                "ttl_s": int(probe.settings.ttl_s),
                "stale": False,
                "probe_in_progress": False,
                "upstream_reachable": True,
                "upstream_error": None,
            }
        )
        return body

    @app.get("/v1/copilot/models")
    async def list_models(
        request: Request,
        q: str | None = Query(default=None),
        refresh: bool = Query(default=False),
        authorization: str | None = Header(default=None),
    ):
        owner = request_owner(request.state)
        connection_body = await _connection_models_body(owner, q)
        if connection_body is not None:
            return connection_body
        try:
            cfg = load_llm_config()
        except LlmConfigError as exc:
            return probe.models_body(probe.config_missing_report(str(exc)), q=q)
        if not _probe_applies(cfg.style):
            return await _unprobed_models_body(cfg, q)
        if refresh and not _force_probe_allowed(request, authorization):
            return _device_required_response()
        try:
            report = await probe.get_report(cfg, force=refresh, wait=False)
        except ProbeRateLimited as exc:
            return _rate_limited_response(exc)
        return probe.models_body(report, q=q)

    async def _probe_report(force: bool, *, wait: bool):
        try:
            cfg = load_llm_config()
        except LlmConfigError as exc:
            return probe.report_body(probe.config_missing_report(str(exc)))
        if not _probe_applies(cfg.style):
            return JSONResponse(
                error_payload(
                    "probe_disabled",
                    "Kiểm tra mô hình đang tắt",
                    "COPILOT_MODEL_PROBE_ENABLED=false or LLM_API_STYLE is not openai",
                ),
                status_code=409,
            )
        try:
            report = await probe.get_report(cfg, force=force, wait=wait)
        except ProbeRateLimited as exc:
            return _rate_limited_response(exc)
        return probe.report_body(report)

    @app.get("/v1/copilot/models/probe")
    async def get_models_probe():
        return await _probe_report(force=False, wait=False)

    @app.post("/v1/copilot/models/probe")
    async def post_models_probe(
        request: Request, authorization: str | None = Header(default=None)
    ):
        if not _force_probe_allowed(request, authorization):
            return _device_required_response()
        return await _probe_report(force=True, wait=True)

    @app.get("/v1/copilot/styles")
    async def list_styles():
        return list_styles_payload()

    @app.get("/v1/copilot/connections/presets")
    async def list_connection_presets():
        return [p.model_dump() for p in llm_connections.list_presets()]

    @app.get("/v1/copilot/connections")
    async def list_device_connections(request: Request):
        owner = verified_device(request.state)
        if owner is None:
            return _device_required_response()
        rows = await asyncio.to_thread(llm_connections.list_connections, owner)
        return [r.model_dump() for r in rows]

    @app.post("/v1/copilot/connections")
    async def create_device_connection(body: llm_connections.CreateConnectionBody, request: Request):
        owner = verified_device(request.state)
        if owner is None:
            return _device_required_response()
        row = await asyncio.to_thread(
            llm_connections.create_connection,
            owner,
            preset=body.preset,
            style=body.style,
            base_url=body.base_url,
            api_key=body.api_key,
            label=body.label,
        )
        return row.model_dump()

    @app.delete("/v1/copilot/connections/{connection_id}")
    async def delete_device_connection(connection_id: str, request: Request):
        owner = verified_device(request.state)
        if owner is None:
            return _device_required_response()
        deleted = await asyncio.to_thread(
            llm_connections.delete_connection, owner, connection_id
        )
        if not deleted:
            return JSONResponse(
                error_payload("connection_not_found", "Không tìm thấy kết nối"),
                status_code=404,
            )
        return {"ok": True}

    @app.get("/v1/copilot/recipes")
    async def list_device_recipes(request: Request):
        owner = verified_device(request.state)
        if owner is None:
            return _device_required_response()
        rows = await asyncio.to_thread(analysis_recipes.list_recipes, owner)
        return [r.model_dump() for r in rows]

    @app.post("/v1/copilot/recipes")
    async def create_device_recipe(body: analysis_recipes.CreateRecipeBody, request: Request):
        owner = verified_device(request.state)
        if owner is None:
            return _device_required_response()
        try:
            row = await asyncio.to_thread(
                analysis_recipes.create_recipe,
                owner,
                name=body.name,
                intent=body.intent,
                prompt=body.prompt,
            )
        except AnalyzePrepError as exc:
            return JSONResponse(exc.payload(), status_code=exc.status_code)
        return row.model_dump()

    @app.delete("/v1/copilot/recipes/{recipe_id}")
    async def delete_device_recipe(recipe_id: str, request: Request):
        owner = verified_device(request.state)
        if owner is None:
            return _device_required_response()
        deleted = await asyncio.to_thread(
            analysis_recipes.delete_recipe, owner, recipe_id
        )
        if not deleted:
            return JSONResponse(
                error_payload("recipe_not_found", "Không tìm thấy công thức"),
                status_code=404,
            )
        return {"ok": True}

    @app.post("/v1/copilot/feedback")
    async def post_feedback(body: FeedbackAction, request: Request):
        try:
            row_id = await asyncio.to_thread(
                feedback.create, body, owner=request_owner(request.state)
            )
        except Exception as exc:
            return JSONResponse(
                error_payload("feedback_failed", "Không lưu được phản hồi", str(exc)),
                status_code=500,
            )
        return JSONResponse({"id": row_id}, status_code=201)

    @app.get("/v1/copilot/feedback/export")
    async def export_feedback(request: Request, limit: int = Query(default=5000, ge=1, le=20000)):
        """The caller's own feedback by device cookie; every row with the admin token."""
        authorization = request.headers.get("authorization")
        if authorization is not None:
            denied = check_admin(authorization, admin_token)
            if denied is not None:
                return JSONResponse(error_payload(denied, ADMIN_DENIED_VI[denied]), status_code=403)
            return {"rows": await asyncio.to_thread(feedback.export_rows, limit)}
        owner = verified_device(request.state)
        if owner is None:
            return JSONResponse(
                error_payload("device_required", ERR_DEVICE_REQUIRED), status_code=401
            )
        return {"rows": await asyncio.to_thread(feedback.export_rows, limit, owner=owner)}

    @app.get("/v1/copilot/sessions")
    async def list_sessions(request: Request):
        summaries = await asyncio.to_thread(store.list_sessions, owner=request_owner(request.state))
        return {"sessions": [s.model_dump() for s in summaries]}

    @app.post("/v1/copilot/sessions")
    async def create_session(body: CreateSessionRequest, request: Request):
        try:
            intent = normalize_session_intent(body.intent) if body.intent is not None else None
            record = await asyncio.to_thread(
                store.create_session,
                title=body.title,
                model_id=body.model_id,
                chart=body.chart,
                messages=body.messages,
                reasoning_effort=body.reasoning_effort,
                intent=intent,
                owner=request_owner(request.state),
            )
        except AnalyzePrepError as exc:
            return JSONResponse(
                exc.payload(),
                status_code=exc.status_code,
            )
        return record.model_dump(by_alias=True)

    @app.get("/v1/copilot/sessions/{session_id}")
    async def get_session(session_id: str, request: Request):
        try:
            record = await asyncio.to_thread(
                store.get_session, session_id, owner=request_owner(request.state)
            )
        except SessionNotFoundError:
            return session_not_found_response()
        return record.model_dump(by_alias=True)

    @app.patch("/v1/copilot/sessions/{session_id}")
    async def patch_session(session_id: str, body: UpdateSessionRequest, request: Request):
        try:
            patch = body.model_dump(exclude_unset=True, by_alias=True)
            if "intent" in patch:
                patch["intent"] = normalize_session_intent(patch["intent"])
            record = await asyncio.to_thread(
                partial(store.update_session, session_id, owner=request_owner(request.state)),
                **patch,
            )
        except AnalyzePrepError as exc:
            return JSONResponse(
                exc.payload(),
                status_code=exc.status_code,
            )
        except SessionNotFoundError:
            return session_not_found_response()
        return record.model_dump(by_alias=True)

    @app.delete("/v1/copilot/sessions/{session_id}")
    async def delete_session(session_id: str, request: Request):
        try:
            await asyncio.to_thread(
                store.delete_session, session_id, owner=request_owner(request.state)
            )
        except SessionNotFoundError:
            return session_not_found_response()
        return {"ok": True}

    # ------------------------------------------------------------ chart history

    def _chart_missing() -> JSONResponse:
        return JSONResponse(
            error_payload("chart_state_not_found", "Chưa có lịch sử cho biểu đồ này"),
            status_code=404,
        )

    def _too_large(exc: ChartStateTooLargeError) -> JSONResponse:
        body = error_payload("chart_state_too_large", chart_too_large_vi(exc.field))
        return JSONResponse({**body, "field": exc.field, "limit": exc.limit}, status_code=413)

    def _invalid(code: str, message: str, detail: object = None) -> JSONResponse:
        body: dict[str, object] = error_payload(code, message)
        if detail is not None:
            body["detail"] = detail
        return JSONResponse(body, status_code=422)

    async def _chart_call(symbol: str, interval: str, fn: Callable[[str, str], Any]) -> Any:
        """Run `fn(symbol, interval)` off-thread with the shared key checks and error map."""
        try:
            sym, ivl = normalize_key(symbol, interval)
        except ChartKeyError as exc:
            return _invalid(exc.code, "Mã hoặc khung thời gian không hợp lệ", str(exc))
        try:
            return await asyncio.to_thread(fn, sym, ivl)
        except SessionNotFoundError:
            return session_not_found_response()
        except ChartStateNotFoundError:
            return _chart_missing()
        except RevisionConflictError as exc:
            body = error_payload("revision_conflict", "Biểu đồ đã được lưu ở nơi khác")
            return JSONResponse({**body, "current": exc.current}, status_code=409)
        except ChartStateTooLargeError as exc:
            return _too_large(exc)

    @app.get("/v1/copilot/sessions/{session_id}/charts")
    async def list_charts(session_id: str, request: Request):
        try:
            entries = await asyncio.to_thread(
                charts.list_charts, session_id, owner=request_owner(request.state)
            )
        except SessionNotFoundError:
            return session_not_found_response()
        return {"charts": entries}

    @app.get("/v1/copilot/sessions/{session_id}/charts/{symbol}/{interval}")
    async def get_chart(session_id: str, symbol: str, interval: str, request: Request):
        owner = request_owner(request.state)
        return await _chart_call(
            symbol, interval, partial(charts.get_chart, session_id, owner=owner)
        )

    @app.delete("/v1/copilot/sessions/{session_id}/charts/{symbol}/{interval}")
    async def delete_chart(session_id: str, symbol: str, interval: str, request: Request):
        owner = request_owner(request.state)
        result = await _chart_call(
            symbol, interval, partial(charts.delete_chart, session_id, owner=owner)
        )
        return result if isinstance(result, JSONResponse) else {"ok": True}

    @app.put("/v1/copilot/sessions/{session_id}/charts/{symbol}/{interval}")
    async def put_chart(session_id: str, symbol: str, interval: str, request: Request):
        try:
            sym, ivl = normalize_key(symbol, interval)
        except ChartKeyError as exc:
            return _invalid(exc.code, "Mã hoặc khung thời gian không hợp lệ", str(exc))
        try:
            raw = loads_finite(await request.body())
        except NonFiniteNumberError as exc:
            return _invalid("invalid_number", ERR_INVALID_NUMBER, str(exc))
        except ValueError:
            return _invalid(
                "invalid_chart_state", "Dữ liệu biểu đồ không hợp lệ", "body is not JSON"
            )
        if not isinstance(raw, dict) or not isinstance(raw.get("shapes"), list):
            return _invalid(
                "invalid_chart_state", "Dữ liệu biểu đồ không hợp lệ", "shapes[] required"
            )
        markers = raw.get("markers")
        analysis = raw.get("analysis")
        try:
            # Size limits first, so an oversized doc is a 413 rather than a 422 per item.
            check_limits(
                raw["shapes"],
                markers if isinstance(markers, list) else None,
                analysis if isinstance(analysis, dict) else None,
                raw.get("summary_text"),
            )
        except ChartStateTooLargeError as exc:
            return _too_large(exc)
        try:
            body = ChartStatePut.model_validate(raw)
        except ValidationError as exc:
            return _invalid(
                "invalid_chart_state", "Dữ liệu biểu đồ không hợp lệ", validation_detail(exc)
            )
        if body.view is not None and body.view.from_ > body.view.to:
            return _invalid("invalid_view_range", ERR_INVALID_VIEW_RANGE, body.view.to_wire())
        dupes = duplicate_ids([s.id for s in body.shapes])
        if dupes:
            return _invalid("duplicate_shape_id", ERR_DUPLICATE_SHAPE_ID, {"ids": dupes[:20]})
        keyed = [(s.id, s.symbol, s.interval) for s in body.shapes]
        keyed += [(m.id, m.symbol, m.interval) for m in body.markers or []]
        stray = [item_id for item_id, s, i in keyed if s.upper() != sym or i != ivl]
        if stray:
            return _invalid(
                "chart_key_mismatch",
                "Hình vẽ không thuộc biểu đồ này",
                {"ids": stray[:20], "symbol": sym, "interval": ivl},
            )
        owner = request_owner(request.state)
        return await _chart_call(
            sym, ivl, lambda s, i: charts.put_chart(session_id, s, i, body, owner=owner)
        )

    @app.post("/v1/copilot/analyze")
    async def analyze(request: Request):
        ip = client_ip(dict(request.headers), request.client.host if request.client else None)
        if not rate_limiter.allow(ip):
            return JSONResponse(
                {"error": "rate limit exceeded"},
                status_code=429,
                headers={"Retry-After": "60"},
            )

        try:
            cfg = load_llm_config()
        except LlmConfigError:
            return JSONResponse({"error": "LLM config missing"}, status_code=503)

        body = await request.json()
        try:
            analyze_req = AnalyzeRequest.model_validate(body)
        except ValidationError as exc:
            return JSONResponse({"detail": exc.errors()}, status_code=422)
        prefetch_tick_size(analyze_req.symbol)
        owner = request_owner(request.state)

        try:
            session_intent = None
            if analyze_req.session_id:
                try:
                    session_record = await asyncio.to_thread(
                        store.get_session, analyze_req.session_id, owner=owner
                    )
                except SessionNotFoundError:
                    return session_not_found_response()
                session_intent = session_record.intent
            merged_intent = resolve_analyze_intent(analyze_req.intent, session_intent)
            analyze_req = analyze_req.model_copy(update={"intent": merged_intent}, deep=True)
        except AnalyzePrepError as exc:
            return JSONResponse(
                exc.payload(),
                status_code=exc.status_code,
            )

        try:
            await prepare_analyze(
                catalog, cfg, analyze_req, owner=owner, model_health=probe.model_health()
            )
        except AnalyzePrepError as exc:
            return JSONResponse(
                exc.payload(),
                status_code=exc.status_code,
            )

        async def event_stream() -> AsyncIterator[str]:
            key = owner or ""
            async with state_lock:
                drain = drains.setdefault(key, _Drain())
                drain.latest = analyze_req
                if drain.draining:
                    is_waiter = True
                else:
                    drain.draining = True
                    drain.done.clear()
                    is_waiter = False

            def _finish() -> None:
                drain.latest = None
                drain.draining = False
                drain.done.set()
                if drains.get(key) is drain:
                    del drains[key]

            if is_waiter:
                await drain.done.wait()
                yield sse("done", {"note": "superseded"})
                return

            try:
                while True:
                    async with state_lock:
                        current = drain.latest
                        if current is None:
                            _finish()
                            break
                        drain.latest = None

                    try:
                        run_plan = await prepare_analyze(
                            catalog,
                            cfg,
                            current,
                            owner=owner,
                            model_health=probe.model_health(),
                        )
                    except AnalyzePrepError as exc:
                        yield sse("error", exc.payload())
                        yield sse("done", {})
                        continue

                    yield sse("meta", run_plan.meta)
                    # With a session, the run is saved as that session's chart history.
                    recorder = (
                        AnalyzeRecorder(current, run_plan.meta, owner=owner)
                        if current.session_id
                        else None
                    )

                    queue: asyncio.Queue[tuple[str, str | None, dict | BaseException | None]] = (
                        asyncio.Queue()
                    )

                    async def _produce(
                        run_plan=run_plan,
                        q: asyncio.Queue[
                            tuple[str, str | None, dict | BaseException | None]
                        ] = queue,
                    ) -> None:
                        try:
                            async for event_name, data in use_runner.run(run_plan):
                                await q.put(("event", event_name, data))
                        except BaseException as exc:  # noqa: BLE001
                            await q.put(("error", None, exc))
                        finally:
                            await q.put(("end", None, None))

                    task = asyncio.create_task(_produce())
                    try:
                        while True:
                            try:
                                kind, name, payload = await asyncio.wait_for(
                                    queue.get(), timeout=12.0
                                )
                            except TimeoutError:
                                yield ": keepalive\n\n"
                                continue
                            if kind == "end":
                                break
                            if kind == "error":
                                assert isinstance(payload, BaseException)
                                raise payload
                            assert isinstance(name, str) and isinstance(payload, dict)
                            if recorder is not None and name == "done":
                                final_meta = await recorder.save(charts)
                                if final_meta is not None:
                                    yield sse("meta", final_meta)
                            elif recorder is not None:
                                recorder.observe(name, payload)
                            yield sse(name, payload)
                    finally:
                        if not task.done():
                            task.cancel()
                            try:
                                await task
                            except (asyncio.CancelledError, Exception):
                                pass
            except Exception:
                async with state_lock:
                    _finish()
                raise

        return StreamingResponse(
            event_stream(),
            media_type="text/event-stream",
            headers={
                "Cache-Control": "no-cache, no-transform",
                "Connection": "keep-alive",
                "X-Accel-Buffering": "no",
            },
        )

    return app


load_env_file()
configure_logging()
validate_llm_env_on_startup()
run_db_migrations_with_retry()
app = create_app()
