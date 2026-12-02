/**
 * 정기 세션 알림(Web Push) 계약. 규칙은 docs/product.md "알림"이다.
 */

/** 알림 종류. day_before=하루 전 알림, same_day=당일 알림 */
export type SessionReminderKind = "day_before" | "same_day";

export const SESSION_REMINDER_KINDS: readonly SessionReminderKind[] = [
  "day_before",
  "same_day",
];

/** 알림 제목. 본문은 없다 */
export const SESSION_REMINDER_TITLES: Record<SessionReminderKind, string> = {
  day_before: "내일 정기운동이 있어요",
  same_day: "오늘 정기운동이 있어요",
};

/** 같은 세션·같은 종류 알림이 기기에서 겹치지 않도록 쓰는 알림 tag */
export const getSessionReminderTag = (
  sessionId: string,
  kind: SessionReminderKind,
): string => `session-reminder:${sessionId}:${kind}`;

/**
 * push payload(JSON). 서비스 워커(apps/web/public/push-handler.js)가 같은 모양을 읽는다.
 * 누르면 앱 홈이 열린다
 */
export interface PushNotificationPayload {
  title: string;
  tag: string;
}

/** GET /api/push/public-key 응답. VAPID 설정이 없으면 publicKey가 null이다(알림 기능 꺼짐) */
export interface PushPublicKeyResponse {
  publicKey: string | null;
}

/** PUT /api/me/push-subscriptions 요청. 브라우저 PushSubscription.toJSON()과 같은 모양이다 */
export interface PushSubscriptionRequest {
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
}

/** DELETE /api/me/push-subscriptions 요청 */
export interface PushSubscriptionDeleteRequest {
  endpoint: string;
}

/** POST /api/cron/session-reminders 응답의 종류별 결과 */
export interface SessionReminderCronResult {
  kind: SessionReminderKind;
  /** 대상 정기 세션 날짜(KST) */
  dateKey: string;
  /** 그날 정기 세션 id. 세션이 없으면 null이고 보내지 않는다 */
  sessionId: string | null;
  /** 보내지 않은 이유. no_session=그날 정기 세션 없음, session_started=세션 시작 시각이 지남(당일 알림) */
  skipped: "no_session" | "session_started" | null;
  /** 이번 실행에서 알림을 보낸(발송 기록을 선점한) 회원 수 */
  notifiedPlayers: number;
  /** 성공한 구독 전송 수 */
  sent: number;
  /** 실패한 구독 전송 수(만료 구독 포함) */
  failed: number;
  /** push 서비스가 404·410으로 답해 지운 구독 수 */
  removedSubscriptions: number;
}

/** POST /api/cron/session-reminders 응답 */
export interface SessionRemindersCronResponse {
  dayBefore: SessionReminderCronResult;
  sameDay: SessionReminderCronResult;
}
