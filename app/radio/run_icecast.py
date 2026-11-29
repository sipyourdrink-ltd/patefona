"""Run a local Icecast for the radio, bound to 127.0.0.1 only.

Passwords are generated per machine into /private/tmp/ra-icecast/secrets.json (mode 600) and
never written into the repository. Public exposure (DNS, reverse proxy, TLS) is configured separately on the host.

    python3 -I radio/run_icecast.py [--port 8000]
"""
from __future__ import annotations

import argparse
import json
import os
import secrets
import shutil
import subprocess
from pathlib import Path

WORK = Path("/private/tmp/ra-icecast")
TEMPLATE = Path(__file__).with_name("icecast.xml.template")


def main(argv=None) -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8000)
    ap.add_argument("--mount", default="/radio.mp3")
    a = ap.parse_args(argv)
    (WORK / "log").mkdir(parents=True, exist_ok=True)
    sec_path = WORK / "secrets.json"
    if sec_path.exists():
        cfg = json.loads(sec_path.read_text())
    else:
        cfg = {"source_password": secrets.token_urlsafe(18), "admin_password": secrets.token_urlsafe(18),
               "relay_password": secrets.token_urlsafe(18)}
    cfg.update({"host": "127.0.0.1", "port": a.port, "mount": a.mount})
    sec_path.write_text(json.dumps(cfg, indent=1) + "\n")
    os.chmod(sec_path, 0o600)
    binary = shutil.which("icecast")
    if not binary:
        raise SystemExit("icecast not found (brew install icecast)")
    share = Path(binary).resolve().parents[1] / "share/icecast"
    xml = TEMPLATE.read_text()
    for k, v in {"SOURCE_PW": cfg["source_password"], "ADMIN_PW": cfg["admin_password"],
                 "RELAY_PW": cfg["relay_password"], "PORT": str(a.port), "MOUNT": a.mount,
                 "LOGDIR": str(WORK / "log"), "WEBROOT": str(share / "web"), "ADMINROOT": str(share / "admin")}.items():
        xml = xml.replace("{{" + k + "}}", v)
    conf = WORK / "icecast.xml"
    conf.write_text(xml)
    os.chmod(conf, 0o600)
    print(f"icecast on http://127.0.0.1:{a.port}{a.mount}", flush=True)
    subprocess.run([binary, "-c", str(conf)], check=False)


if __name__ == "__main__":
    main()
