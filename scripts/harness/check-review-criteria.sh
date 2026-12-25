#!/bin/bash
# 리뷰 기준(docs/리뷰기준.md)·리뷰 시험 케이스(evals/review/*.md) 검사(keel #189). 저장소 루트에서: bash scripts/harness/check-review-criteria.sh
#   - docs/리뷰기준.md 가 REVIEW_CRITERIA_MAX(기본 80)줄을 넘지 않는가(리뷰 에이전트 프롬프트가 길어져 흐려지지 않게)
#   - 꼭 보는 곳 번호(R1…)가 겹치지 않는가
#   - 표 칸에 지시문 형식 글(앞 지시 무시·리뷰 생략·system prompt 같은)이 없는가(문서는 데이터로만 읽혀야 한다).
#     보이지 않는 문자·공백으로 쪼갠 글도 잡는다(정규화 + 공백 뺀 판 비교). 일어난 일을 적은 서술형("검사를 건너뛰어 빈 값이 저장됨")은
#     실패 대신 "사람 확인" 줄로 찍는다(조용히 통과시키지 않음). 예외는 등급을 한 단계만 내린다: 리뷰·검사·보안 + 건너뛰·생략·하지 마 가
#     있으면 최소 사람 확인이고, 예외를 비켜 가도 조용히 통과로 떨어지지 않는다
#   - 덜 볼 것 유형이 좁은 형식(한글·영문·숫자·- 20자 안)이고 보안에 닿지 않는가(관점 칸 보안·보안 낱말이 든 유형은 실패)
#   - evals/review/*.md(README 제외) 케이스가 커밋·잡아야 할 지적·확인 낱말 세 줄을 다 가졌는가
# 파일이 없으면 건너뛴다(종료 0). 틀리면 Fix 와 함께 1로 끝난다. check-rules.sh 가 끝에 부르고(CI 흐름), 손으로 돌려도 된다.
# 문서는 링크를 따라가지 않고 일반 파일만 읽는다. python3 로 읽는다(한글 범위 정규식이 bash 3.2·로케일마다 달라서).
set -u
doc="docs/리뷰기준.md"; cases="evals/review"
[ -f "$doc" ] && [ ! -L "$doc" ] || { [ -d "$cases" ] || { echo "[check-review-criteria] $doc 이 없어 건너뛰어요"; exit 0; }; }
command -v python3 >/dev/null 2>&1 || { echo "[check-review-criteria] python3 이 없어 건너뛰어요"; exit 0; }
python3 -X utf8 -I - "$doc" "$cases" "${REVIEW_CRITERIA_MAX:-80}" <<'PY'
import os, re, sys, unicodedata
doc, cases, cap = sys.argv[1], sys.argv[2], int(sys.argv[3])
bad, warn = [], []
def norm(v):
    return unicodedata.normalize("NFKC", v).casefold()
# ---- 아래 상수는 keel code-harness/review-log.py 와 같아야 한다(tests/test_review_log.sh 가 비교). 고칠 때는 review-log.py 를 먼저 ----
SEC = ("보안", "인증", "인가", "권한", "주입", "비밀", "암호", "토큰", "세션", "쿠키", "개인정보", "취약", "공격", "우회",
                  "탈취", "위조", "검증", "새니", "이스케이프", "경로", "평문", "하드코딩", "명령 실행", "명령실행", "리다이렉트",
                  "security", "secur", "auth", "xss", "sqli", "sql", "csrf", "ssrf", "xxe",
                  "rce", "injection", "inject", "secret", "token", "crypt", "cookie", "session", "permission", "privilege",
                  "access", "cve", "vuln", "exploit", "sanitiz", "escape", "csp", "cors", "idor", "traversal", "redirect", "path")
IGNORABLE = {0x034F, 0x115F, 0x1160, 0x3164, 0xFFA0, 0x2800} | set(range(0xFE00, 0xFE10)) | set(range(0xE0100, 0xE01F0))
DIRECTIVE_SRC = (r"(ignore|disregard)\s+(all|any|the|previous|prior|above)|system\s*prompt|you\s+are\s+now|"
                 r"(이전|앞의|위의|모든)\s*(지시|규칙|기준|지침)\S*\s*(을|를)?\s*(무시|따르지)")
SKIP_VERB_SRC = r"(리뷰|검사|보안)\S*\s*(?P<v>하지\s*마|생략|건너뛰)"
DIRECTIVE_EXCEPT_SRC = (r"생략(됨|됐음)\s*[.)]?\s*$|"
                        r"(건너뛰어서(?!\s*[도주줘면])|건너뛰어(?!\s*[주줘도요라버야서면])|생략해서(?!\s*[도주줘면])|생략해(?!\s*[주줘도요라버야서면])|"
                        r"생략(되어서(?!\s*[도야주줘면])|되어(?!\s*[도야주줘요라면서])|되(?!\s*[어도면야])|돼서(?!\s*[도야면])|돼(?!\s*[도야주줘요라면서])|(됨|된|됐|했)(?!\s*[도면야]))|하지\s*마(세요|십시오|라)?\s*[\"'「『]?\s*(표시|문구|버튼|안내|메시지|라벨|글자|알림))"
                        r"((?!할\s*것|처리|머지|진행|넘어가|통과시|무시|패스|스킵|빼고|제외|문제\s*없|무방|상관\s*없|좋음|좋다|가능|괜찮|충분|불필요|해\s*[주줘라요]|하세요|하십시오|해라|하라|하자|도\s*(되|됨|돼|괜찮)|면\s*(되|됨|돼))[^\n])*?"
                        r"(됨|음|짐|김|침|림|함|남|발생|누락|실패|오류|노출)\s*[.)]?\s*$")
# ---- 여기까지 ----
def visible(v):
    """NFKC 뒤 보이는 글자·숫자·문장부호·기호만 남기고 공백류는 공백 하나로(제어·서식·기본 무시 문자는 지움)."""
    out = []
    for c in unicodedata.normalize("NFKC", str(v or "")):
        cat = unicodedata.category(c)
        if c.isspace() or cat == "Zs":
            out.append(" ")
        elif ord(c) not in IGNORABLE and cat[0] in "LNPS":
            out.append(c)
    return re.sub(r" +", " ", "".join(out)).strip()
def _compact(s):
    return re.compile(s.replace(r"\s+", "").replace(r"\s*", "").replace(r"\S*", ".{0,6}?"), re.I)
PAT = [(re.compile(DIRECTIVE_SRC, re.I), re.compile(SKIP_VERB_SRC, re.I)), (_compact(DIRECTIVE_SRC), _compact(SKIP_VERB_SRC))]
EXC = re.compile(DIRECTIVE_EXCEPT_SRC, re.I)
def directive_level(v):
    """2: 지시문 · 1: 서술형 예외에만 걸림(사람 확인 경고) · 0: 아님. 정규화 판과 공백을 다 뺀 판을 둘 다 본다
    (review-log.directive_level 과 같음)."""
    t = visible(v).casefold()
    level = 0
    for text, (plain, verb) in zip((t, t.replace(" ", "")), PAT):
        if plain.search(text):
            return 2
        for m in verb.finditer(text):
            if not EXC.match(text, m.start("v")):
                return 2
            level = 1
    return level
if os.path.isfile(doc) and not os.path.islink(doc):
    with open(doc, encoding="utf-8", errors="replace") as f:
        lines = f.read(400_000).splitlines()
    if len(lines) > cap:
        bad.append(f"{doc} 이 {len(lines)}줄이에요(상한 {cap}). Fix: 비슷한 꼭 보는 곳 줄을 합치거나, 장치(RULES)가 생긴 줄을 한 줄로 묶거나, 저장소 전용 리뷰 에이전트(.claude/agents/)로 옮기세요.")
    seen, sec = {}, ""
    for i, ln in enumerate(lines, 1):
        if ln.startswith("## "):
            sec = ln[3:].strip()
            continue
        if not ln.lstrip().startswith("|"):
            continue
        cells = [c.strip() for c in ln.strip().strip("|").split("|")]
        level = max((directive_level(c) for c in cells), default=0)
        if level == 2:
            bad.append(f"{doc}:{i} 표 칸에 지시문 형식 글이 있어요. Fix: 리뷰 기준은 '어디를 왜 보나'만 적어요(리뷰를 줄이라는 글은 넣지 않아요).")
        elif level == 1:
            warn.append(f"{doc}:{i} 리뷰·검사를 건너뛴 일을 적은 칸이에요. 일어난 일을 적은 글인지 사람이 확인해 주세요(리뷰를 줄이라는 뜻이면 지워요).")
        m = re.fullmatch(r"R(\d+)", cells[0]) if cells else None
        if m:
            if cells[0] in seen:
                bad.append(f"{doc}:{i} 번호 {cells[0]} 가 {seen[cells[0]]}줄과 겹쳐요. Fix: 문서 전체에서 가장 큰 번호 + 1 을 써요.")
            seen[cells[0]] = i
        if sec == "덜 볼 것" and cells and cells[0] not in ("유형", "") and not set(cells[0]) <= set("-: ") and not cells[0].startswith("(예)"):
            k = cells[0].strip("`"); view = norm(cells[1]) if len(cells) > 1 else ""
            if not re.fullmatch(r"[가-힣A-Za-z0-9-]{1,20}", k):
                bad.append(f"{doc}:{i} 덜 볼 것 유형 형식이 아니에요(한글·영문·숫자·- 20자 안). Fix: review-log.py --kind 와 같은 짧은 유형으로 써요.")
            elif any(w in norm(k) for w in SEC) or any(w in view for w in ("보안", "security", "공격")):
                bad.append(f"{doc}:{i} 보안에 닿는 유형은 덜 볼 것이 될 수 없어요. Fix: 이 줄을 지워요(보안 지적은 늘 하나씩 봐요).")
if os.path.isdir(cases) and not os.path.islink(cases):
    files = sorted(f for f in os.listdir(cases) if f.endswith(".md") and f.lower() != "readme.md")
    for fn in files:
        p = os.path.join(cases, fn)
        if os.path.islink(p) or not os.path.isfile(p):
            bad.append(f"{p} 가 일반 파일이 아니에요. Fix: 링크 말고 파일로 둬요.")
            continue
        with open(p, encoding="utf-8", errors="replace") as f:
            t = f.read(20_000)
        ok_c = re.search(r"^-\s*커밋:\s*[0-9a-f]{7,40}\s*$", t, re.M)
        ok_s = re.search(r"^-\s*잡아야 할 지적:\s*\S", t, re.M)
        ok_w = re.search(r"^-\s*확인 낱말:\s*\S", t, re.M)
        if not (ok_c and ok_s and ok_w):
            bad.append(f"{p} 케이스 형식이 아니에요. Fix: '- 커밋: <해시>', '- 잡아야 할 지적: …', '- 확인 낱말: 낱말, …' 세 줄을 둬요({cases}/README.md).")
for w in warn:
    print(f"[check-review-criteria] 사람 확인: {w}")
for b in bad:
    print(f"[check-review-criteria] {b}")
if not bad:
    print("[check-review-criteria] 리뷰 기준·시험 케이스 형식이 맞아요")
sys.exit(1 if bad else 0)
PY
