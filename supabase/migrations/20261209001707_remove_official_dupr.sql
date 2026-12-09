-- 공식 DUPR 반영 기능 제거: 조정 기록 테이블과 조정 재계산이 남긴 평점 변경 로그를 지운다.
-- 평점 값 자체는 배포 뒤 관리자 전체 재계산(또는 다음 완료 경기 수정·삭제의 재계산)이 경기 기록만으로 다시 만든다.
DELETE FROM player_rating_change_logs
WHERE source = 'official_adjustment_recalculation';

DROP TABLE IF EXISTS official_dupr_adjustment_logs;
