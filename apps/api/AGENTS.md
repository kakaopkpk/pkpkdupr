# apps/api API 계약

루트 `AGENTS.md`의 아키텍처·도메인 규칙과 함께 따릅니다. API 경로·요청·응답·상태 코드를 바꾸면 이 문서의 해당 엔드포인트 항목을 같은 PR에서 고칩니다. 엔드포인트 하나를 항목 하나로 쓰고, 조건·예외는 하위 항목으로 나눕니다.

## 코드 구성

- `src/index.ts`는 앱 생성, 공통 미들웨어(cors·json·`sensitiveResponseHeaders`·데이터 변경 신호), `GET /api/health`·`GET /api/ping`, 라우터 장착, `export { app }`, Node 기동(`recalculateDevMockRatings`·`startServer`)만 둔다.
- 라우트는 경로 접두사별 도메인 라우터 `src/routes/*.ts`(관리자는 `src/routes/admin/*.ts`)에 두고, 새 라우트는 그 경로 접두사를 맡은 라우터에 추가한다.
  - 파일과 경로 접두사가 대응한다: `me.ts` `/api/me`, `players.ts` `/api/players`, `matches.ts` `/api/matches`(`/api/special-match-preview` 포함), `matchSessions.ts` `/api/match-sessions`, `cron.ts` `/api/cron`.
  - 관리자 라우터는 `/api/admin/` 아래를 도메인별로 나눈다: `admin/players.ts` 회원·평점(`/api/admin/players`·`register`·`player-*-logs`·`ratings`), `admin/matches.ts` 경기(`/api/admin/matches`·`match-*-logs`·`diagnostics`), `admin/matchSessions.ts` 세션(`/api/admin/match-sessions`·`regular-session-skips`).
  - 예외로 랭킹·세션 리포트·기록·소식·일정·업적 보유자 조회(RankingService 계열 읽기 전용)는 `rankings.ts`, 세션 칭찬(`/api/match-sessions/:sessionId/praise`·`/api/me/session-praises/pending`)은 `sessionPraise.ts`에 모은다.
  - 한 라우터만 쓰는 헬퍼는 그 라우터 파일에 둔다.
- 여러 라우터가 쓰는 요청 처리 헬퍼는 `src/http/`, 서비스 인스턴스와 세션 상세 조립은 `src/appContext.ts`에 둔다.
- 라우터는 `export const <이름>Router: express.Router`로 내보내고 `index.ts`에서 접두사 없이 `app.use(<이름>Router)`로 장착한다.
  - 라우트 경로는 `/api/...` 전체 경로로 쓴다.
  - 같은 메서드에서 고정 경로(`/api/matches/in-progress`)를 `:param` 경로(`/api/matches/:matchId`)보다 먼저 등록한다.

## 상태

- `GET /api/health`
- `GET /api/ping`

## 예약 작업

- `POST /api/cron/regular-sessions`
  - 헤더 `x-cron-secret`을 함수 secret `CRON_SECRET`과 비교한다. 없거나 틀리면 401, `CRON_SECRET` 미설정이면 503.
  - 응답은 `RegularSessionsCronResponse`이고, 응답 전에 다가오는 세션 전부의 구글 캘린더 일정을 다시 쓴다.
  - Supabase Cron 작업 `regular-sessions`가 매일 KST 04:00에 부른다.

## 인증·프로필

- 로그인과 비밀번호 변경은 클라이언트가 Supabase Auth로 직접 합니다.
- `GET /api/me`
  - 웹·어드민이 앱을 열거나 앱으로 돌아올 때 부르므로, 마지막 기록에서 5분이 지났으면 앱 진입 시각 `players.last_active_at`을 갱신한다. 기록은 응답을 기다리게 하지 않고, 실패해도 응답은 그대로다
  - 회원 응답에 규칙 안내 완독 시각 `rulesGuideCompletedAt`(읽지 않았으면 null)이 있다. 웹이 완독 재전송 여부를 정한다.
    - 공개 `Player` 필드라 회원 목록·프로필 등 다른 회원 응답에도 실린다(업적 모범생을 받은 시각과 같은 값이라 숨기지 않는다).
- `POST /api/me/password-changed`: 첫 로그인 비밀번호 변경 완료
- 규칙 안내 완독 `POST /api/me/rules-guide/complete`: 204(업적 모범생)
  - `players.rules_guide_completed_at`이 비어 있을 때만 지금 시각으로 쓰므로 여러 번 불러도 처음 시각이 남는다(멱등).
  - 게스트도 남긴다(업적은 받지 않고, 정회원 승급 뒤 받은 것으로 보인다).
- `PATCH /api/me/profile`
- avatar API

## 플레이어

- `GET /api/players`: active만
- 프로필 요약 `GET /api/players/:playerId/profile-summary`
  - 회원 정보 `player`(비활성 회원 포함, 없는 회원 404)
  - 승패·평점 변화·최근 7일 경기 수와 그 승패(`last7DaysWins`·`last7DaysLosses`)
  - 파트너 궁합(같은 팀 3경기 이상)
  - 천적(맞대결 3경기 이상·진 비율 50% 이상, 둘 다 조건에 맞는 회원 전부)
  - 요청자 기준 분류별 상대 전적과 그 경기들에서 바뀐 요청자 평점 합 `headToHead[분류].ratingDelta`
  - 업적 진행 상태 `achievements`(아래 "업적")
  - 지금 연승 수 `winStreak`(아래 "랭킹"과 같은 규칙)
  - 분류별 시즌 최고 평점 `peakRating`(`buildPeakRating`)
    - 시즌 구분이 아직 없어 시즌 1 = 전체 기록이다.
    - 그 분류 평점이 바뀐 평점 변경 로그(`delta[분류] ≠ 0`)의 `nextRating`과 지금 평점 중 최댓값이고, 지금 평점이 없는 분류는 null이다.

## 경기

- `GET /api/matches`: `playerId`와 함께 `category=singles|doubles`로 분류 필터, 대진 예정 경기(`scheduled`) 제외
  - `playerId`가 있으면 경기마다 그 회원의 평점 변경 로그 `ratingChanges`(없으면 빈 배열)를 붙인다. 프로필 요약 `matches`도 같다. 웹 한 사람의 경기 목록이 경기별 평점 변화로 쓴다.
- 경기 목록 정렬: `GET /api/matches`·세션 경기 목록은 기록 시각(`getMatchRecordedAt`, 완료 경기는 점수를 입력한 `completedAt`, 그 밖은 `matchStartsAt`) 최신순
- 경기 기록 `POST /api/matches`
  - 이긴 팀 점수가 11점(`MATCH_WIN_MIN_SCORE`) 미만이면 400 "이긴 팀 점수는 11점 이상이어야 해요."다(`isMatchScoreBelowWinMinimum`). 요청자가 관리자여도 같다.
    - 11점 이상이면 11점제 밖 점수(11:10, 21:15 등)도 받는다. 저장 전 확인은 웹이 한다(`isStandardMatchScore`).
  - 선택 `rated?: boolean`으로 평점 반영 여부를 고른다. 생략·null은 false, boolean이 아니면 400이다.
    - 저장값은 루트 `AGENTS.md` "경기별 평점 반영 여부" 규칙(게스트 미반영, 대회·정기 20시 이후 반영 고정)으로 정하고, 정기 20시 판정은 기록 시각이다.
  - 저장 전에 특수 매치를 판정해 `specialMatch`에 저장한다(루트 `AGENTS.md` "특수 매치", 판정 실패면 null).
  - 평점 반영 뒤 `settleSpecialMatchForSavedMatch`로 결과를 정해 응답 `specialMatch.outcome`에 담고, 업적은 그 뒤 계산한다(리벤지 업적이 결과를 읽음).
  - 응답 `specialMatchCelebration`은 수정 `PUT`과 같은 규칙이다(결과가 처음 `rival_overtaken`·`streak_stopped`·`champions_won`·`challenge_success`로 정해졌을 때만).
  - 중복 방지: 같은 요청자(`creatorPlayerId`)·같은 팀(팀별 선수 집합, 팀 순서·팀 안 순서 무관)·같은 점수(팀별 점수 대응)인 `player_created` 완료 경기가 서버 시각으로 최근 60초(`RECORDED_MATCH_DUPLICATE_WINDOW_SECONDS`) 안에 만들어져 있으면 새로 저장하지 않고 그 경기로 응답한다.
    - 응답은 새 기록과 같은 201 `RecordedMatchResponse`이고, 평점 반영·특수 매치 결과·업적 단계를 그 경기로 그대로 거친다(이미 반영된 평점은 다시 반영하지 않고, 이미 정해진 특수 매치 결과는 큰 연출을 싣지 않는다).
    - 확인과 저장은 한 트랜잭션에서 요청자 단위 advisory 트랜잭션 잠금으로 직렬화해, 같은 요청이 동시에 와도 하나만 만든다(`db.matches.createRecordedMatch`).
    - 60초가 지났거나 요청자·팀·점수 중 하나라도 다르면 새로 만든다.
    - 세션·장소는 비교하지 않는다. 그사이 세션이 바뀌었어도 이미 만든 경기(원래 세션)로 응답한다.
- 특수 매치 미리보기 `GET /api/special-match-preview?teamA=&teamB=&type=&sessionId=&rated=`: 응답 `SpecialMatchPreviewResponse`
  - `teamA`·`teamB`는 쉼표로 나눈 선수 id다. 팀 구성 검증은 기록과 같아 맞지 않으면 400이다.
  - 기록·시작과 같은 판정(`judgeSpecialMatch`)을 저장 없이 돌려준다(`outcome` null). 판정 실패면 `specialMatch` null로 200이다.
  - 리벤지 범위 세션은 시작(`resolveSessionForStartedMatch`)과 같은 규칙이지만 정기 세션을 만들지 않는다. 정기 시간대인데 오늘 정기 세션이 없으면 볼 경기가 없다.
  - `rated`는 `true`만 반영으로 보고 생략·그 밖의 값은 false다(400 없음). 리벤지 범위로 찾은 세션 종류(못 찾으면 세션 없음)와 지금 시각으로 기록과 같은 고정 규칙을 적용해 반영 여부를 정하고, 미반영이면 라이벌전·도전 매치가 아니다.
  - GET이라 데이터 변경 신호를 보내지 않는다.
- 수정 `PUT /api/matches/:matchId`
  - 관리자는 24시간 검사 없이 고친다.
  - 요청의 `rated`는 읽지 않는다. 회원은 반영 여부를 바꿀 수 없다.
    - 이미 completed인 경기는 반영 여부를 유지하고, 참가자 변경으로 게스트가 새로 들어오면 미반영이 된다.
    - 진행 중·대진 경기 첫 점수는 저장값에 고정 규칙(게스트 미반영, 대회·정기 세션 `matchStartsAt` 20시 이후 반영)을 다시 적용한다(`resolveRatingExcludedAfterEdit`, 관리자가 같은 요청에서 세션·시각을 바꾸면 바꾼 값).
  - 회원이 넣는 점수(진행 중 경기 첫 점수·수정)는 기록과 같이 이긴 팀 11점 미만이면 400이다. 관리자 정정은 11점 미만도 받는다(옛 경기에 그런 점수가 있다).
    - 저장된 점수가 11점 미만인 경기를 회원이 점수는 그대로 두고 다른 항목만 고쳐도 400이다. 점수를 함께 고치거나 관리자가 정정한다.
  - 관리자 전용 `sessionId`(문자열이면 그 세션으로 옮기고 null이면 세션에서 뺌)·`matchStartsAt`(완료 경기면 `completedAt`도 같은 만큼 옮김)으로 세션·경기 시각을 바꾼다. 회원이 이 둘을 보내면 403.
  - 관리자 전용 `ratingExcluded?: boolean`(true=미반영)을 보내면 그 값을 저장한다. 회원이 보내면 403 "평점 반영 여부는 관리자만 바꿀 수 있어요.", boolean이 아니면 400.
    - 고정 규칙(대회·정기 세션 20시 이후 반영)과 `resolveRatingExcludedAfterEdit`보다 우선한다. 생략하면 위 수정 규칙대로다.
    - 수정 뒤 팀에 게스트가 있는데 false면 400 "게스트가 낀 경기는 평점에 반영할 수 없어요."다.
    - completed 경기면 다른 수정과 같이 전체 재계산하고 특수 매치 결과를 다시 정한다.
  - 없는 경기면 404 "매치를 찾을 수 없습니다.".
  - 조회 전 정리(`cleanupExpired`) 뒤에도 행이 남은 만료 진행 중 경기(라운드·점수 없는 created, 시작 2시간 지남)면 404 `EXPIRED_IN_PROGRESS_MATCH_MESSAGE`("시작한 지 2시간이 지나 사라진 경기예요").
    - 정리가 행을 지운 뒤에는 구분할 수 없어 위 404 문구다. 웹 점수 입력 시트는 불러온 경기로 만료를 판정해 같은 문구를 보인다.
  - 선택적 `expectedUpdatedAt`이 서버 `updatedAt`과 다르면 409.
  - 대진 예정 경기(`scheduled`)에 점수를 넣으면 진행 중 경기 첫 점수와 같은 규칙으로 completed가 되고, 수정 기록(`match_edit_logs`)은 남기지 않는다.
  - 대진 예정 경기에 바로 점수를 넣는 것은 관리자만 한다. 회원이면 409, `POST /api/matches/:matchId/start`로 시작한 뒤 넣는다.
  - 이미 completed인 경기를 고치면 같은 트랜잭션에서 수정 전·후 스냅샷을 `match_edit_logs`에 남긴다(관리자 수정 포함). 진행 중 경기의 첫 점수 입력과 종류·이름·장소·팀·점수·세션·경기 시각·평점 반영 여부가 그대로인 저장(팀 안 선수 순서만 바뀐 저장 포함, `getMatchEditFields`)은 남기지 않는다.
  - 특수 매치(`specialMatch`)는 처음 completed가 되거나(첫 점수·관리자 정정) completed 경기를 고칠 때마다(승패가 같아도) 평점 반영·재계산 뒤 `SpecialMatchService.settleSpecialMatch`로 `outcome`을 정해 저장한다(`updated_at`은 그대로). 규칙은 루트 `AGENTS.md` "특수 매치".
    - 평점 잠금 밖에서 반영 직후 랭킹을 다시 읽어 정한다. 판정이 실패해도 응답은 200이고 결과는 그대로 둔다.
    - 결과가 null로 남은 completed 경기도 다음 수정 때 채운다(승패가 안 갈리면 그대로 null). 바뀐 결과는 저장하되 큰 연출은 결과가 처음 정해질 때만 싣는다.
    - 팀별 선수 구성이 바뀌는 저장은 `specialMatch`를 null로 지운다(팀 안 순서만 바뀌면 그대로).
  - 응답 `RecordedMatchResponse.specialMatchCelebration`은 결과가 이번 저장으로 처음 `rival_overtaken`·`streak_stopped`·`champions_won`·`challenge_success`로 정해졌을 때만 큰 연출 데이터(`SpecialMatchCelebration`)이고, 그 밖은 null이다. 기록한 회원이 이긴 팀인지와 상관없이 싣는다.
- 삭제 `DELETE /api/matches/:matchId`
  - `isMatchRecordDeletable`, 이미 지워졌으면 404.
  - 선택적 `expectedUpdatedAt`이 서버 `updatedAt`과 다르면 409.
- 경기 상세 `GET /api/matches/:matchId`: 응답 `MatchDetailResponse`(경기·`ratingChanges`·이 경기로 받은 업적 `achievements`, 아래 "업적")
- 경기 응답(상세·세션 경기 목록 등)의 `session`은 `id`·`name`·`date`·`location`에 더해 `kind`·`startTime`·`endTime`(위 세션 응답과 같은 값)을 담는다. 웹이 서버 start 검증과 같은 `isSessionOnToday`로 "경기 시작" 노출을 판정하는 데 쓴다.
- 세션과 상관없는 진행 중 경기 시작 `POST /api/matches/start`
  - 요청 `sessionId`가 오늘 회원 세션이면 그 세션, 아니면 기록과 같은 시간 규칙을 따른다.
  - 선수가 이미 진행 중 경기에 있으면 409 "<아이디>님이 다른 경기 중이에요".
  - 확인·생성은 advisory 잠금으로 직렬화한다.
  - 정해진 세션(없으면 같은 날)으로 특수 매치를 판정해 `specialMatch`에 저장한다(루트 `AGENTS.md` "특수 매치"). 한 판 더도 같고, 옛 요청의 `rematchOfMatchId`는 읽지 않는다.
  - 선택 `rated?: boolean`(생략·null은 false, boolean이 아니면 400)과 정해진 세션·시작 시각으로 반영 여부를 정해 진행 중 경기에 저장한다(루트 `AGENTS.md` "경기별 평점 반영 여부"). 한 판 더는 웹이 원래 경기의 반영 여부를 보낸다.
- 대진 예정 경기 시작 `POST /api/matches/:matchId/start`: 200 `Match`
  - 활성 회원 누구나. `status`를 created로, `matchStartsAt`을 시작 시각으로 바꾼다.
  - 시작한 회원은 저장하지 않는다. `creatorPlayerId`는 대진을 만든 관리자 그대로라 웹 경기 상세는 대진 경기에 "시작한 사람"을 보이지 않는다.
  - 경기 없음 404, 예정 경기가 아니면 409, 세션이 오늘 세션이 아니면 409.
  - 선수가 이미 진행 중 경기에 있으면 409 "<아이디>님이 다른 경기 중이에요".
  - `POST /api/matches/start`와 같은 advisory 잠금으로 직렬화한다.
- 진행 중 경기 전부 `GET /api/matches/in-progress`: 응답 `InProgressMatchesResponse`
  - `/api/matches/:matchId`보다 먼저 등록, 대진 예정 경기 제외.
  - `winStreaks`는 참가자 중 지금 연승(랭킹 `winStreak`과 같은 규칙)이 `WIN_STREAK_MIN` 이상인 정회원의 선수 id → 연승 수이고, 없으면 빈 객체다.
  - 연승은 완료 경기 결과만 읽어 센다. 못 읽으면 `winStreaks`만 빈 객체로 응답하고, 진행 중 경기가 없으면 읽지 않는다.
- 세션 조회 API

## 세션

- 오늘 세션 `GET /api/match-sessions/today`: 전날 시작해 자정을 넘긴 회원 세션도 끝나기 전까지 오늘 세션이다(`isSessionOnToday`).
  - `winStreaks`는 응답 세션 참여자 중 지금 연승(랭킹 `winStreak`과 같은 규칙)이 `WIN_STREAK_MIN` 이상인 정회원의 선수 id → 연승 수이고, 없으면 빈 객체다. 그 세션 완료 경기가 없어도 지난 세션부터 이어진 연승이 들어간다. 웹 진행 중 세션 연승이 쓴다.
  - 연승은 진행 중 경기 `winStreaks`와 같은 방식(`loadPlayerWinStreaks`)으로 센다. 못 읽으면 `winStreaks`만 빈 객체로 응답하고, 참여자가 없으면 읽지 않는다.
- 다가오는 세션 `GET /api/match-sessions/upcoming`
  - 끝나기 전(`getSessionEndsAt`, 종료 시각이 있으면 종료 1시간 뒤 자동 완료) 오늘·미래 세션, 날짜 키 오름차순·같은 날은 정기 세션 먼저.
  - 조회 때 공휴일·정기 쉬는 날을 건너뛴 다음 정기 회차를 find-or-create.
- 오늘 정기 세션 열기 `POST /api/match-sessions/regular/today`: 정기 요일 22시 전만, 오늘이 공휴일·정기 쉬는 날이면 409
- 회원 세션 생성 `POST /api/match-sessions`
  - `dateKey` 생략 시 오늘, 과거 날짜 400.
  - 시작·종료 시각 `startTime`·`endTime`("HH:MM" KST)은 함께 주거나 함께 생략한다. 형식 오류·두 시각이 같으면 400.
  - 종료 < 시작이면 다음 날 종료.
  - 오늘 세션의 시작 시각이 지금보다 이르면 400.
  - 세션 날짜는 시작 시각의 날짜이고 세션 시각(`date`)은 시작 시각과 상관없이 그날 00:00 KST라, 같은 날 같은 이름은 409.
  - 선택 `capacity`(정원, 4~20 정수, 생략·null은 제한 없음)가 그 밖의 값이면 400(루트 `AGENTS.md` "회원 세션 정원").
- 회원 세션 수정 `PATCH /api/match-sessions/:sessionId` `{ name?, location?, dateKey?, startTime?, endTime?, capacity? }`: 200 `MatchSessionDetail`
  - 생략한 필드는 그대로 둔다. 활성 정회원 누구나, 게스트 403(`GUEST_FORBIDDEN_MESSAGE`).
  - 없는 세션 404, id 형식 오류 400, 회원 세션이 아니면 409, 끝난 세션(`getSessionEndsAt` ≤ 지금)·완료한 세션이면 409(`isMatchSessionEditable`).
  - 날짜·시각은 관리자 수정과 같다(`resolveSessionScheduleUpdate`): 지난 날짜 400, 시각은 둘 다 보내거나 둘 다 생략(둘 다 null이면 시각 없음), 경기가 있으면 날짜 409, 날짜나 시작 시각이 바뀌고 오늘 세션 시작이 지금보다 이르면 400, 날짜·시각이 바뀌면 완료 시각을 지운다.
  - 이름·장소가 비었거나 30자를 넘으면 400, 같은 날 같은 이름 409, 정원이 4~20 정수·null이 아니면 400.
  - 정원을 지금 인원보다 작게 바꿔도 받는다. 구글 캘린더(`onSessionsChanged`)에 반영한다.
- 세션 응답의 `startTime`·`endTime`은 정기 세션이면 18:00~21:00, 시각 없이 만든 회원 세션이면 null
- 세션 응답의 `completedAt`은 회원이 세션을 완료한 시각이고, 완료 전이면 null
- 세션 응답의 `capacity`는 회원 세션 정원이고, 정원이 없거나 회원 세션이 아니면 null
- 세션 응답 `MatchSessionDetail`의 `lastRecommendedStart`는 그 세션에서 마지막으로 추천 매칭을 시작한 기록 `{ playerId, username, startedAt }`이다.
  - 시작한 적 없거나 시작한 회원이 비활성·삭제면 null. 시작한 회원은 세션 참여자가 아닐 수 있다.
  - `startedAt`은 그때 만든 경기의 `matchStartsAt`과 같은 시각(초 단위 저장)이다.
  - `match_sessions.last_recommended_at`·`last_recommended_by_player_id`에 덮어쓴다. 경기에는 추천 여부를 남기지 않는다.
  - 관리자 세션 응답 `ManagedMatchSession`에는 아이디 없이 `{ playerId, startedAt }`으로 실린다.
- 세션 완료 `POST /api/match-sessions/:sessionId/complete`: 200 `MatchSessionDetail`(대회 세션이면 `placements` 포함)
  - 활성 회원 누구나, 완료할 수 있는 시간(`isSessionCompletable`, 종료 10분 전~종료 1시간 뒤 자동 완료, 정기 20:50~22:00) 안의 완료 전 세션만 `completed_at`을 지금으로 쓴다.
  - 이미 완료된 세션이면 처음 완료 시각 그대로 200(동시에 눌러도 한 번만 쓴다).
  - 그 시간이 아니거나 시각 없는 회원·대회 세션이면 409, 없으면 404, id 형식 오류 400.
- 세션 응답 `MatchSessionDetail`(상세·일정·오늘·다가오는 세션·참여자 변경·완료·PUT placements)에는 대회 세션만 최종 순위 `placements`가 붙는다.
  - 1~3위 오름차순이다. 순위마다 선수와 대진 승패 `record`(`countTournamentUnitRecord`, 라운드 있는 완료 경기, 셀 경기가 없으면 null)다.
  - 관리자 입력 방식이거나 정정했으면(`placementsOverridden`) 저장한 순위다. 고른 순서의 선수(첫 선수가 대표, 비활성 회원 포함)이고 입력 전이면 빈 배열이다.
  - 평점 상승 방식이고 정정이 없으면 세션이 끝난 뒤(`getSessionEndsAt` ≤ 지금) `ratingRiseRanking` 앞 1~3위(1명 단위, `place` = `rank`), 끝나기 전이면 빈 배열이다(`resolveAutoTournamentPlacements`, 루트 `AGENTS.md` "대회 대진·순위").
  - 평점 상승 방식 대회 세션만 평점 상승 순위 `ratingRiseRanking`(`TournamentRatingRiseEntry[]`, rank 오름차순)이 붙고, 그 밖에는 생략한다. 완료 경기·대상이 없으면 빈 배열이다.
    - `ratingDelta`·`wins`는 세션 리포트 `players`의 같은 회원 값과 같고, `pointDiff`는 그 세션 완료 경기 득실점 합이다.
    - 랭킹 원천(전체 회원·평점 로그·완료 경기)을 읽어 계산한다. 관리자 입력 방식 세션만 있으면 읽지 않는다.
  - 대회 세션만 순위 방식 `placementMethod`(`manual`·`rating_rise`)와 관리자 정정 여부 `placementsOverridden`도 붙는다(세션 완료·PUT placements 응답 포함). 대회가 아닌 세션은 두 필드를 생략한다.
- 상세 `GET /api/match-sessions/:sessionId`
- 세션 경기 `GET /api/match-sessions/:sessionId/matches`: 대진 예정 경기(`scheduled`, `round` 포함)도 포함
  - 경기마다 요청한 회원의 평점 변경 로그 `ratingChanges`(없으면 빈 배열)를 붙인다. 웹 "내 경기" 보기가 경기별 내 평점 변화로 쓴다.
- 점수 없이 진행 중 경기 시작 `POST /api/match-sessions/:sessionId/matches`: `POST /api/matches/start`와 같은 처리, 오늘 세션만, 이미 진행 중인 선수 포함 시 409, 선수 자동 참여
  - 정해진 세션으로 특수 매치를 판정해 `specialMatch`에 저장한다(루트 `AGENTS.md` "특수 매치", 요청은 실패하지 않는다). 옛 요청의 `recommendedSpecialKind`는 읽지 않는다.
  - 선택 `rated?: boolean`은 `POST /api/matches/start`와 같다(생략·null은 false, boolean이 아니면 400, 고정 규칙 우선).
- 추천 매칭 시작 `POST /api/match-sessions/:sessionId/recommended-matches` `{ excludedPlayerIds?, rated? }`: 201 `StartRecommendedMatchesResponse`
  - `rated`(생략·null은 false, boolean이 아니면 400)를 이번에 만드는 코트 전부에 적용한다. 게스트가 든 코트만 미반영이고, 정기 20시 이후면 반영이다(루트 `AGENTS.md` "경기별 평점 반영 여부").
  - 대기자(세션 참여자 − 진행 중 경기 선수 − `excludedPlayerIds`)로 복식 추천을 계산해 진행 중 경기를 한 번에 만든다. 미리 보기·다시 추천은 없다.
  - 만드는 경기 수는 빈 코트(`MATCHMAKING_DEFAULT_COURTS` 3 − 이 세션 진행 중 경기 수)와 `floor(대기자 / 4)` 중 작은 값이다.
  - `excludedPlayerIds`는 이번 요청에서만 뺄 선수이고 저장하지 않는다. 생략·null이면 빈 목록, 문자열 배열이 아니면 400.
  - 응답 `matches`는 만든 경기(코트 순서, `creatorPlayerId`는 요청자, 특수 매치는 `specialMatch`), `restingPlayerIds`는 진행 중이 아닌 참여자 중 이번에 뛰지 않는 선수(뺀 사람 포함)다.
  - 응답 `playerStats`는 만든 경기 선수의 복식 랭킹 순위 `doublesRank`(랭킹에 없으면 null)·지금 연승 수 `winStreak`(랭킹과 같은 규칙)이다. 랭킹 원천을 못 읽으면 빈 객체.
  - 거절
    - 게스트 403(`GUEST_FORBIDDEN_MESSAGE`), 세션 id 형식 오류 400, 없는 세션 404, 오늘 세션이 아니면 403.
    - 새 경기가 그 세션에 붙지 않는 때(정기 시간대가 아닌 정기 세션 등, `resolveSessionForNewMatch` 결과가 요청 세션이 아님)는 409.
    - 빈 코트가 없으면 409, 대기자가 4명 미만이면 409.
    - 만드는 순간 선수가 이미 진행 중 경기에 있으면 하나도 만들지 않고 409 "<아이디>님이 다른 경기 중이에요".
  - 잠금
    - 경기를 만든 뒤 같은 잠금 안에서 세션의 마지막 추천 매칭 시작(`recordRecommendedStart`, 요청자·경기 시작 시각과 같은 `now`)을 기록한다. 만들지 못하면 기록하지 않고, 기록이 실패해도 만든 경기로 201을 돌려준다(로그만 남김).
    - 상태 다시 읽기 → 추천 계산 → 생성을 세션 단위 advisory 잠금(`RecommendedMatchStartLock`, `matchRepository.withRecommendedMatchStartLock`)으로 직렬화한다. 뒤 요청은 앞 요청이 만든 경기를 읽고 계산한다.
    - 같은 프로세스 안에서는 세션과 상관없이 한 줄로 세운다(DB 잠금 대기가 풀 커넥션을 점유해 교착되지 않게, `RatingWriteLock`과 같은 이유).
    - 경기 생성은 `POST /api/matches/start`와 같은 진행 중 경기 잠금 안의 한 트랜잭션이라 전부 만들거나 하나도 만들지 않는다(`createInProgressBatch`).
    - "추천 중" 상태는 저장하지 않는다.
  - 추천 계산(`recommendDoublesMatches`)
    - 탐색 난수 seed는 세션 id와 완료 경기 수(`getMatchmakingSeed`)다. 같은 상황이면 같은 결과.
    - 선발은 선발용 경기 수 오름차순이고, 같으면 이 세션에서 아직 안 뛴 사람이 먼저다. 그다음만 난수로 순서를 정한다(1판 차이도 뒤집히지 않는다).
      - 선발용 경기 수는 이 세션 완료 경기 수에 첫 경기를 시작할 때의 기준 경기 수를 더한 값이다(`collectSelectionGames`). 세션 완료 경기 기록만으로 매번 계산하고 저장하지 않는다.
      - 기준 경기 수는 이 세션 완료 경기에 나온 사람들(지금 참여자가 아니어도 포함)의 선발용 경기 수 중 최소다. 최소가 1 이하(`MATCHMAKING_EARLY_SESSION_MAX_GAMES`)면 0이다.
      - 아직 안 뛴 사람은 지금의 기준 경기 수로 친다. 참여만 누르고 안 뛴 사람은 기준에 들어가지 않는다.
      - 첫 경기의 기준은 그 경기를 시작할 때 이미 완료돼 있던 경기로 정한다. 경기의 `matchStartsAt`·`completedAt`을 `MatchmakingPlayedMatch.startedAt`·`completedAt`으로 넘긴다.
    - 대진 감점은 코트마다 팀 평균 차·같은 팀 반복·맞대결 반복·코트 평점 폭의 합이다(`MATCHMAKING_PENALTY_WEIGHTS`).
    - 같은 팀·맞대결 반복은 오늘 그 쌍이 함께한 완료 경기마다 0.5^k(`MATCHMAKING_REPEAT_DECAY`)를 더한다. k는 그 경기 뒤 두 사람이 각각 뛴 완료 경기 수 중 작은 값이고, 맞대결은 맞은편 사람 대 사람 쌍마다 센다.
    - 감쇠와 선발용 경기 수가 경기 순서를 쓰므로 세션 완료 경기를 완료 시각 오름차순으로 넘긴다.
    - 최저 감점 + 5(`MATCHMAKING_CANDIDATE_PENALTY_MARGIN`) 이내 후보 중 감점이 가장 낮은 대진(같으면 대진 키 순 첫 번째)을 고른다.
    - 게스트는 2.5(`MATCHMAKING_GUEST_RATING`)로 치고, NR 정회원은 게스트를 뺀 참여자(뺀 사람·진행 중인 사람 포함) 평점 중앙값(전원 NR이면 3.5)으로 대체한다.
    - 대진마다 코트를 복식 랭킹·연승·성별로 `judgeRecommendedSpecialMatch` 판정해, 가산점(`SPECIAL_MATCH_RECOMMENDATION_BONUS`, 최강자전 2, 라이벌전 1.5, 연승 매치·리벤지·도전 매치·남복·여복·혼복 매치 0)이 가장 큰 코트 하나의 가산점만 대진 감점에서 뺀다. 가산점 판정에 리벤지는 넣지 않는다.
    - 남복·여복·혼복 코트(`getGenderCourtKind`)는 코트마다 4(`MATCHMAKING_GENDER_COURT_BONUS`)를 감점에서 뺀다. 성별 없는 게스트가 낀 코트는 없고, 랭킹 원천을 못 읽어도 적용한다.
    - 후보 줄 세우기·여유폭은 가산점을 뺀 감점으로 한다.
  - 특수 매치
    - 코트마다 세션 시작과 같은 `judgeSpecialMatch`(복식 랭킹·연승, 리벤지는 세션 완료 경기의 승패 `MatchmakingPlayedMatch.winningTeamIndex`) 판정 결과를 `specialMatch`에 저장하고, 여러 경기가 특수 유형일 수 있다.
    - `rated`와 고정 규칙으로 정한 세션 단위 반영 여부(게스트 없는 코트 기준)를 `RecommendDoublesMatchesInput.ratingExcluded`로 넘긴다. 미반영이면 코트 판정과 가산점 모두 라이벌전·도전 매치가 아니고, 게스트가 든 코트는 선수 `isGuest`로 빠진다.
    - 랭킹 원천을 못 읽으면 특수 유형 가산점 없이(남복·여복·혼복 가산점은 그대로) 추천하고 `specialMatch`는 모두 null이다. 요청은 실패하지 않는다.
- 참여자 한 명씩 추가 `POST /api/match-sessions/:sessionId/participants`·삭제 `DELETE /api/match-sessions/:sessionId/participants/:playerId`
  - 활성 회원 누구나·대리 가능(게스트는 본인만), 오늘·미래 세션만(지난 세션 403), 멱등.
  - 추가는 회원 세션 정원이 찼으면 409 "정원이 찼어요."다(이미 참여자면 200). 인원 확인과 추가는 조건부 insert 한 문장이다.
  - 삭제는 그 선수가 그 세션의 진행 중 경기(점수 없는 created, 시작했고 만료 전)에 있으면 409 "경기 중에는 참여를 취소할 수 없어요."다. 다른 세션 경기 중이면 빠질 수 있다.
- 게스트 추가 `POST /api/match-sessions/:sessionId/guests` `{ username }`
  - 그 아이디로 게스트를 만들고 세션 참여자로 넣어 201 `Player`.
  - 같은 아이디로 Auth 계정(임시 비밀번호 `ADMIN_ISSUED_PASSWORD`, 첫 로그인 비밀번호 변경 강제)을 함께 만든다. DB 저장이 실패하면 만든 Auth 사용자를 지운다.
  - 세션 규칙은 참여자 추가와 같다. 정원이 찼으면 Auth 계정을 만들기 전에 409 "정원이 찼어요."이고, 동시 요청은 저장 트랜잭션의 조건부 insert가 막아 만든 Auth 사용자를 지운다.
  - `isValidUsername` 실패 400, 대소문자 무시 중복(같은 이메일 Auth 사용자 포함) 409.
  - 추가한 회원·세션을 저장한다.
- 게스트 세션의 쓰기 제한: 아래 요청은 로그인한 게스트면 403(`FORBIDDEN`, `GUEST_FORBIDDEN_MESSAGE`)이다.
  - `POST /api/matches`, `POST /api/matches/start`, `POST /api/matches/:matchId/start`, `PUT·DELETE /api/matches/:matchId`
  - `POST /api/match-sessions`, `PATCH /api/match-sessions/:sessionId`, `POST /api/match-sessions/regular/today`, `POST /api/match-sessions/:sessionId/matches`, `POST /api/match-sessions/:sessionId/recommended-matches`, `POST /api/match-sessions/:sessionId/complete`, `POST /api/match-sessions/:sessionId/guests`
  - 참여자 추가·삭제는 본인(`playerId`가 자기 id)만 되고 다른 회원이면 403이다.

## 랭킹·세션 리포트

스냅샷 저장 없이 평점 변경 로그로 조회 시 계산합니다.

- 랭킹 `GET /api/rankings?category=doubles|singles|achievements`
  - 기본 doubles, 게스트 제외.
  - 순위·완료 경기 수·가장 최근 세션 시작 직전 대비 순위 변동 `rankChange`, NR 회원은 `unrated`.
  - 회원(`player`)에 상태메시지 `statusMessage`·`statusMessageBackgroundColor` 포함.
  - 세 분류 모두 줄마다 지금 연승 수 `winStreak`(`unrated` 포함). 완료 경기(게스트가 낀 경기 포함)를 단식·복식 합쳐 마지막 경기부터 세고, 승패가 안 갈린 경기는 끊는다(`packages/shared/src/streak.ts`).
  - 완료 경기 수 `matchCount`도 평점 미반영 경기(게스트가 낀 경기 포함)를 센다. 순위 변동 기준 세션만 평점 반영 경기가 있는 세션으로 고른다.
  - achievements면 업적 점수 순위 `AchievementRankingResponse`: 활성 정회원 전원, 점수 내림차순 → 그 점수에 먼저 도달한 순 → 아이디 순, 0점은 맨 아래, 순위 변동 없음.
- 세션 기록 목록 `GET /api/session-reports?limit=&playerId=`: 완료 경기가 있는 세션 최신순, limit 기본 20·최대 100, 지금 웹은 쓰지 않음
- 기록 목록 `GET /api/records?limit=&cursor=&playerId=`
  - 지금 웹은 쓰지 않음. 응답 `RecordsResponse` `{ items, nextCursor }`.
  - 완료 경기가 있는 세션 줄 `kind: 'session'`과 세션 없는 완료 경기 줄 `kind: 'match'`를 세션 `date`·경기 `completedAt` 내림차순, 같으면 id 내림차순으로 섞는다.
  - 세션 줄의 요청자 줄 `mine`은 세션 리포트 players의 요청자 줄과 같고, 안 뛰었으면 null, 업적 제외.
  - limit 규칙은 세션 기록 목록과 같다.
  - `cursor`는 `nextCursor`를 그대로 넘기며 형식 오류 400, 더 없으면 `nextCursor` null.
  - `playerId`는 그 회원이 뛴 세션·경기만.
  - 공개 Match hydrate는 페이지 경기만.
- 일정 탭 월별 조회 `GET /api/schedule?month=YYYY-MM`
  - 응답 `ScheduleMonthResponse`, month 형식 오류 400.
  - `sessions`: 세션 날짜 키가 그 달(KST)인 세션. 참여자·끝남 여부 `isEnded`(`getSessionEndsAt` 지남) 포함, 끝난 세션은 완료 경기가 있는 세션만, 날짜 키 오름차순·같은 날 정기 먼저.
  - `records`: 정렬 시각이 그 달인 기록 줄. 기록 목록 항목과 같은 형태·순서, 요청자 기준 `mine`.
- 홈 소식 피드 `GET /api/news-feed?cursor=`
  - 홈(진행 중 세션이 없을 때)의 "소식" 피드가 사용.
  - 응답 `NewsFeedResponse` `{ items, nextCursor }`(`packages/shared/src/newsFeed.ts`). 저장 없이 요청마다 계산한다.
  - `cursor`는 `nextCursor`(세션 `date` ms 정수 문자열)를 그대로 넘기며 형식 오류 400, 첫 페이지는 생략.
  - 페이지: 완료 경기가 있는 세션 중 남은(cursor보다 이른) 세션의 가장 최근 `date`부터 28일 전까지(포함)의 세션 전부. 더 오래된 세션이 남으면 `nextCursor`는 이 페이지 가장 오래된 세션 `date`, 없으면 null.
  - 새 회원 항목 `kind: 'newMember'`: 지금 활성 정회원마다 하나, 시각은 `getPlayerJoinedAt`(승급 회원은 `promotedAt`).
    - 시각이 이 페이지 가장 오래된 세션 `date` 이상, cursor 미만인 페이지에 나온다.
    - 첫 페이지는 위 끝(cursor), 마지막 페이지는 아래 끝이 없다.
  - `items`는 시각(세션 `date`·`joinedAt`) 내림차순, 같으면 세션 먼저, 세션끼리는 id 내림차순.
  - 세션 항목의 `session`·`mine`(요청자 줄, 안 뛰었으면 null)·`topRiser`는 세션 리포트와 같은 값이다.
  - 세션 항목 `lines`는 지금 활성 정회원만, 칭찬 → 랭킹 → 업적 순이다. 연승 줄은 만들지 않는다.
  - 랭킹 줄: 세션 참가자 중 복식 `rankAfter` ≤ 3이고 `rankBefore`가 null이거나 더 큰 회원, 순위 오름차순. `rankChange`는 `rankBefore - rankAfter`(`rankBefore` null이면 null).
  - 칭찬 줄(`kind: 'praise'`): 칭찬을 3개(`SESSION_PRAISE_HIGHLIGHT_MIN`) 이상 받은 후보, 후보 순서. `lines` 맨 앞이다.
    - 칭찬 마감 전(`open`)에도 기준에 닿는 즉시 나오고, 세션이 끝나기 전에는 후보가 없어 나오지 않는다.
    - 이 세션으로 받은 칭찬 업적이 업적 줄에 보이는 회원은 칭찬 줄 대신 업적 줄만 나온다.
  - 업적 줄: 세션 리포트 `achievements` 중에서 최대 3개(`NEWS_FEED_ACHIEVEMENT_LINE_LIMIT`).
    - 업적 점수 내림차순 → 업적 이름 가나다순 → 아이디 순으로 앞에서부터 고른다.
    - 예외로 `topRiser`가 이 세션으로 받은 '세션 지배자'(`dominator-1`) 업적은 지배자 줄과 겹쳐 뺀다. '세션 왕'(`dominator-10`) 이상 단계는 그대로 둔다.
- 세션 리포트 `GET /api/session-reports/:sessionId`: 선수별 경기·승패와 복식 평점·순위 전후, 최대 상승자 `topRiser`
  - 선수별 평점 변화 `ratingDelta`는 그 세션 완료 경기들의 경기 완료 평점 로그 복식 delta 합이다(세션 뒤에도 NR이면 0). 같은 날 세션 밖 경기·재계산 로그는 섞지 않는다.
  - `ratingAfter`는 마지막 완료 경기 직후 복식 평점이고, `ratingBefore`는 전 → 후 표시가 맞도록 `ratingAfter − ratingDelta`다. `rankBefore`·`rankAfter`는 세션 시작 직전·마지막 완료 경기 직후 시점 순위다.
  - `topRiser`·대회 평점 상승 순위·세션 칭찬 후보가 이 `ratingDelta`를 쓴다.
- 세션 줄(`MatchSessionHistoryItem`)의 `startTime`은 정기 세션 "18:00", 시각 없는 회원 세션 null

## 세션 칭찬

후보·자격·마감 규칙은 `docs/product.md` "세션 칭찬", 계산은 `packages/shared/src/sessionPraise.ts`와 `services/SessionPraiseService.ts`입니다. 칭찬은 `session_praises`(세션·보낸 회원당 한 줄, 바꾸거나 취소 불가)에 저장하고 후보는 저장 없이 조회 때 계산합니다.

- 칭찬 조회 `GET /api/match-sessions/:sessionId/praise`: 응답 `SessionPraiseResponse`
  - `status`는 세션 끝 시각(`getSessionEndsAt`) 전 `upcoming`, 그 뒤 1시간 `open`, 그 뒤 `closed`.
  - `candidates`는 점수 순 최대 3명(지금 활성 정회원만)과 지금 받은 칭찬 수 `praiseCount`. 끝나기 전 세션과 `SESSION_PRAISE_START` 전에 끝난 세션은 빈 배열이다.
    - 후보마다 분류 `category`와 값 `value`이고, 연승 수문장만 저지 횟수 `streakBreaks`가 붙는다(`value`는 끊은 가장 긴 연승).
  - 후보 계산은 세션 완료 경기 전체(평점 미반영 경기 포함)로 하고, 세션 지배자·평점 변화·순위는 세션 리포트와 같다.
    - 도전자만 평점 반영 경기로 세고, 경기 직전 평점은 세션 참가자 평점 변경 로그의 `previousRating`(업적 도전자와 같은 입력)이다. 기준은 0.1(`CHALLENGE_MIN_RATING_GAP`), 점수는 3 + (차 − 0.1) × 100이다.
    - 복수자는 완료 경기 요약의 특수 매치 결과 `specialMatchOutcome`(`special_match.outcome`)이 `revenge_success`인 경기로 센다.
  - `myTargetPlayerId`는 요청자가 칭찬한 회원(안 했으면 null). id 형식 오류 400, 없는 세션 404.
- 칭찬하기 `POST /api/match-sessions/:sessionId/praise` `{ targetPlayerId }`: 200 `SessionPraiseResponse`(저장 반영)
  - 활성 회원 누구나(그 세션에서 경기하지 않았어도), 자기 자신도 된다.
  - `open`이 아니거나 후보가 없으면 409, 후보가 아니면 400, 이미 칭찬했으면 409.
- 팝업 대기 `GET /api/me/session-praises/pending`: 응답 `PendingSessionPraisesResponse`
  - 요청자가 참여자이고 `open`이며 아직 칭찬하지 않았고 후보가 2명 이상인 세션, 세션 끝 시각 최신순.

## 업적

저장 없이 완료 경기로 조회 시 계산합니다. 정의·계산은 `packages/shared/src/achievements.ts`입니다. 예외로 모범생은 회원의 규칙 안내 완독 시각으로 계산합니다.

- 평점 미반영 완료 경기(게스트가 낀 경기 포함)도 센다. 평점 업적의 복식 경기 수·평점과 도전자만 평점 반영 경기로 센다.
- 받은 출처 `earnedSource`(`AchievementSource`)는 업적 정의의 `sourceKind`대로 셋 중 하나다.
  - 경기 `{ kind: "match", matchId }`: 그 경기를 마치는 순간 정해지는 업적(경기 수·승리·연승·평점·특수 업적, 출석·개근상·출사표).
  - 세션 `{ kind: "session", sessionId }`: 세션 전체나 경기 밖 기록으로 정해지는 업적(무패 세션·세션 지배자 4단계·칭찬 2단계·포디움·우승·3관왕). 목표 수째 세션이 출처다.
  - 없음 `{ kind: "none" }`: 모범생.
- 게스트 본인은 어느 응답에서도 업적을 받지 않는다(`newAchievements`·`achievementPoints`·`achievements`·holders 수, 미확인 업적은 빈 목록·0점, 게스트 프로필은 모두 미획득·진행도 0).
- 점수
  - 업적 점수는 정의의 `points`(10·25·50·100점)이다.
  - 회원 점수는 받은 업적 점수 합(`sumAchievementPoints`, 만점 `ACHIEVEMENT_MAX_POINTS`)이라 업적을 잃으면 점수도 빠진다.
- 집계 시작 시각
  - 진행도 지표별 `METRIC_COUNT_START`로 정한다.
  - 경기 수·승 수·출석은 이관 경기를 포함한 전체 기록을 센다.
  - 나머지 지표는 업적 기준 시각 `ACHIEVEMENT_COUNT_START`(2026-11-17 00:00 KST, `achievementCountStart.ts`) 뒤 완료 경기만 센다.
  - 새 지표를 쓰는 업적을 추가하면 그 지표는 추가 배포일 00:00 KST부터 센다.
  - 연승 저지·환영 인사·개근상·천적 지표는 `SECOND_ACHIEVEMENT_SET_COUNT_START`(2026-11-18 00:00 KST)부터 센다.
  - 도전자 지표(`underdogWins`)는 `CHALLENGER_ACHIEVEMENT_COUNT_START`(2026-11-25 00:00 KST, 기준을 0.1로 바꾼 날)부터 센다. 그 전 경기로만 받은 회원은 받지 않은 상태다.
  - 리벤지 지표(`revenges`)는 `REVENGE_MATCH_ACHIEVEMENT_COUNT_START`(2026-11-27 00:00 KST)부터 리벤지 매치 결과로 세고, 그 전 경기는 옛 조건으로 센다(아래 "리벤지").
  - 대회 업적 지표는 `TOURNAMENT_ACHIEVEMENT_COUNT_START`(2026-11-24 00:00 KST)부터 센다. 순위 업적은 받은 시각(그 대회에서 그 회원의 마지막 완료 경기 시각)으로 본다.
  - 기존 지표에 단계만 늘리는 업적(예: 1000경기 다음 5000경기)은 그 지표의 시작 시각을 따른다.
  - 기존 업적의 조건 수정은 원래 시작 시각부터 다시 계산한다.
  - 업적 기준 시각 전 경기로 받은 업적은 받은 업적으로 치지만 세션 리포트·경기 상세 `achievements`와 `newAchievements`에는 나오지 않는다(`isEarnedByCountedMatch`).
- 응답에 나오는 곳
  - 프로필 요약의 `achievements`: 57개 진행 상태, 평점 업적은 평점 반영 복식 경기 수 `ratedDoublesMatches` 포함. 랭킹 원천(전체 완료 경기·평점 로그)으로 계산하고, 원천을 못 읽으면 그 회원 경기로만 계산하며 연승 저지·환영 인사·개근상·무패 세션·세션 지배자·모범생은 받지 않은 상태로 둔다.
  - 경기 기록·수정 응답의 `newAchievements`(이 저장으로 참가자 전원이 새로 받은 업적)와 `achievementPoints`(새 업적을 받은 참가자별 지금 업적 점수 합). 새 업적은 전체 완료 경기·전원의 평점 로그로 계산한다.
  - 세션 리포트의 `achievements`: 출처가 그 세션 경기이거나 그 세션인 업적.
  - 경기 상세의 `achievements`: 출처가 그 경기인 참가자 전원의 업적(세션 없는 경기 포함). 세션 출처·출처 없는 업적은 나오지 않는다. 완료 경기가 아니면 빈 배열이고, 계산이 실패해도 빈 배열로 응답한다.
- 업적별 받은 활성 회원 수 `GET /api/achievements/holders`
- 축하 연출 확인
  - 확인 여부만 `player_seen_achievements`에 업적별 확인 당시 받은 출처로 저장한다(경기 출처 `earned_match_id`, 세션 출처 `earned_session_id`, 출처 없음은 둘 다 null).
  - 미확인 업적 `GET /api/me/achievements/unseen`: 응답에 요청자 업적 점수 합 `points`, 확인 기록이 없거나 기록의 받은 출처가 지금과 다르면 미확인, 받은 시각 → 업적 정의 순서.
  - 확인 처리 `POST /api/me/achievements/seen` `{ achievements: [{ achievementId, earnedSource }] }`: 멱등, 204.
    - `earnedSource`의 `kind`가 그 업적의 `sourceKind`와 다르거나, 경기 id가 비었거나, 세션 id가 세션 id 형식(`isEntityId`)이 아니면 400.
  - 업적을 잃었다가 다른 경기·세션으로 다시 받으면 다시 미확인이 된다.
- 무패 세션·세션 지배자는 만료된 세션(종료 시각이 아니라 빈 세션 만료 시각이 지난 세션, 회원이 세션을 완료했으면 완료 시각, `findEndedSessions`)에서만 받는다.
  - 진행 중이거나 아직 만료되지 않은 세션은 이후 경기로 결과가 바뀔 수 있어 세지 않는다.
  - `newAchievements`에는 나오지 않고, 세션이 만료된 뒤 미확인 업적으로 축하한다.
- 무패 세션은 만료된 세션의 모든 경기가 전승이고 4경기 이상일 때 그 세션으로 받으며, 받은 시각은 전승 4번째 경기 완료 시각이다.
- 다른 회원 기록이 필요한 업적(연승 저지·환영 인사·개근상)이 있어, 업적 계산에는 그 회원 경기가 아니라 동호회 전체 완료 경기를 넘긴다.
- 도전자(id `underdog`, 25점): 경기 직전 상대 팀 평균 평점이 우리 팀보다 0.1 이상(`CHALLENGE_MIN_RATING_GAP`) 높은데 이긴 경기다.
  - 경기 직전 평점은 그 경기 평점 변경 로그의 `previousRating`(경기 분류 평점, 업적 입력 `ratingBefore`)이고, 로그가 없는 선수는 3.0으로 친다.
- 리벤지(id `revenge`·`revenge-10`): 특수 매치 결과가 `revenge_success`인 경기의 이긴 팀이다(업적 입력 `specialMatchOutcome`, 완료 경기 요약의 `specialMatchOutcome`).
  - `REVENGE_MATCH_ACHIEVEMENT_COUNT_START` 전 경기는 옛 조건(같은 KST 날 진 조합 그대로 그 회원의 바로 다음 경기에서 이김)으로 세어 기존 달성자를 지킨다.
- 연승 저지: 경기 직전 3연승 이상이던 상대(상대 팀 중 누구든)를 이긴 경기다. 상대 연승은 전체 기록으로 랭킹 연승과 같은 규칙으로 센다.
- 환영 인사: 같은 팀 파트너의 첫 완료 경기(게스트가 낀 경기 포함)에 함께 뛴 경기다(승패 무관).
- 개근상: 경기가 열린 정기 세션 회차에 8번 연달아 경기한 것이다.
  - 정기 세션 여부는 완료 경기 요약의 `regularSession`(업적 입력 `session.regular`)이다.
  - 경기가 열린 정기 회차에 빠지면 1부터 다시 세고, 진행도는 최고 연속 참여 수다.
- 천적: 같은 상대 한 명에게 10번 이긴 것이다.
- 세션 지배자 업적은 만료된 세션의 `topRiser`로 세며, 그 세션으로 받고 받은 시각은 그 회원의 세션 마지막 경기 완료 시각이다.
- 칭찬 업적(이쁨받기·이 구역 사랑둥이)은 한 세션에서 칭찬을 3개(`SESSION_PRAISE_HIGHLIGHT_MIN`) 이상 받은 세션 수로 센다.
  - 칭찬을 받은 세션으로 받고 받은 시각은 3번째 칭찬 시각이다. 그 세션에서 그 회원의 완료 경기(게스트가 낀 경기 포함)가 없으면 세지 않는다.
  - 칭찬 기록은 `findEndedSessions`가 세션 원천의 `praises`로 업적 입력(`praisedSessionsByPlayerId`)에 붙인다.
  - `newAchievements`에는 나오지 않고 미확인 업적으로 축하한다.
- 모범생(분류 입문, `RULES_GUIDE_ACHIEVEMENT_ID` `rules-guide`)
  - `players.rules_guide_completed_at`(공개 `Player.rulesGuideCompletedAt`)이 있으면 그 시각에 받는다. 받은 출처는 없음(`{ kind: "none" }`)이다.
  - `findEndedSessions`가 랭킹 원천 회원 정보로 업적 입력(`rulesGuideCompletedAtByPlayerId`)에 붙인다. 게스트는 넣지 않는다. 집계 시작 시각은 없다.
  - 진행도는 받았으면 목표(15장), 아니면 0이다. 장 수는 서버가 모른다.
  - 출처가 없어 `newAchievements`·세션 리포트·경기 상세 `achievements`·소식 업적 줄에 나오지 않고 미확인 업적으로 축하한다.
- 대회 업적
  - 출사표는 대회 세션에서 한 첫 완료 경기로 받는다. 대회 여부는 완료 경기 요약의 `tournamentSession`(업적 입력 `session.tournament`)이다.
  - 포디움(3위 이내)·우승(1위)·3관왕(우승 3번)은 지금 대회 세션인 세션의 최종 순위로 센다. 종류가 바뀌어 남은 순위 행은 세지 않는다.
    - 순위는 세션 응답 `placements`와 같은 판정(`resolveAutoTournamentPlacements`)이다. 관리자 입력 방식이거나 정정했으면 저장한 순위(`match_session_placements`), 평점 상승 방식이면 세션이 끝난 뒤 자동 1~3위다.
    - 평점 상승 방식 대회가 끝나기 전에는 자동 순위로 업적을 주지 않는다.
  - 순위 업적은 순위 단위의 선수마다 그 대회 세션으로 받고, 받은 시각은 그 대회에서 그 회원의 마지막 완료 경기 시각이다. 그 대회에 그 회원의 경기가 없으면 세지 않는다.
  - 순위는 `findEndedSessions`가 세션 원천의 `placements`·`placementMethod`·`placementsOverridden`과 평점 상승 순위로 업적 입력(`placedSessionsByPlayerId`)에 붙인다. 저장한 순위는 세션 만료 여부를 보지 않는다.
  - 순위 업적은 `newAchievements`에 나오지 않고 미확인 업적으로 축하한다.
- 평점 업적
  - 높은 평점 3.0·3.5·4.0·4.5(수면 위로·구름 위 산책·성층권·궤도 진입)와 낮은 평점 2.5·2.0 이하(심해 탐사·마리아나 해구) 6개다.
  - 평점 반영 복식 경기가 10경기(`RATING_ACHIEVEMENT_MIN_DOUBLES_MATCHES`, 업적 기준 시각 전 경기 포함) 이상이 된 뒤의 복식 경기 직후 복식 평점(그 경기의 평점 변경 로그, 경기 업적 입력의 `doublesRatingAfter`)만 센다.
  - 높은 평점은 처음 기준 이상, 낮은 평점은 처음 기준 이하가 된 경기로 받고, 그 뒤 평점이 바뀌어도 유지된다(재계산하면 다시 쓴 로그를 따른다).
  - 평점 업적만은 업적 기준 시각 시점 평점(기준 시각 전 마지막 평점 반영 복식 경기 직후 평점, 그 전 최고치·최저치는 보지 않음)에서 시작해, 그때 이미 10경기와 기준을 채웠으면 그 경기로 받는다. 이 업적은 세션 리포트 `achievements`에 나오지 않는다.

## 데이터 변경 신호

- `/api/` 아래 GET·HEAD·OPTIONS가 아닌 요청이 2xx로 끝나면 `middleware/dataChangeSignal.ts`가 응답 뒤(`finish`) 바뀐 데이터 종류를 보낸다. 저장소 메서드가 아니라 이 미들웨어 한 곳에서 보내며 관리자 쓰기도 포함한다.
- 전송은 `services/DataChangeSignal.ts`가 Realtime REST broadcast(서비스 키, private 채널 `data-sync`, 이벤트 `changed`, payload `{ kinds }`)로 한다.
  - 응답을 막지 않고 Edge는 `EdgeRuntime.waitUntil`에 건다. 실패하면 한 번 다시 보낸 뒤 로그만 남긴다.
  - `SUPABASE_URL`·`SUPABASE_SERVICE_ROLE_KEY`가 없으면(테스트 등) 보내지 않는다.
  - GET 안에서 일어나는 변경(`cleanupExpired` 등)은 보내지 않는다.
- 경로 표(`resolveDataChangeKinds`, 위에서 처음 맞는 줄). 표에 없는 쓰기 경로는 모든 종류를 보내므로 새 쓰기 라우트를 추가하면 표에 줄을 넣는다.
  - 보내지 않음: `POST /api/me/password-changed`, `POST /api/me/achievements/seen`
  - `achievements`(모범생): `POST /api/me/rules-guide/complete`
  - `players`·`ratings`·`achievements`·`sessions`·`matches`: `PATCH /api/admin/players/:playerId/status`, `POST /api/admin/players/:playerId/promote`
  - `players`·`sessions`·`matches`(세션 참여자·경기 선수 표시): `DELETE /api/admin/players/:playerId`, `PATCH /api/admin/players/:playerId/username`
  - `players`: `PATCH /api/me/profile`, `/api/me/avatar`, `POST /api/admin/register`, 그 밖의 `/api/admin/players*`(성별·비밀번호 초기화)
  - `sessions`·`matches`(경기 시작): `POST /api/matches/start`, `POST /api/matches/:matchId/start`, `POST /api/match-sessions/:sessionId/matches`, `POST /api/match-sessions/:sessionId/recommended-matches`
  - `sessions`·`players`: `POST /api/match-sessions/:sessionId/guests`
  - `sessions`·`achievements`(세션 지배자·무패 세션 확정): `POST /api/match-sessions/:sessionId/complete`
  - `sessions`·`achievements`(칭찬 수·칭찬 업적): `POST /api/match-sessions/:sessionId/praise`
  - `sessions`·`matches`(경기 응답에 실리는 세션 이름·장소·시각): `PATCH /api/match-sessions/:sessionId`
  - `sessions`: 그 밖의 `/api/match-sessions*`, `/api/cron/*`, `/api/admin/regular-session-skips*`
  - `sessions`·`achievements`(순위 업적): `PUT /api/admin/match-sessions/:sessionId/placements`
  - `sessions`·`matches`: `POST /api/admin/match-sessions/:sessionId/bracket-matches`
  - `sessions`·`matches`·`ratings`·`achievements`: 그 밖의 `/api/matches*`, `/api/admin/matches*`, 그 밖의 `/api/admin/match-sessions*`(세션 종류·날짜가 경기 응답의 세션 정보와 개근상·순위 변동 기준에 쓰임)
  - `matches`·`ratings`·`achievements`: `POST /api/admin/ratings/recalculate`

## 관리자

전부 관리자 권한이 필요합니다.

### 회원

- 목록 `GET /api/admin/players`: 항목 `AdminPlayer`에 다음을 포함
  - 게스트 추가 정보 `guestAddedInfo`(정회원 null)
  - 평점 미반영 경기 수 `ratingExcludedMatchCount`
  - 첫 로그인 비밀번호 변경 전 `isFirstLogin`
  - 로그인 계정 여부 `hasLoginAccount`
  - 경기 행 수 `matchCount`, 가장 늦은 경기 시각 `lastMatchStartsAt`
  - 마지막 앱 진입 시각 `lastActiveAt`(`GET /api/me` 기록, 들어온 적 없으면 null)
- 경기 없는 회원 삭제 `DELETE /api/admin/players/:playerId`
- 성별·상태 변경 `PATCH /api/admin/players/:playerId/gender|status`
  - 요청자 본인을 `inactive`로 바꾸면 400 "자기 자신은 비활성으로 바꿀 수 없어요."다(관리자가 한 명이면 되돌릴 사람이 없음). 다른 관리자는 바꿀 수 있다.
- 생성·상태 감사 로그 `GET /api/admin/player-creation-logs`·`player-status-logs`
- 회원 추가 `POST /api/admin/register`
- 비밀번호 초기화 `POST /api/admin/players/:playerId/password-reset`: 게스트도 되고, 계정이 없으면 새로 만들어 연결한다
- 아이디 변경 `PATCH /api/admin/players/:playerId/username`
- 게스트 정회원 승급 `POST /api/admin/players/:playerId/promote`
  - `{ gender }` 필수. 성별을 저장하고 응답 `AdminPromoteGuestResponse`(`player`·`initialPassword`)를 돌려준다.
  - 게스트 때 받은 계정이 있으면 아이디·비밀번호·첫 로그인 상태를 그대로 두고 `initialPassword`는 null이다.
  - 계정이 없으면 새로 발급하고(`initialPassword` `123qwe`) 첫 로그인 비밀번호 변경을 강제한다. 이때 아이디가 로그인 형식이 아니면 400.
  - 게스트 아님 409, 없는 회원 404, 성별 오류 400.
  - 승급 전 `ratingExcluded` 경기는 계속 미반영.
  - 성공하면 승급 시각을 `promotedAt`에 저장하고 응답 `player`와 회원 목록·`GET /api/players`가 내려준다. 승급 기록 전 회원은 null.
- 회원 추가·게스트 추가·승급·비밀번호 초기화의 임시 비밀번호는 `123qwe`(`ADMIN_ISSUED_PASSWORD`) 고정이다.

### 경기

- 전체 목록 `GET /api/admin/matches`: 대진 예정 경기 포함
- 일괄 등록 `POST /api/admin/matches/batch`: 201 `AdminBatchMatchResponse`
  - 세션은 `sessionId`로만 지정하고 그 세션 참여자로 선수를 넣는다. `session` 입력을 보내면 400 "세션은 sessionId로 지정해 주세요."
  - 점수는 0 이상 정수이고 서로 다르기만 하면 된다. 회원 기록의 이긴 팀 11점 이상 규칙은 적용하지 않는다.
  - 최상위 선택 `ratingExcluded?: boolean`이 true면 모든 경기를 평점 미반영, 생략·false면 반영으로 넣는다. 게스트가 낀 경기는 값과 상관없이 미반영이고, boolean이 아니면 400이다.
  - 세션 유무와 상관없이 요청의 모든 경기를 한 트랜잭션(`createCompletedBatch`)으로 저장한다. 저장이 실패하면 아무 경기도 남지 않고 400이다.
  - `matchStartsAt`이 서버 지금보다 미래인 경기가 하나라도 있으면 저장하지 않고 400 "N번째 경기: 미래 시각 경기는 등록할 수 없어요."다(허용 오차 없음, 생략하면 지금).
  - 요청 안에서 시각(초 단위)이 같은 경기는 입력 순서대로 1초씩 뒤로 벌려 `matchStartsAt`·`completedAt`·`resultSubmittedAt`에 저장한다. 첫 경기는 입력 시각 그대로이고, 민 시각이 다른 경기와 겹치면 더 민다. 이미 DB에 있는 경기와의 동률은 벌리지 않는다.
    - 미래 시각 검사는 벌리기 전 입력값으로 하므로, 지금 시각 경기 여러 개(`matchStartsAt` 생략 포함)는 벌린 뒤 지금보다 몇 초 늦게 저장될 수 있다.
  - 저장 뒤 평점을 증분 반영이 아니라 전체 재계산(`recalculateDuprRatings`, `source` manual_recalculation, `sourceLogId` `admin-match-batch-…`, 경기별 로그)으로 반영한다. `changedPlayerCount`는 재계산으로 평점이 바뀐 회원 수, `ratingChangeLogs`는 그 재계산의 집계 로그다.
  - 저장 뒤 재계산이 실패하면 500 "경기는 저장됐지만 평점 재계산에 실패했어요. 평점 화면에서 전체 재계산을 다시 해 주세요."다. 어드민 대화상자는 500이면 문구를 보이고 닫은 뒤 목록을 다시 읽는다.
- 세션 연결 `PATCH /api/admin/matches/bulk-metadata` `{ matchIds, sessionId }`: 세션에 연결하면 선수를 참여자로 넣고, null로 빼면 참여자는 그대로
  - `sessionId`를 보냈고 평점 반영 completed 경기가 대회 세션에 들어가거나 빠지면(`hasRatedTournamentFlip`) 전체 재계산(`sourceLogId` `admin-match-session-link-…`, 경기별 로그)을 한다. 대회 세션 경기는 K-factor가 고정이라 연결 세션이 평점 입력이기 때문이다.
  - 재계산이 실패하면 500 "경기 정보는 바꿨지만 평점 재계산에 실패했어요. 평점 화면에서 전체 재계산을 다시 해 주세요."다.
- 관리자 삭제 `DELETE /api/admin/matches/:matchId`
  - 쿼리 `expectedStatus`(`MatchStatus`)를 주면 잠근 행의 `status`가 같을 때만 지우고, 다르면 아무것도 지우지 않고 409다. `MatchStatus`가 아닌 값은 400이다.
  - 대진 패널은 `expectedStatus=scheduled`로 예정 경기만 지운다. 경기 정정 패널은 조건 없이 지운다.
  - 없는 경기는 404, 저장소 409(`expectedStatus` 불일치)는 409로 응답한다.
    - 409 본문은 수정 충돌과 같은 `MATCH_STALE_UPDATE_ERROR_MESSAGE`("다른 회원이 먼저 고쳤어요")라, 관리자 화면은 본문 대신 자체 안내를 띄운다.
  - 삭제가 그 밖의 이유로 실패하면 400이다.
  - 지운 뒤 평점 재계산이 실패하면 500 "경기는 지웠지만 평점 재계산에 실패했어요. 평점 화면에서 전체 재계산을 다시 해 주세요."다. 관리자 화면(대진 패널·경기 정정 패널)은 500이면 문구를 보이고 지워진 것으로 목록을 다시 읽는다.
- 삭제 기록 `GET /api/admin/match-deletion-logs`: 지운 시각 내림차순
- 수정 기록 `GET /api/admin/match-edit-logs`: 응답 `AdminMatchEditLogsResponse`(수정 전·후 경기 스냅샷 `before`·`after`, 고친 회원 아이디), 고친 시각 내림차순
- 경기 정정은 `PUT /api/matches/:matchId`를 같이 쓴다.

### 세션

- 목록 `GET /api/admin/match-sessions`
- 관리자 세션 응답 `ManagedMatchSession`의 `capacity`는 회원 세션 정원(없거나 회원 세션이 아니면 null)이다.
- 관리자 세션 응답 `ManagedMatchSession`에는 종류와 상관없이 순위 방식 `placementMethod`(기본 `manual`)와 관리자 정정 여부 `placementsOverridden`이 항상 있다(`match_sessions.placement_method`·`placements_overridden`).
  - 순위는 저장하지 않고 방식·정정 여부만 저장한다.
- 만들기 `POST /api/admin/match-sessions` `{ kind, name, location, dateKey?, startTime?, endTime?, placementMethod?, capacity? }`: 응답 `ManagedMatchSession`
  - `placementMethod`는 대회 세션만 받고, 생략하면 `manual`이다. 대회가 아닌 종류에 보내거나 `manual`·`rating_rise`가 아니면 400.
  - `capacity`(정원)는 회원 세션만 받는다. 다른 종류에 숫자를 보내거나 4~20 정수·null이 아니면 400.
  - 회원·대회 세션은 회원 세션 생성과 같은 규칙이다.
  - 정기 세션은 그 날짜의 직접 만든 정기 세션(18:00~21:00, 보낸 시각 무시, `autoCreated` false)이 된다. 정기 요일(월·목)이 아니면 400, 이미 그날 정기 세션이 있거나 공휴일이면 409.
  - 정기 쉬는 날에도 만들고 쉬는 날 기록은 그대로 둔다.
- 수정 `PATCH /api/admin/match-sessions/:sessionId` `{ name?, location?, kind?, dateKey?, startTime?, endTime?, placementMethod?, capacity? }`
  - 정원 `capacity`는 바꾼 뒤 종류가 회원 세션일 때만 숫자를 받고(아니면 400), 회원 세션이 아닌 종류로 바꾸면 정원을 지운다. 날짜·시각 규칙은 회원 세션 수정과 같은 `resolveSessionScheduleUpdate`다.
  - 이름·장소·종류는 지난 세션을 포함한 모든 세션에서 고친다.
  - 날짜·시각은 오늘·미래의 정기가 아닌 세션(바꾼 뒤 종류 기준)만, 아니면 409. 경기가 있는 세션은 날짜 409.
  - 날짜·시각이 실제로 바뀌면 완료 시각을 지운다.
  - 정기로 바꾸면 그날 직접 만든 정기 세션이 된다. 월·목이 아니면 400, 이미 있거나 공휴일이면 409.
  - 종류를 바꾸면 완료 시각을 지운다.
  - 직접 만든 정기에서 바꾸면 18:00~21:00 시각이 남고, 정기 쉬는 날은 생기지 않는다.
  - 자동 정기 세션(`autoCreated`)의 종류를 바꾸면 409.
  - 종류 변경과 나머지 필드는 한 트랜잭션으로 반영한다.
  - 평점 반영 completed 경기가 있는 세션이 대회가 되거나 대회가 아니게 되면 전체 재계산(`sourceLogId` `admin-session-kind-…`, 경기별 로그)을 한다. 대회 세션 경기는 K-factor가 고정이기 때문이다.
    - 재계산이 실패하면 500 "세션 종류는 바꿨지만 평점 재계산에 실패했어요. 평점 화면에서 전체 재계산을 다시 해 주세요."다.
  - 순위 방식 `placementMethod`
    - 바꾼 뒤 종류가 대회일 때만 받고, 아니면 400. `manual`·`rating_rise`가 아니면 400. 지난 세션도 고친다.
    - 보내면 같은 값이어도 `placementsOverridden`을 false로 만든다(어드민 "평점 상승 순위로 되돌리기").
    - 보내지 않으면(종류 변경 포함) `placementsOverridden`은 그대로다. 종류를 대회에서 바꿔도 방식 값은 남는다.
- 삭제 `DELETE /api/admin/match-sessions/:sessionId`: 오늘·미래 자동 정기 세션을 지우면 그 날짜가 정기 쉬는 날로 남고, 직접 만든 정기 세션은 남지 않음
- 대진 예정 경기 만들기 `POST /api/admin/match-sessions/:sessionId/bracket-matches` `{ round, teams }`: 201 `Match`
  - 대회 세션에 `status` scheduled·`source` admin_created·`round`인 점수 없는 경기 하나를 만든다. 팀 선수는 세션 참여자로 넣는다.
  - 세션 없음 404, 대회 세션이 아니거나 끝난 세션이면 409, 라운드·팀 오류 400.
- 최종 순위 바꾸기 `PUT /api/admin/match-sessions/:sessionId/placements` `{ placements: [{ place, playerIds }] }`: 200 `MatchSessionDetail`
  - 통째로 바꾼다(빈 배열이면 순위 없음). `playerIds` 순서를 저장하고 첫 선수가 대표다.
  - 같은 트랜잭션에서 `placementsOverridden`을 true로 만든다. 순위 방식과 상관없고 빈 배열 저장도 같다.
  - 세션 없음 404, 대회 세션이 아니면 409. 게스트 참여자도 넣을 수 있고 시각 제한은 없다.
  - 400: 1~3위 밖, 같은 순위 중복, 빈 선수, 세션 참여자 아님, 한 사람이 두 순위.

### 쉬는 날

- 목록 `GET /api/admin/regular-session-skips`: 공휴일 `holiday`·정기 쉬는 날 `canceled`
- 정기 쉬는 날 지정 `POST /api/admin/regular-session-skips` `{ dateKey }`: 201 `{ dateKey, reason: "canceled" }`
  - 오늘·미래 월·목만(아니면 400), 이미 쉬는 날이면 409.
  - 그날 자동 정기 세션은 참여자와 함께 지우고(경기가 있으면 409), 직접 만든 정기 세션은 그대로 둔다.
- 정기 쉬는 날 해제 `DELETE /api/admin/regular-session-skips/:dateKey`
  - 공휴일·지난 날짜는 409.
  - 응답 `session`은 그 자리에서 만든 자동 정기 세션(그날 직접 만든 정기 세션이 있으면 그 세션, 오늘 22시 이후면 null).

### 평점

- 전체 재계산 `POST /api/admin/ratings/recalculate`

### 진단

- `GET /api/admin/diagnostics/timestamp-units`
