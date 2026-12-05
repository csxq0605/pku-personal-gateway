"""Exercise the personal panel and all three API entry points over localhost."""

import io
import json
import sys
import tempfile
import threading
import urllib.error
import urllib.request
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from _suite_head import declare_suite

declare_suite(__file__, ["qoder_proxy.py", "qoder_personal.py", "qoder_settings.py"])
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import qoder_proxy as proxy


def run(state):
    captured = []
    account = SimpleNamespace(uid="local-mock", realm="cn", user_type="personal_standard")
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))

    def upstream(payload, *args, **kwargs):
        model = payload["model"]
        model_key = proxy.resolve_model_key(model, realm="cn")
        body = proxy.build_qoder_body(payload, account, model_key, realm="cn")
        captured.append(body)
        usage = kwargs.get("usage_ctx")
        if usage is not None:
            usage.update(requested_model=model, upstream_model_key=model_key,
                         effort_requested=proxy.requested_effort(payload),
                         effort=body["parameters"].get("reasoning_effort"))
        chunk = {"id": "test", "model": model,
                 "choices": [{"index": 0, "delta": {"content": "hello"}, "finish_reason": "stop"}],
                 "usage": {"prompt_tokens": 20, "completion_tokens": 2, "credits": 1.25,
                           "cached_tokens": 5}}
        outer = {"body": json.dumps(chunk), "statusCodeValue": 200}
        return io.BytesIO(("data:" + json.dumps(outer) + '\n\ndata:{"body":"[DONE]"}\n\n').encode()), account, b""

    with patch.multiple(proxy, ACCOUNTS_DIR=str(state), USAGE_DIR=str(state),
                        USAGE_LOG=str(state / "usage.jsonl"),
                        USAGE_SUMMARY=str(state / "summary.json"), PERSONAL_MODE=True,
                        API_KEY="", POOL=None, CURRENT_REALM="cn", open_upstream=upstream), \
            proxy.ThreadingHTTPServer(("127.0.0.1", 0), proxy.Handler) as server:
        socket_thread = threading.Thread(target=server.serve_forever, daemon=True)
        socket_thread.start()

        def request(path, data=None, *, panel="", key="", context="", expected=200):
            headers = {"Content-Type": "application/json", "X-Panel-Token": panel,
                       "x-api-key": key, "X-QD-Context": context}
            req = urllib.request.Request(
                f"http://127.0.0.1:{server.server_port}{path}", headers=headers,
                data=None if data is None else json.dumps(data).encode())
            try:
                res = opener.open(req, timeout=8)
            except urllib.error.HTTPError as exc:
                res = exc
            with res:
                raw = res.read().decode()
                assert res.code == expected, (path, res.code, raw)
                return json.loads(raw) if "json" in res.headers.get("Content-Type", "") else raw

        try:
            assert "profileForm" in request("/personal")
            assert ".masthead" in request("/personal/style.css")
            assert "renderProfile" in request("/personal/app.js")
            request("/admin/personal", expected=401)
            panel = request("/panel/login", {"password": "admin"})["token"]
            openai_key = request("/admin/personal/key", {"name": "Client A"}, panel=panel, expected=201)
            anthropic_key = request("/admin/personal/key", {"name": "Client B"}, panel=panel, expected=201)
            info = request("/admin/personal", panel=panel)
            assert len(info["keys"]) == 2 and not any("key" in key for key in info["keys"])
            assert any(m["id"] == "Qwen3.8-Max" and m["reasoning_can_enable"]
                       for m in info["models"]["cn"])
            common = {"model": "Qwen3.8-Max", "context": "400K", "thinking": "on",
                      "effort": "low", "prefix": "before", "suffix": "after"}
            request("/admin/personal/profile", {"key_id": "", "profile": common}, panel=panel)
            request("/admin/personal/profile",
                    {"key_id": anthropic_key["id"], "profile": {"model": "Qwen3.8-Max",
                     "thinking": "off", "system_mode": "replace", "system": "own"}}, panel=panel)
            chat = {"model": "auto", "messages": [{"role": "system", "content": "client"},
                                                {"role": "user", "content": "hi"}]}
            request("/v1/chat/completions", chat, expected=401)
            request("/v1/chat/completions", chat, key=openai_key["key"], context="200K")
            request("/v1/responses", {"model": "auto", "instructions": "client", "input": "hi"},
                    key=openai_key["key"])
            request("/v1/messages", {"model": "auto", "system": "base", "max_tokens": 32,
                                     "messages": [{"role": "user", "content": "hi"}]}, key=anthropic_key["key"])
            assert len(captured) == 3
            for body in captured[:2]:
                assert body["model_config"]["key"] == "qmodel_38max"
                assert body["model_config"]["max_input_tokens"] == 400000
                assert body["parameters"]["reasoning_effort"] == "low"
                assert body["messages"][0]["content"] == "before\n\nclient\n\nafter"
            assert captured[2]["parameters"]["reasoning_effort"] == "none"
            assert captured[2]["messages"][0]["content"] == "own"
            assert set(row["key_id"] for row in request("/admin/personal", panel=panel)["usage"]) == {
                openai_key["id"], anthropic_key["id"]}
            request("/admin/personal/profile", {"key_id": anthropic_key["id"], "profile": None}, panel=panel)
            assert anthropic_key["id"] not in request("/admin/personal", panel=panel)["profiles"]
            request("/admin/personal/profile",
                    {"key_id": openai_key["id"], "profile": {**common, "effort": "max"}}, panel=panel, expected=400)
            assert not request("/admin/personal/key/state", {"key_id": openai_key["id"], "enabled": False},
                               panel=panel)["enabled"]
            request("/v1/chat/completions", chat, key=openai_key["key"], expected=401)
            assert request("/admin/personal/key/state", {"key_id": openai_key["id"], "enabled": True},
                           panel=panel)["enabled"]
            request("/admin/personal/profile", {"key_id": openai_key["id"], "profile": {}}, panel=panel)
            request("/v1/chat/completions", {**chat, "_qd_personal_effort": "none",
                    "_qd_personal_system": {"prefix": "spoofed"}}, key=openai_key["key"])
            assert captured[-1]["model_config"]["key"] == "auto"
            assert captured[-1]["messages"][0]["content"] == "client"
            assert "reasoning_effort" not in captured[-1]["parameters"]
        finally:
            server.shutdown()
            socket_thread.join()


if __name__ == "__main__":
    with tempfile.TemporaryDirectory(prefix="qd-personal-test-") as tmp:
        run(Path(tmp))
    print("SUMMARY: TOTAL 1 checks")
