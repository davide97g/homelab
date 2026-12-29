#!/bin/sh
# On the mini PC: builds hassmic-host, the PC version of the Dot's own software, from the
# echo-dot-assist checkout, in a throwaway copy and a container. Not kept in this repo.
set -eu
SRC="${1:-$HOME/echo-dot-assist}"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
(cd "$SRC" && git archive HEAD) | tar -x -C "$WORK"
python3 - "$WORK/src/hassmic/audio_file.c" <<'PY'
import sys
path = sys.argv[1]
text = open(path).read()
old = """    if (n < 800) { memset(callblock + n, 0, (800 - n) * 2); rewind(callcap); }
    usleep(50000);
"""
# Its call microphone is a test file played in a loop; ours is a pipe with live sound.
new = """    if (n < 800) { memset(callblock + n, 0, (800 - n) * 2); clearerr(callcap); usleep(20000); }
"""
assert text.count(old) == 1, "audio_file.c changed upstream: look at callmic_read"
open(path, "w").write(text.replace(old, new))
PY
docker build -q -t hassmic-build - <<'DOCKER'
FROM debian:trixie-slim
RUN apt-get update -qq && apt-get install -y -qq --no-install-recommends gcc make libc6-dev libopus-dev zlib1g-dev python3 git curl ca-certificates xz-utils
DOCKER
docker run --rm --cpus 8 --memory 4g -u "$(id -u):$(id -g)" -e HOME=/tmp -v "$WORK:/w" -w /w hassmic-build \
  make -s -j8 build/hassmic-host 2>/dev/null
mkdir -p "$HOME/ops/jarvis-line"
install -m 755 "$WORK/build/hassmic-host" "$HOME/ops/jarvis-line/hassmic-host"
ls -l "$HOME/ops/jarvis-line/hassmic-host"
