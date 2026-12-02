-- 정기 세션 알림(Web Push).
-- 회원 기기의 푸시 구독과 세션별 알림 발송 기록을 저장하고, 매일 발송하는 예약 작업을 등록한다.

-- 푸시 구독. 회원이 기기(브라우저)마다 하나씩 가진다. endpoint는 기기 구독마다 고유하다.
-- 같은 기기에서 다른 회원이 로그인해 다시 등록하면 그 회원에게로 옮긴다.
CREATE TABLE push_subscriptions (
  endpoint TEXT NOT NULL
    CONSTRAINT push_subscriptions_pkey PRIMARY KEY,
  player_id VARCHAR(255) NOT NULL
    CONSTRAINT push_subscriptions_player_id_fkey REFERENCES players (id) ON DELETE CASCADE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  created_at BIGINT NOT NULL
);
CREATE INDEX push_subscriptions_player_id_idx
  ON push_subscriptions (player_id);

-- 세션 알림 발송 기록. (세션, 회원, 종류)마다 한 번만 보낸다. 전송 전에 먼저 넣어 동시 실행에서도 한 번만 보낸다.
-- day_before=하루 전 알림, same_day=당일 알림.
CREATE TABLE session_reminder_logs (
  session_id VARCHAR(255) NOT NULL
    CONSTRAINT session_reminder_logs_session_id_fkey REFERENCES match_sessions (id) ON DELETE CASCADE,
  player_id VARCHAR(255) NOT NULL
    CONSTRAINT session_reminder_logs_player_id_fkey REFERENCES players (id) ON DELETE CASCADE,
  kind VARCHAR(16) NOT NULL
    CONSTRAINT session_reminder_logs_kind_check CHECK (kind IN ('day_before', 'same_day')),
  sent_at BIGINT NOT NULL,
  CONSTRAINT session_reminder_logs_pkey PRIMARY KEY (session_id, player_id, kind)
);
CREATE INDEX session_reminder_logs_player_id_idx
  ON session_reminder_logs (player_id);

-- 기존 테이블과 같이 RLS on·정책 없음(기본 거부). DB 접근은 서버만 한다.
ALTER TABLE push_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE session_reminder_logs ENABLE ROW LEVEL SECURITY;

-- 정기 세션 알림 보내기: 매일 KST 10:00(UTC 01:00).
-- 호출 주소·시크릿은 regular-sessions 작업과 같이 Vault에서 읽고, 둘 중 하나라도 없으면 요청하지 않는다(docs/deploy.md 3-2).
SELECT cron.schedule(
  'session-reminders',
  '0 1 * * *',
  $$
  SELECT net.http_post(
    url := secrets.project_url || '/functions/v1/api/cron/session-reminders',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', secrets.cron_secret
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 120000
  )
  FROM (
    SELECT
      (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'project_url') AS project_url,
      (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'cron_secret') AS cron_secret
  ) AS secrets
  WHERE secrets.project_url IS NOT NULL
    AND secrets.cron_secret IS NOT NULL;
  $$
);
