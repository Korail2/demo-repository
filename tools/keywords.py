#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
keywords.py — 질문 본문에서 분석용 키워드를 뽑는다

왜 미리 뽑나
    분석 화면은 고객이 쓴 질문으로 키워드를 센다. 그런데 질문 본문을
    브라우저에 올리면 슬림 데이터로 줄인 메모리가 다시 늘어난다.
    그래서 build_slim.py 가 이 규칙으로 행마다 키워드를 뽑아
    '질문키워드' 열(공백으로 구분)만 슬림 CSV 에 넣는다.

규칙은 assets/analysis.js 의 words() 와 같다. 한쪽을 고치면 다른 쪽도
같이 고친다. CSV 로 추가한 행은 브라우저가 words() 로 직접 뽑는다.

    python3 tools/keywords.py data/masked_seasonal.csv   # 상위 키워드 확인
"""
from __future__ import annotations

import re

STOP = set((
    "요청 문의 요청합니다 신고합니다 않았습니다 적용되지 합니다 있습니다 했습니다 "
    "바랍니다 부탁드립니다 관련 건 등 중 및 대한 때문에 상태 기준 단계 시간 불가 "
    # 가린 값 앞에 오는 항목 이름 — 민원 내용이 아니다
    "연락처 예약번호 생년월일 회원번호 예금주 주소 이름 계좌번호 휴대전화 전화번호 이메일 차량번호 카드번호 "
    "저는 제가 저희 전부 같은 다른 다음 직전 넘게 잘못 특정 민원인 정보 없이 확인 연락 문자 분이 이라고 이고 "
    "서서 차서 너무 정말 매우 많이 계속 다시 아직 그냥 이게 그게 대신 바로 혹시 진짜 항상 자주 "
    "이번 지난 오늘 어제 내일 어떻게 왜 언제 "
    # 누가 탔는지는 민원 내용이 아니다 — 무엇이 문제였는지만 센다
    "어머니 아버지 부모님 할머니 할아버지 아들 딸 남편 아내 가족 동생 친구 일행"
).split())
KEEP1 = {"설", "앱"}
JOSA = re.compile(r"(에서도|에게도|으로도|까지도|에서는|으로는|부터는|이라도|에도|에는|이나|라도|처럼|보다|한테"
                  r"|에서|으로|에게|까지|부터|이요|만|이|가|을|를|은|는|에|의|로|도|과|와)$")
JOSA2 = re.compile(r"^.(이|가|을|를|은|는|에|도)$")
PRED = re.compile(r"(습니다|니다|세요|어요|아요|해요|네요|나요|가요|까요|지요|는데|은데|인데|지만|어서|아서|여서"
                  r"|해서|셔서|쳐서|려고|으려|드리려|으니|니까|이라|이었|였고|었고|았고|했고|떴고|되고|하고|두고"
                  r"|주고|하면|으면|시면|해야|어야|아야|여야|셔야|있어|없어|않아|않고|되어|돼서|됐다|었다|았다"
                  r"|있다|없다|된다|한다|고요|다고|라고|인지|는지|하지|히지|좋지|않지|추운|와서|출발하|돌아오"
                  r"|놓칠|내릴|해|워|춰|져|혀|어)$")
UNIT = re.compile(r"^[0-9]+(분|시간|일|원|명|번|호|시|개|장)$")
TOKEN = re.compile(r"<[^<>]*>[^\s<]*")          # 마스킹 토큰과 그 뒤에 붙은 말
NONWORD = re.compile(r"(?:[^\w\-]|_)+")
DIGITS = re.compile(r"[0-9]+")


def words(text: str) -> list:
    out = []
    t = NONWORD.sub(" ", TOKEN.sub(" ", text or ""))
    for w in t.split():
        if PRED.search(w) or JOSA2.match(w):
            continue
        if len(w) > 2 and not w.endswith("마을"):
            w = JOSA.sub("", w)
        if PRED.search(w) or w.endswith(("하", "아")):
            continue
        if w in STOP or DIGITS.fullmatch(w) or UNIT.match(w):
            continue
        if len(w) < 2 and w not in KEEP1:
            continue
        out.append(w)
    return out


def keyword_cell(text: str) -> str:
    """슬림 CSV 의 질문키워드 칸 — 중복 없이, 나온 순서대로, 공백으로 잇는다."""
    return " ".join(dict.fromkeys(words(text)))


if __name__ == "__main__":
    import csv
    import sys
    from collections import Counter
    with open(sys.argv[1], encoding="utf-8-sig", newline="") as f:
        c = Counter(w for r in csv.DictReader(f) for w in set(words(r.get("질문", ""))))
    for w, n in c.most_common(30):
        print(f"{n:6,}  {w}")
