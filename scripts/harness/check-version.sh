#!/bin/bash
# 버전 일치 검사(docs/RULES.md 15번). 저장소 루트에서: bash scripts/harness/check-version.sh
# 앱 버전이 여러 파일에 있다. 업데이터의 지금 버전은 Tauri 설정(→ apps/desktop-tauri/package.json)에서, 릴리스 파일 이름은
# collect.mjs 가 같은 곳에서, Electron 은 apps/desktop/package.json 에서 읽는다. 하나만 올리면 업데이트가 반복되거나 파일 이름이 어긋난다
set -u
files=(package.json packages/core/package.json packages/mcp/package.json apps/desktop/package.json apps/desktop-tauri/package.json apps/desktop-tauri/src-tauri/Cargo.toml)
want=""; bad=0
for f in "${files[@]}"; do
  if [ ! -f "$f" ]; then echo "[check-version] 없음: $f"; bad=$((bad + 1)); continue; fi
  case "$f" in
    *.json) v=$(sed -nE 's/^  "version": "([^"]+)".*/\1/p' "$f" | head -1) ;;
    # [package] 절의 첫 version 만(의존성 줄의 version = "…" 은 보지 않는다)
    *.toml) v=$(awk '/^\[/{p=($0=="[package]")} p && /^version *=/{gsub(/.*= *"|".*/,""); print; exit}' "$f") ;;
  esac
  [ -z "$want" ] && want="$v" && first="$f"
  if [ "$v" != "$want" ]; then
    echo "[check-version] $f: $v (기준 $first: $want)"
    bad=$((bad + 1))
  fi
done
if [ "$bad" -gt 0 ]; then
  echo "[check-version] 버전이 다른 파일 ${bad}개. Fix: 여섯 파일의 버전을 같이 올리세요"
  exit 1
fi
echo "[check-version] 통과 ($want)"
