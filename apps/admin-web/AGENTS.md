# admin-web 가이드

관리자 화면(`apps/admin-web`) 디자인·구조 규칙이다. 루트 `AGENTS.md`와 함께 따른다.

## 구조

- 로그인 뒤 화면은 `components/layout/AdminLayout.tsx`(왼쪽 사이드바 + 본문)가 감싼다. 메뉴는 홈 / 회원 / 경기 / 세션 / 평점이고 라우트는 `/`, `/members`, `/matches`, `/sessions`, `/ratings`다. 모르는 경로는 `/`로 보낸다.
- 화면은 메뉴별 폴더 `src/pages/<메뉴>/`(`home`·`members`·`matches`·`sessions`·`ratings`)에 두고, 진입 파일은 `<Name>Page.tsx`(기본 export)다. 화면 전용 컴포넌트·계산은 같은 폴더에 둔다. 로그인 화면은 `src/pages/Login.tsx`, 로그인 상태는 `src/context/AuthContext.tsx`다.
- 공통 UI는 `src/components/ui/`, 레이아웃은 `src/components/layout/`에 둔다. 웹(`apps/web`)의 `components/ui`는 모바일 전제라 가져오지 않고, 토큰 값만 맞춘 어드민 전용 컴포넌트를 쓴다.
- 다른 화면으로 보내는 링크는 `lib/adminRoutes.ts`의 `membersPath`·`matchesPath`·`sessionsPath`·`ratingsPath`로 만들고, 받는 화면은 `parse*Params`로 읽는다. 쿼리 키를 직접 쓰지 않는다.
- 날짜·시각·평점 표시는 `lib/format.ts`(KST 기준)를 쓴다.
- 회원 표는 상세 패널(400px)이 열려도 가로 스크롤이 없게 열을 늘리지 않는다. 마지막 열은 최근 접속(앱에 마지막으로 들어온 시각, 로그인할 수 없으면 그 이유)이고, 첫 비밀번호 변경 전 여부는 필터 칩과 상세 패널 계정 줄에서 본다.
- 세션 종류 이름·색(정기 블루 채움, 회원 세션 흰 바탕 블루 테두리, 대회 `pk-ink` 채움)은 `pages/sessions/sessionKind.ts`에서만 정한다. 세션 만들기·수정(`SessionFormDialog`)에서 종류를 고른다.
- 대회 세션의 최종 순위 방식(관리자 입력 / 평점 상승) 이름·순서도 `sessionKind.ts`에서만 정한다.
  - `SessionFormDialog`는 종류가 대회일 때만 "종류" 아래에 "순위 방식"을 고른다. 만들기 기본은 관리자 입력이고 대회만 `placementMethod`를 보낸다.
  - 수정은 방식이 바뀌었을 때만 `placementMethod`를 보낸다(같은 값을 보내면 서버가 관리자 정정을 푼다).
  - 대회 세션 패널(`UpcomingSessionPanel`·`PastSessionPanel`)에 지금 방식을 보인다.
- 회원 세션 정원은 `SessionFormDialog`에서 종류가 회원 세션일 때만 "정원 (선택)" 숫자 칸(4~20, 비우면 제한 없음)으로 정한다. 수정은 바뀌었을 때만 `capacity`를 보낸다. 오늘·미래 세션 패널은 참여자 수를 "참여자 N/M"으로, 지난 세션 패널은 참여자 줄 부가 문구 "정원 M명"으로 보인다.
- 세션 화면은 달력 하나다. 정기 쉬는 날을 따로 보이는 카드는 없다.
  - 쉬는 날은 달력 칸 안에 "정기 쉬는 날"(관리자 지정, `canceled`)·"공휴일"로 보이고, 같은 날 다른 세션이 있어도 함께 보인다.
  - 오늘·미래 날짜 칸을 누르면(세션이 있어도) 그 날짜로 세션 만들기가 열리고, 칸 안 세션 알약을 누르면 그 세션 패널이 열린다.
  - 오늘·미래 칸을 우클릭하면 `CalendarDayMenu`가 뜬다. 첫 항목은 "세션 만들기…", 두 번째는 그날 정기 쉬는 날 동작(`regularSkipDay.ts`의 `getRegularSkipDayAction`)이다. 지난 날짜는 메뉴가 없다.
  - 두 번째 항목: 자동 정기 세션이 있으면 "정기 쉬는 날로 지정…"(확인 대화상자, 경기가 있으면 비활성), 정기 쉬는 날이면 "정기 쉬는 날 해제", 세션 없는 월·목이면 "정기 쉬는 날로 지정". 공휴일·직접 만든 정기만 있는 날 등은 없다.
  - 우클릭은 발견성이 낮고 키보드로 쓰기 어려워 같은 동작을 화면에도 둔다.
    - 자동 정기 세션 패널은 삭제 대신 "정기 쉬는 날로 지정" 구획이고, 수정 버튼은 "이름·장소 수정"(종류 변경 없음)이다.
    - 세션 만들기 대화상자는 고른 날이 세션 없는 월·목이면 왼쪽 아래 ghost 버튼 "정기 쉬는 날로 지정"이 있다(28일 자동 생성 범위 밖 날짜를 미리 쉬게 할 때).
- 대회 세션 상세 패널에는 "대진" 칸이 있다.
  - 라운드별로 예정·진행 중·끝난 경기를 보이고, 라운드와 두 팀(세션 참여자 중)을 골라 예정 경기를 만든다(`POST /api/admin/match-sessions/:sessionId/bracket-matches`). 끝난 세션에서는 만들지 않는다.
  - 대진 경기 삭제는 경기 삭제(`DELETE /api/admin/matches/:matchId`)를 쓴다.
  - 오늘·미래 대회 세션 패널(`UpcomingSessionPanel`)의 `TournamentBracketSection`이 맡는다. 예정 경기만 지우고, 만들기는 `AddBracketMatchDialog`(점수 칸 없는 `MatchLineupEditor`, 후보는 세션 참여자)다.
- 끝난 대회 세션 상세 패널에는 "최종 순위" 칸이 있다.
  - 1~3위마다 그 대회 참여자 중 1명 이상을 `PlayerPicker`로 고른다(개인·2인·4인 팀 모두). 한 사람은 한 순위에만 넣는다.
  - 저장은 통째로 바꾸는 `PUT /api/admin/match-sessions/:sessionId/placements`이고, 고른 순서가 저장되어 첫 사람이 대표다.
  - 지난 대회 세션 패널(`PastSessionPanel`)의 `TournamentPlacementsSection`이 맡고, 초기값은 세션 상세(`MatchSessionDetail.placements`)에서 읽는다.
  - 평점 상승 방식이고 정정이 없으면(`placementsOverridden` false) "평점 상승 순위로 정했어요"를 안내하고 칸은 서버가 정한 자동 순위로 채운다. 고쳐 저장하면 관리자가 고친 순위가 된다.
  - 평점 상승 방식이고 정정이 있으면 "관리자가 고친 순위예요"와 "평점 상승 순위로 되돌리기" 버튼이 있다. 버튼은 `PATCH /api/admin/match-sessions/:sessionId` `{ placementMethod: "rating_rise" }` 뒤 세션 상세를 다시 읽는다.
- 경기 화면의 평점 반영 여부는 "반영 / 미반영" `RatingReflectionControl`(`SegmentedControl`)로 고른다.
  - 경기 정정 패널(`MatchCorrectionPanel`)은 지금 값을 보이고 바꿀 수 있다. 수정 뒤 팀에 게스트가 있으면 미반영 고정(비활성)과 "게스트가 낀 경기는 미반영이에요." 안내다.
  - 반영 여부만 바꿔도 저장되고, "바뀌는 내용"의 "평점 반영: 전 → 후"와 완료 경기 재계산 안내로 알린다. 확인 대화상자는 없다.
  - 저장 본문의 `ratingExcluded`는 고른 값이 지금 값과 다르거나 생략하면 서버 수정 규칙이 다른 값으로 정할 때만 싣는다.
  - 경기 넣기(`AddMatchDialog`)·시트 일괄 등록(`SheetImportDialog`)은 기본 반영이고, 미반영이면 `ratingExcluded: true`를 보낸다. 게스트가 낀 경기는 미반영이라는 안내를 둔다.
  - 대진 예정 경기 만들기(`AddBracketMatchDialog`)는 대회라 반영 고정이어서 고르는 칸이 없다.
- API는 `src/api/`의 도메인별 클라이언트 함수(`players`·`matches`·`sessions`·`ratings`, 공통 처리 `client.ts`)로 부른다. 화면에서 `apiFetch`(`lib/api.ts`)·`fetch`를 직접 부르지 않는다.

## 디자인 규칙

- PC 전용(폭 1280px 이상)이다. 폰 레이아웃을 만들지 않는다.
- 색·둥글기·글자 크기는 `src/index.css`의 `pk-*` 토큰만 쓴다(값은 `apps/web/src/index.css`와 같다). raw Tailwind 팔레트 색(`gray-*`·`slate-*`·`blue-*` 등)과 하드코딩 색을 쓰지 않는다. 토큰을 추가하면 `components/ui/cx.ts` 목록도 고친다. HeroUI를 쓰지 않는다.
- 둥글기는 12(`rounded-pk-sm`) / 20(`rounded-pk-lg`) / 999(`rounded-full`)만 쓴다. 예외로 둥근 틀 안쪽에 여백을 두고 끼운 칸(`SegmentedControl` 선택 칸 9px)은 바깥 둥글기에서 여백을 뺀 값을 쓴다.
- 글자 크기는 `text-pk-12/13/15/17/22/26`만 쓴다.
- 글꼴은 본문 Pretendard, 숫자 Barlow Condensed(`font-num`)다. `font-num`은 28px 이상 큰 숫자(홈 요약 숫자, 평점 타일 등)에만 쓰고, 표 숫자는 15px `tabular-nums`다.
- 화면은 목록 + 오른쪽 상세 패널(`ListWithPanel`·`DetailPanel`) 구조다. 표 안에 입력창을 두지 않는다. 아무것도 고르지 않으면 패널을 닫고 목록이 전체 폭이 된다. 고른 줄은 `pk-primary-soft` 바탕이다.
- 버튼(`Button`)은 블루만 쓴다. 높이 40px, 12px 둥글기, 13px 굵은 글자.
  - 기본 `primary`(블루 채움), 보조 `soft`(`pk-primary-soft` 바탕), 위험 작업 `outline`(흰 바탕·`pk-primary-line` 테두리), 덜 중요한 동작 `ghost`.
  - 위험 작업은 outline 버튼 → `ConfirmDialog`의 블루 채움 버튼으로 실행한다. 빨강 버튼은 쓰지 않는다.
- 상태 칩(`Chip`)은 회색(`pk-divider` 바탕·`pk-sub` 글자)이다. 블루 바탕은 누를 수 있는 것에만 쓴다.
- 입력칸(`TextInput`·`SearchField`)은 높이 40px, 테두리 없음, `pk-bg` 바탕, 15px 글자다. 회원 고르기는 `PlayerPicker`를 쓴다.
- 세그먼트(`SegmentedControl`)는 `pk-neutral` 바탕 3px 안쪽, 선택 칸 흰 바탕·`pk-ink` 글자다. 켜고 끄는 필터는 `ToggleChip`(흰 알약, 켜지면 블루 계열)이다.
- 표: 머리 12px 600 `pk-sub`(정렬은 `SortHeader`), 칸 패딩 12px, 본문 15px, 줄 사이 `pk-divider` 1px 선.
- 카드(`Card`): 흰 바탕, 20px 둥글기, 테두리 없음, 패딩 20px. 카드 제목 17px 700. 페이지 제목은 `PageHeader`(26px)다.
- 상승은 `pk-up`, 하락은 `pk-down`(`RatingDelta`)이다. 평점 없음은 "–"(`formatRating`)이며 NR 글자를 쓰지 않는다.
- 아바타(`PlayerAvatar`)는 아이디 첫 글자 대문자, 흰 글자, 블루 계열 원이다.
- 용어는 앱과 같다: 평점(레이팅 아님)·경기(매치 아님)·아이디(Username 아님)·남/여·신뢰도(Confidence 아님).
- 결과 알림은 하단 토스트(`useToast().showToast`), 입력 오류(4xx)는 패널·대화상자 안 문구(`InlineError`)다.
- 대화상자는 `Dialog`·`ConfirmDialog`를 쓴다(포커스 가둠, Esc·바깥 클릭으로 닫힘, `ConfirmDialog`는 진행 중 잠금과 오류 표시).
