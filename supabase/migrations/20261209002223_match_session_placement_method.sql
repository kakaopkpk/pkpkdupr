-- 대회 최종 순위 방식: manual(관리자가 1~3위 입력), rating_rise(세션이 끝나면 평점 상승 1~3위로 자동).
-- 순위는 저장하지 않고 조회할 때 계산한다. 대회가 아닌 세션도 값을 가진다(종류가 바뀌어도 남긴다).
-- placements_overridden: 관리자가 PUT placements로 순위를 저장했으면 true(빈 배열 저장 포함).
-- 관리자가 placement_method를 다시 지정하면 false로 돌아간다.
ALTER TABLE match_sessions
  ADD COLUMN placement_method VARCHAR(16) NOT NULL DEFAULT 'manual',
  ADD COLUMN placements_overridden BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE match_sessions
  ADD CONSTRAINT match_sessions_placement_method_check
    CHECK (placement_method IN ('manual', 'rating_rise'));
