-- 회원 세션 정원: 받을 수 있는 참여자 수(게스트 포함). null이면 제한 없음.
-- 회원 세션(kind custom)만 값을 가진다(종류를 바꾸는 저장소가 함께 지운다). 범위(4~20)는 api가 검사하고 여기서는 양수만 막는다.
ALTER TABLE match_sessions
  ADD COLUMN capacity INTEGER;

ALTER TABLE match_sessions
  ADD CONSTRAINT match_sessions_capacity_check
    CHECK (capacity IS NULL OR capacity > 0),
  ADD CONSTRAINT match_sessions_capacity_custom_check
    CHECK (capacity IS NULL OR kind = 'custom');
