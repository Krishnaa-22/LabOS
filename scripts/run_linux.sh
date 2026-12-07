#!/usr/bin/env bash
set -e
cd "$(dirname "$0")/.."
gcc -O2 -Wall -Wextra -std=c11 -Iinclude src/server.c src/labos.c src/json.c -o labos_server -lm
( sleep 0.5; command -v xdg-open >/dev/null && xdg-open http://localhost:8787 >/dev/null 2>&1 || true ) &
./labos_server
