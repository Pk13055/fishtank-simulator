#!/usr/bin/env python3
"""Rebuilds `public/assets/reef.glb` from the coral scans: one Blender process per model, then packing.

    python3 tools/blender/build-reef.py <scans dir> [model ...]

With model names only those are prepared again; the others are taken from `assets-src/reef/`.
Blender's baker now and then hangs for good, using no processor time, so a process whose time stops growing
is killed and started again.
"""

import os
import subprocess
import sys
import time

MODELS = "bush staghorn table brain star cauliflower finger leaf lobe rubble rock_a rock_b rock_c fan clam".split()
STALL_SECONDS = 60
# Processor seconds a working Blender adds, at the very least, in that time.
STALL_GROWTH = 2
TRIES = 3


def cpu_seconds(pid):
    """Processor time of the process so far, from `ps`, which writes it as [hours:]minutes:seconds."""
    text = subprocess.run(["ps", "-o", "time=", "-p", str(pid)], capture_output=True, text=True).stdout.strip()
    total = 0.0
    for part in text.split(":"):
        total = total * 60 + float(part or 0)
    return total


def run(scans, name):
    command = [
        "blender", "-b", "--factory-startup", "--python-exit-code", "1",
        "-P", "tools/blender/corals.py", "--", scans, name,
    ]
    for attempt in range(1, TRIES + 1):
        with open(f"assets-src/reef/{name}.log", "w") as log:
            process = subprocess.Popen(command, stdout=log, stderr=subprocess.STDOUT)
            seen, since = 0.0, time.monotonic()
            while process.poll() is None:
                time.sleep(5)
                used = cpu_seconds(process.pid)
                if used - seen >= STALL_GROWTH:
                    seen, since = used, time.monotonic()
                elif time.monotonic() - since > STALL_SECONDS:
                    process.kill()
                    process.wait()
        if process.returncode == 0:
            print(f"{name}: done", flush=True)
            return
        print(f"{name}: attempt {attempt} failed ({process.returncode}), see assets-src/reef/{name}.log", flush=True)
    sys.exit(f"{name}: gave up")


def main():
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    os.chdir(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
    os.makedirs("assets-src/reef", exist_ok=True)
    scans = os.path.abspath(sys.argv[1])
    for name in [*(sys.argv[2:] or MODELS), "combine"]:
        run(scans, name)
    subprocess.run(["tools/pack-assets.sh", "assets-src/reef/reef.glb", "public/assets/reef.glb"], check=True)


main()
