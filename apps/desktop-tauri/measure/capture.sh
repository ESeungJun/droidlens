#!/bin/zsh
# 사용: capture.sh <실행 파일> <이름>  → ../cap/<이름>-{screen,qa,record}.png
# 같은 데이터(home-seed 사본)·Flip3 만 보이는 adb 래퍼, 시작 탭은 DROIDLENS_OPEN 해시로 지정, HP 모니터에서 창 단위로 찍는다
BIN=$1; L=$2; H=${0:A:h}; OUT=$H/../cap; mkdir -p $OUT
PLAN=$(ls $H/home-seed/qa | head -1)
for V in "screen:tab=screen" "qa:tab=qa&plan=$PLAN" "record:tab=scen"; do
  N=${V%%:*}; HASH=${V#*:}
  rm -rf $H/home-cap-$L; cp -R $H/home-seed $H/home-cap-$L
  ARGS=(); [[ $BIN == *DroidLens.app* ]] && ARGS=(--user-data-dir=$H/home-cap-$L/ud)
  (DROIDLENS_OPEN=$HASH DROIDLENS_HOME=$H/home-cap-$L ADB_PATH=$H/adb-flip3-only.sh "$BIN" $ARGS >$H/run-$L.log 2>&1 &)
  sleep 0.5; P=$(pgrep -f "^$BIN" | head -1)
  for i in {1..40}; do sleep 0.25; [[ $($H/winid $P) -gt 0 ]] && break; done
  osascript -e "tell application \"System Events\" to tell (first process whose unix id is $P) to set position of window 1 to {1828, 132}" -e "tell application \"System Events\" to tell (first process whose unix id is $P) to set size of window 1 to {1280, 820}" >/dev/null 2>&1
  sleep 5; screencapture -x -o -l$($H/winid $P) $OUT/$L-$N.png && echo "$L-$N"
  kill $P 2>/dev/null; sleep 2
done
