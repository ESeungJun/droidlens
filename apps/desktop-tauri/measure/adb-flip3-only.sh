#!/bin/sh
# #172 측정용 adb 래퍼: 앱이 ONLY_SERIAL 기기만 보게 하고, 다른 기기를 가리키는 -s 명령은 거절한다
# 사용: ONLY_SERIAL=<시험 기기> REAL_ADB=<진짜 adb 경로> ADB_PATH=<이 파일> <앱>
REAL=${REAL_ADB:-adb}
prev=""
for a in "$@"; do
  if [ "$prev" = "-s" ] && [ "$a" != "$ONLY_SERIAL" ]; then echo "시험 기기($ONLY_SERIAL) 밖은 쓰지 않아요" >&2; exit 1; fi
  prev=$a
done
if [ "$1" = devices ]; then "$REAL" "$@" | awk -v s="$ONLY_SERIAL" 'NR==1 || $1==s || NF==0'; exit 0; fi
exec "$REAL" "$@"
