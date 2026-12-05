"""Start the PKU personal gateway on the local computer."""

import argparse
import os
from pathlib import Path
import sys


def default_state_dir(platform, env, home):
    if platform == "win32":
        local = Path(env["LOCALAPPDATA"]) if env.get("LOCALAPPDATA") else home / "AppData" / "Local"
        return local / "QoderPersonalGateway"
    if platform == "darwin":
        return home / "Library" / "Application Support" / "PKUPersonalGateway"
    state = Path(env.get("XDG_STATE_HOME", ""))
    if not state.is_absolute():
        state = home / ".local" / "state"
    return state / "pku-personal-gateway"


def port_number(value):
    port = int(value)
    if not 1 <= port <= 65535:
        raise argparse.ArgumentTypeError("port must be between 1 and 65535")
    return port


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=port_number, default=8791, help="loopback port (default: 8791)")
    parser.add_argument("--state-dir", type=Path, help="base directory for local runtime data")
    parser.add_argument("--accounts-dir", type=Path, help="reuse an existing account and settings directory")
    parser.add_argument("--usage-dir", type=Path, help="reuse an existing usage history directory")
    options = parser.parse_args(argv)

    state = options.state_dir or default_state_dir(sys.platform, os.environ, Path.home())
    state = state.expanduser().resolve()
    accounts = (options.accounts_dir or state / "accounts").expanduser().resolve()
    usage = (options.usage_dir or state / "usage").expanduser().resolve()
    os.environ.update({
        "QD_PERSONAL_MODE": "1",
        "QD_UPDATE_DISABLE": "1",
        "QD_CACHE_KEEPALIVE": "0",
        "QD_STRUCTURED_TOOL_HISTORY_REALMS": "cn,intl",
        "QD_LOG_DIR": str(state / "logs"),
        "QD_PROXY_USAGE_DIR": str(usage),
    })

    # Gateway configuration is read during import.
    import qoder_proxy

    print(f"PKU 个人网关 http://127.0.0.1:{options.port}/personal", flush=True)
    qoder_proxy.main([
        "--host", "127.0.0.1", "--port", str(options.port),
        "--accounts-dir", str(accounts), "--usage-dir", str(usage),
    ])


if __name__ == "__main__":
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8", errors="replace")
    main()
