"""Check platform state paths and launch a local instance with no upstream account."""

import json
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import time
from urllib.error import HTTPError, URLError
from urllib.request import ProxyHandler, Request, build_opener

from _suite_head import declare_suite

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
declare_suite(__file__, ["start_pku_gateway.py", "qoder_proxy.py"])

from start_pku_gateway import default_state_dir


def check_state_paths(root):
    assert default_state_dir("win32", {"LOCALAPPDATA": str(root)}, root) == root / "QoderPersonalGateway"
    assert default_state_dir("win32", {}, root) == root / "AppData" / "Local" / "QoderPersonalGateway"
    assert default_state_dir("darwin", {}, root) == root / "Library" / "Application Support" / "PKUPersonalGateway"
    assert default_state_dir("linux", {"XDG_STATE_HOME": str(root)}, root) == root / "pku-personal-gateway"
    assert default_state_dir("linux", {"XDG_STATE_HOME": "relative"}, root) == root / ".local" / "state" / "pku-personal-gateway"
    assert default_state_dir("linux", {}, root) == root / ".local" / "state" / "pku-personal-gateway"


def check_launcher(root):
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        port = listener.getsockname()[1]
    start = (
        "import runpy, qoder_accounts; "
        "qoder_accounts.upstream_clock_skew = lambda **kw: None; "
        "qoder_accounts.scan_desktop_credentials = lambda: []; "
        "runpy.run_path('start_pku_gateway.py', run_name='__main__')"
    )
    state = root / "runtime with spaces"
    accounts = root / "accounts with spaces"
    usage = root / "usage with spaces"
    usage.mkdir()
    record = {"at": time.time(), "key_id": "smoke-key", "model": "test", "credit": 1}
    (usage / "usage.jsonl").write_text(json.dumps(record) + "\n", encoding="utf-8")
    command = [
        sys.executable, "-u", "-c", start, "--port", str(port),
        "--state-dir", str(state), "--accounts-dir", str(accounts), "--usage-dir", str(usage),
    ]
    opener = build_opener(ProxyHandler({}))
    base_url = f"http://127.0.0.1:{port}"

    def request(path, body=None, token=None):
        headers = {"Content-Type": "application/json"}
        if token:
            headers["X-Panel-Token"] = token
        req = Request(base_url + path, headers=headers, data=None if body is None else json.dumps(body).encode())
        with opener.open(req, timeout=2) as response:
            return response.read().decode("utf-8")

    log_path = root / "launcher.log"
    with log_path.open("wb") as log, subprocess.Popen(command, cwd=ROOT, stdout=log, stderr=subprocess.STDOUT) as proc:
        try:
            deadline = time.monotonic() + 15
            while True:
                try:
                    health = json.loads(request("/health"))
                    break
                except URLError:
                    if proc.poll() is not None or time.monotonic() >= deadline:
                        raise AssertionError(log_path.read_text(encoding="utf-8", errors="replace"))
                    time.sleep(0.1)

            assert health["pid"] == proc.pid and health["api_key_required"]
            assert request("/ping").strip() == "pong"
            assert "<title>PKU 个人网关</title>" in request("/personal")
            try:
                request("/v1/models")
            except HTTPError as error:
                assert error.code == 401
            else:
                raise AssertionError("The model API accepted an unauthenticated request")
            token = json.loads(request("/panel/login", {"password": "admin"}))["token"]
            assert (accounts / "settings.json").is_file()
            assert (state / "logs" / "gateway.log").is_file()
            assert not (state / "accounts" / "settings.json").exists()
            summary = json.loads(request("/admin/personal", token=token))
            assert summary["usage"][0]["key_id"] == "smoke-key"
            request("/admin/shutdown", {"confirm": True}, token)
            assert proc.wait(timeout=10) == 0
        finally:
            if proc.poll() is None:
                proc.kill()
                proc.wait(timeout=5)


if __name__ == "__main__":
    with tempfile.TemporaryDirectory(prefix="pku-launcher-") as directory:
        root = Path(directory)
        check_state_paths(root)
        check_launcher(root)
    print("SUMMARY: TOTAL 2 checks")
