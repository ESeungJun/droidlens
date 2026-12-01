#!/bin/zsh
# #172 QA 6-TC 회차를 두 런타임으로 돈다: Electron 안의 Node(ELECTRON_RUN_AS_NODE) / 시험판에 묶은 Node 26.13
# 같은 core·같은 계획(drive.mjs). 회차 동안 1초마다 드라이버 프로세스 트리(claude·mcp 포함) RSS 합의 최대치를 잰다
H=${0:A:h}; WT=${H:h:h}; MS=${WT:h}/measure-scripts; S=${ONLY_SERIAL:?시험 기기 일련번호}
typeset -A RT
RT[electron-node]="$H/../base/DroidLens.app/Contents/MacOS/DroidLens"
RT[node26]="$H/../dl/node-v26.13.0-darwin-arm64/bin/node"
for L in electron-node node26; do
  label="r172-$L"; rm -rf $MS/home-$label; mkdir -p $MS/home-$label
  adb -s $S shell am force-stop io.github.eseungjun.droidlens.sample; adb -s $S shell input keyevent 3
  (cd $MS && ELECTRON_RUN_AS_NODE=1 ADB_PATH=$H/adb-flip3-only.sh DROIDLENS_HOME=$MS/home-$label "${RT[$L]}" drive.mjs "$WT" "$label" > $H/qa-$L.out 2>&1) &
  sleep 1; root=$(pgrep -f "drive.mjs $WT" | head -1); peak=0
  while kill -0 $root 2>/dev/null; do
    sum=$(ps -A -o pid=,ppid=,rss= | awk -v r=$root '{p[$1]=$2; m[$1]=$3} END {k[r]=1; do {g=0; for (i in p) if (!(i in k) && (p[i] in k)) {k[i]=1; g=1}} while (g); s=0; for (i in k) s+=m[i]; print int(s/1024)}')
    (( sum > peak )) && peak=$sum; sleep 1
  done
  echo "$L peakMB=$peak $(tail -1 $H/qa-$L.out)" | tee -a $H/qa-runs.txt
done
