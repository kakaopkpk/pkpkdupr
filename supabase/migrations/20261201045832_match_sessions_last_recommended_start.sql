-- 세션에서 마지막으로 추천 매칭을 시작한 회원과 시각(Unix 초). 추천 매칭을 시작한 적 없으면 둘 다 null이다.
-- - 시각은 그때 만든 경기의 match_starts_at과 같은 값이다.
-- - 회원이 지워지면 회원 id만 비고, api는 회원 id가 없으면 기록이 없는 것으로 본다.
ALTER TABLE match_sessions
  ADD COLUMN last_recommended_at BIGINT,
  ADD COLUMN last_recommended_by_player_id VARCHAR(255)
    CONSTRAINT match_sessions_last_recommended_by_player_id_fkey REFERENCES players (id) ON DELETE SET NULL;
