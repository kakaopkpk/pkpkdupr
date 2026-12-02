-- 업적 받은 출처를 경기·세션·없음으로 나눈다. 확인 기록에 세션 출처 칸을 둔다.
-- 경기 출처는 earned_match_id, 세션 출처는 earned_session_id만 채우고, 출처 없는 업적(모범생)은 둘 다 null이다.
ALTER TABLE player_seen_achievements ADD COLUMN earned_session_id VARCHAR(255);

-- 세션 출처 업적(무패 세션·세션 지배자 4단계·칭찬 2단계·대회 순위 3개)은 그동안 그 세션의 경기를 획득 경기로 남겼다.
-- 그 경기의 세션으로 옮겨 이미 확인한 축하가 다시 뜨지 않게 한다. 경기나 세션을 찾지 못한 행은 그대로 두어 다음 조회에서 미확인이 된다.
UPDATE player_seen_achievements AS seen
SET earned_session_id = matches.session_id,
    earned_match_id = NULL
FROM matches
WHERE seen.earned_match_id = matches.id
  AND matches.session_id IS NOT NULL
  AND seen.achievement_id IN (
    'unbeaten-session',
    'dominator-1',
    'dominator-10',
    'dominator-25',
    'dominator-50',
    'praised-1',
    'praised-10',
    'tournament-podium',
    'tournament-champion-1',
    'tournament-champion-3'
  );

-- 출처는 하나라 두 칸이 함께 채워질 수 없다
ALTER TABLE player_seen_achievements
  ADD CONSTRAINT player_seen_achievements_single_source_check
  CHECK (num_nonnulls(earned_match_id, earned_session_id) <= 1);
