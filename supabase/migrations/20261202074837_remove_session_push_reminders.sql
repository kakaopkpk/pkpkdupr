-- 정기 세션 푸시 알림 기능 제거: 발송 예약 작업과 구독·발송 기록 테이블을 지운다.
SELECT cron.unschedule('session-reminders')
WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'session-reminders');

DROP TABLE IF EXISTS session_reminder_logs;
DROP TABLE IF EXISTS push_subscriptions;
