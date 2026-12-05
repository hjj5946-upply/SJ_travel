# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## 프로젝트 성격

SJ Travel — 부부의 해외여행 기록 + 신혼여행 계획용 개인 웹 다이어리.
서버/DB/API 없이 **JSON 데이터 하나 + 정적 React 앱**으로만 동작하며, GitHub Pages에 배포됩니다.

작업 분담: 구조/디자인 방향은 Claude(cowork)가, 실제 코드 작업은 Claude Code가 진행합니다.

## 명령어

```bash
npm install
npm run dev          # Vite 개발 서버 (기본 http://localhost:5173)
npm run build        # tsc -b 타입체크 → vite build
npm run lint         # oxlint
npm run check:data   # src/data/trips.data.json 구조 검증 ★ 데이터 수정 후 필수
npm run read:excel   # excel/ 폴더의 엑셀 계획표를 표로 읽어옴
npm run preview      # build 결과 미리보기
```

테스트 러너는 없습니다. **데이터를 건드렸으면 `npm run check:data`, 코드를 건드렸으면 `npm run build`** 가 사실상의 검증 수단입니다.
`check:data`는 오류가 있으면 exit 1이며, "확인해보세요"(warning)는 통과시킵니다.

## 아키텍처

데이터는 한 방향으로만 흐릅니다. 상태 관리 라이브러리도, 데이터 패칭도 없습니다.

```
src/data/trips.data.json   ← 모든 여행 데이터의 유일한 원본 (4,600줄+)
        ↓ import (as Trip[])
src/data/trips.ts          ← 타입 캐스팅만 하는 얇은 래퍼
        ↓
src/utils/*                ← 순수 함수 (집계/파싱). 여기서만 계산하고 컴포넌트는 그리기만 함
        ↓
src/pages/* , src/components/*
```

핵심 포인트:

- **JSON은 타입 검사가 안 됩니다.** `trips.ts`가 `as Trip[]`로 단정 캐스팅하므로 TypeScript는 JSON 내용을 검증하지 않습니다. 그 빈틈을 메우는 것이 `scripts/check-data.mjs`(= `npm run check:data`)이고, `src/types/trip.ts`와 이 스크립트의 허용값(통화, 테마, 체크리스트 카테고리)은 **항상 함께 수정**해야 합니다.
- **라우팅은 `HashRouter`** (`src/main.tsx`). GitHub Pages가 정적 호스팅이라 새로고침 404를 피하려는 의도이므로 `BrowserRouter`로 바꾸지 마세요. 라우트는 `/`(Dashboard), `/countries`, `/trips/:tripId` 세 개뿐이고 `tripId`는 JSON의 `trip.id`입니다.
- **`vite.config.ts`의 `base: '/SJ_travel/'`** 는 GitHub Pages 저장소 이름과 묶여 있습니다. 저장소 이름이 바뀌면 같이 바꿔야 합니다.
- **배포는 `main` push → GitHub Actions**(`.github/workflows/deploy.yml`)가 `npm ci && npm run build` 후 `dist`를 Pages에 올립니다. `gh-pages` 패키지는 devDependency에만 남아 있고 워크플로는 사용하지 않습니다.
- `gsap`은 dependency에 선언돼 있지만 현재 코드에서 쓰이지 않습니다.

### 데이터 모델 (`src/types/trip.ts`)

`Trip` → `days: DayPlan[]` → `items: ScheduleItem[]` 이 본체이고, 여기에 `fixedExpenses`(숙박·교통패스 등 Day에 안 묶이는 비용), `checklist`, `places`(후보 장소, `confirmed` 플래그로 확정 여부 표시)가 붙습니다.

- 날짜는 전부 `YYYY-MM-DD` 문자열. `src/utils/date.ts`는 타임존 영향을 피하려고 **Date 객체 대신 문자열끼리 비교/계산**합니다. 이 관례를 깨지 마세요.
- `time`은 `"09:45 ~ 11:20"` 같은 문자열이며 한쪽만 있어도(`"22:30 ~"`) 됩니다. 자정을 넘긴 일정은 `"24:10"`처럼 24~29시 표기가 허용됩니다(`check-data.mjs`의 `TIME` 정규식).
- 금액은 `{ amount, currency }`. 원화 환산율은 `src/utils/currency.ts`의 `EXCHANGE_RATE_TO_KRW`에 **더미 값으로 하드코딩**되어 있습니다.
- 한 여행이 여러 나라에 걸치면 `country`/`city`를 `"일본 · 미국"` / `"도쿄 · 호놀룰루 · 도쿄"` 처럼 `·`로 적습니다. `src/utils/countries.ts`의 `splitCountries`가 나눠서 국가별 통계를 내고, `groupByCountry`는 나라 수와 (중복 제거한) 도시 수가 짝이 맞을 때만 짝지어 매핑합니다.
- 통계(`computeDashboardStats`)는 **다녀온 여행만** 세도록 설계되어 있어 `partitionTrips().past`를 넘겨야 합니다.

### 데이터 추가·수정 방법

1. `src/data/trips.data.json`의 배열에 `Trip` 객체를 추가/수정하면 대시보드·상세 페이지에 자동 반영됩니다. (다른 파일은 손댈 필요 없음)
2. Day 배너 이미지는 `src/assets`에 넣고 `src/data/dayImages.ts`의 `DAY_IMAGES`에 키를 추가한 뒤, `day.image`에 그 키를 씁니다. 등록되지 않은 키는 `check:data`에서 오류입니다.
3. 새 국가는 `src/utils/countries.ts`의 `COUNTRY_FLAG`에, 새 통화는 `trip.ts` / `currency.ts` / `check-data.mjs` 세 곳에 추가합니다.
4. 마지막에 `npm run check:data`.

### 엑셀 → JSON 반영 (신혼여행 작업의 기본 흐름)

사용자는 **엑셀로 신혼여행 계획을 짜고 `excel/` 폴더에 넣습니다.** "엑셀 반영해줘" 라고 하면:

1. `npm run read:excel` 로 시트를 읽습니다. (`scripts/read-excel.mjs` — 외부 패키지 없이 xlsx를 직접 파싱.
   `--json` 플래그로 JSON 출력, 인자로 특정 파일 지정 가능. 구버전 `.xls` 는 읽지 못함)
2. JSON에 반영하고 `npm run check:data` 로 검증합니다.
3. 무엇을 바꿨는지(변경 / 추가 / 삭제) 사후 보고합니다. **반영 전에 허락을 구하지 않습니다.**

반영 규칙:

- **엑셀이 100% 원본(source of truth)입니다.** 엑셀과 JSON이 다르면 무조건 엑셀을 따릅니다.
- **엑셀에 없고 JSON에만 있는 항목은 되묻지 말고 삭제합니다.** 일정이 통째로 바뀌었어도 그대로 반영합니다.
  (사용자가 이미 엑셀에서 결정을 내린 것이므로, 다시 확인받는 것은 불필요한 되묻기입니다)
- 칼럼 이름·순서는 고정이 아닙니다. 엑셀 구조가 바뀌어도 내용을 보고 `ScheduleItem` 필드에 맞춰 매핑합니다.
- 엑셀에 시간만 있고 `항목`/`내용`이 비어 있으면 `title: "미정"` 로 넣어 시간대를 지킵니다.
  `항목`은 비었고 `내용`만 있으면 `내용`을 `title` 로 올립니다 (`title` 은 필수 필드).
- `items[].id`는 기존 항목이면 **그대로 유지**하고(불필요한 diff 방지), 새 항목만 `i8-1` 같은 규칙으로 추가합니다.
- 통화 칸이 비어 있으면 금액 없는 항목으로 둡니다. 임의로 통화를 추측해 넣지 않습니다.
- 환율은 **사이트 코드(`src/utils/currency.ts`)의 값을 기준으로 유지**합니다.
  엑셀 시트에 적힌 환율(JPY 8.7 / USD 1400 등)과 달라도 코드를 고치지 않습니다.
- 반영 후 검산: 통화별 합계가 엑셀 `합계[...]` 행과 맞는지 확인하면 누락을 잡을 수 있습니다.
- 엑셀 양식 안내는 `excel/README.md` 에 있습니다.
- 예외: 사용자가 대화에서 **엑셀과 다르게** 직접 지시한 것(예: "하와이 도쿄패스권은 삭제")은 그 지시를 따릅니다.
  이때 엑셀에는 아직 남아 있을 수 있으니, 다음 반영 때 되살아나지 않도록 사용자에게 엑셀도 수정하라고 알려줍니다.

### UI 관례

- Tailwind CSS v4, `@tailwindcss/vite` 플러그인 방식이라 `tailwind.config.js`가 없습니다. 테마 토큰(색·폰트·본문 글자 크기 단계)은 `src/index.css`의 `@theme` 블록에 있습니다.
- `trip.themeColor`는 `blush | peach | mint | sky | lavender`로, `index.css`의 `--color-*` 토큰과 1:1 대응합니다.
- 손글씨 느낌 폰트(Jua/Gaegu) 때문에 본문 `--text-*` 단계를 한 칸씩 키워둔 상태입니다. 글자 크기를 조정할 때 이 의도를 고려하세요.
- `TripDetail.tsx`는 데이터가 비면 컬럼을 접습니다(기억으로 복원한 옛 여행은 시간/금액이 없음). 그리드 컬럼 수가 `hasTime` / `hasItemCost`에 따라 달라지는 구조라, 레이아웃을 수정할 때 두 분기를 모두 확인해야 합니다.
- 주석과 UI 문구는 한국어입니다. 코드를 추가할 때 같은 톤을 유지하세요.

---

# 신혼여행 계획 프로젝트 지침

## 1. 여행 개요 (고정값)
- 신혼여행 기간: 2027년 1월 16일 ~ 1월 28일 (13일)
- 구성: 도쿄 3박 4일 + 하와이 5박 6일 + 도쿄 3박 4일
  · 도쿄 1차: 1/16 ~ 1/19
  · 하와이: 1/19 ~ 1/24
  · 도쿄 2차: 1/24(25) ~ 1/28
- 하와이 → 도쿄 이동은 날짜변경선 때문에 도착일이 1/25가 된다. 날짜 계산 시 항상 반영한다.
- 인원은 2명(신혼부부)이다.
- 해당 여행 데이터는 `trips.data.json`의 `honeymoon-2027-01` 항목이다.

## 2. 작업 방식
- **엑셀 작성은 사용자가 한다.** 사용자가 `excel/` 폴더에 엑셀을 넣으면,
  Claude Code가 그걸 읽어서 `trips.data.json` 에 반영한다 (위 "엑셀 → JSON 반영" 참고).
  계획을 짜는 판단(무엇을 넣고 뺄지)은 Claude가 돕고, 조사·예약은 사용자가 한다.
- Claude가 돕는 것: 무엇을 할지 / 무엇을 안 할지 선택 도움, 최적 동선 제안, 예상 비용 계산, 현지 정보 확인
- 사용자는 Google, 네이버, 지도 등으로 직접 조사하고 예약한다. Claude는 그 결정을 돕는다.
- 현재 작업 범위:
  1) 하와이 계획을 처음부터 새로 짠다.
  2) 도쿄 남은 일정(1차, 2차 중 미완성 부분)을 채운다.

## 3. 일정 제안 방식
- 하루 일정은 시간 순서로 간단히 제안하고, 이동 시간과 예상 비용을 함께 적는다.
- 후보가 여러 개면 비교해서 추천안과 이유를 알려주고, "뺄 만한 것"도 함께 말해준다.

## 4. 동선 및 정보 원칙
- 시간대별 이동 시간, 환승, 도보 거리를 현실적으로 계산해서 무리 없는 동선으로 짠다.
- 영업시간, 휴무일, 예약 필요 여부, 입장료, 교통패스 요금처럼 바뀔 수 있는 정보는 반드시 검색해서 확인한다. 검색으로 확인하지 못한 내용은 "확인 필요"로 표시한다.
- 확실하지 않은 내용은 추측하지 않고 불확실하다고 말한다.
- 1월 겨울 시즌임을 고려한다. 도쿄는 0~10도, 하와이는 20~26도이고, 일출 일몰 시간, 연말연시 휴무와 혼잡, 하와이 우기 가능성도 체크한다.
- 금액은 현지통화로 적고, 필요하면 원화 환산도 함께 안내한다.

## 5. 답변 방식
- 한국어로, 쉽고 상세하게 설명한다.
- 큰 작업은 한 번에 끝내지 않고 구간별(도쿄 1차 → 하와이 → 도쿄 2차)로 나눠서 중간 확인을 받는다.
- Claude가 **새로 제안**하는 일정 중 판이 크게 바뀌는 것은 먼저 묻는다.
  단, **엑셀에 이미 반영된 변경은 묻지 않는다** (위 "엑셀 → JSON 반영" 규칙이 우선).
- 정보를 가져온 출처는 함께 알려준다.
- 비교나 비용은 표로, 설명은 쉬운 글로 정리한다.
