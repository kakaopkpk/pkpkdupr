import type { ManagedMatchSession } from "@pkpkdupr/shared/match";
import type { Player } from "@pkpkdupr/shared/player";
import {
  getSessionReminderTag,
  SESSION_REMINDER_TITLES,
  type PushNotificationPayload,
  type SessionReminderCronResult,
  type SessionReminderKind,
  type SessionRemindersCronResponse,
} from "@pkpkdupr/shared/push";
import {
  addKstDays,
  kstDateKeyToDate,
  REGULAR_SESSION_START_HOUR,
  toKstDateKey,
} from "@pkpkdupr/shared/session";
import type {
  PushSubscriptionRepository,
  SessionReminderLogRepository,
} from "@pkpkdupr/db";
import type { WebPushSender } from "./WebPushClient";

/**
 * 매일 예약 작업(POST /api/cron/session-reminders)이 정기 세션 알림을 보낸다. 규칙은 docs/product.md "알림".
 * - 하루 전 알림(day_before): 내일(KST) 정기 세션
 * - 당일 알림(same_day): 오늘(KST) 정기 세션, 세션 시작 전에만
 * 대상은 그 세션에 참여하지 않은 활성 정회원 중 푸시 구독이 있는 회원이다. 정기 세션은 만들지 않는다.
 */

export interface SessionReminderCronDeps {
  now: Date;
  sender: WebPushSender;
  /** 그 KST 날짜의 세션(만들지 않음) */
  findSessionsByDateKey: (dateKey: string) => Promise<ManagedMatchSession[]>;
  /** 활성 회원(게스트 포함) */
  getActivePlayers: () => Promise<Player[]>;
  subscriptions: Pick<PushSubscriptionRepository, "findByPlayerIds" | "deleteByEndpoint">;
  reminderLogs: Pick<SessionReminderLogRepository, "claim">;
}

const emptyResult = (
  kind: SessionReminderKind,
  dateKey: string,
  sessionId: string | null,
  skipped: SessionReminderCronResult["skipped"],
): SessionReminderCronResult => ({
  kind,
  dateKey,
  sessionId,
  skipped,
  notifiedPlayers: 0,
  sent: 0,
  failed: 0,
  removedSubscriptions: 0,
});

/**
 * 알림 유효 시간(초). 하루 전 알림은 보낸 날 자정(KST), 당일 알림은 세션 시작까지다.
 * 늦게 켠 기기가 이미 지난 알림을 받지 않게 한다
 */
export const getSessionReminderTtlSeconds = (
  kind: SessionReminderKind,
  now: Date,
): number => {
  const todayKey = toKstDateKey(now);
  const expiresAt =
    kind === "day_before"
      ? kstDateKeyToDate(addKstDays(todayKey, 1))
      : kstDateKeyToDate(todayKey, REGULAR_SESSION_START_HOUR);
  return Math.max(0, Math.floor((expiresAt.getTime() - now.getTime()) / 1000));
};

const runReminder = async (
  kind: SessionReminderKind,
  deps: SessionReminderCronDeps,
  loadActivePlayers: () => Promise<Player[]>,
): Promise<SessionReminderCronResult> => {
  const { now, sender, subscriptions, reminderLogs } = deps;
  const todayKey = toKstDateKey(now);
  const dateKey = kind === "day_before" ? addKstDays(todayKey, 1) : todayKey;

  // 회원·대회 세션은 대상이 아니다. 정기 세션은 날짜당 하나다
  const session = (await deps.findSessionsByDateKey(dateKey)).find(
    (candidate) => candidate.kind === "regular",
  );
  if (!session) {
    return emptyResult(kind, dateKey, null, "no_session");
  }
  if (
    kind === "same_day" &&
    now.getTime() >= kstDateKeyToDate(dateKey, REGULAR_SESSION_START_HOUR).getTime()
  ) {
    return emptyResult(kind, dateKey, session.id, "session_started");
  }

  // 참여 여부는 지금 읽은 세션 참여자로 판정한다(하루 전 알림 뒤 참여한 회원은 당일 알림을 받지 않는다)
  const participantIds = new Set(session.participantIds);
  const targetPlayerIds = (await loadActivePlayers())
    .filter(
      (player) =>
        !player.isGuest &&
        player.status === "active" &&
        !participantIds.has(player.id),
    )
    .map((player) => player.id);
  const targetSubscriptions = await subscriptions.findByPlayerIds(targetPlayerIds);
  const subscribedPlayerIds = [
    ...new Set(targetSubscriptions.map((subscription) => subscription.playerId)),
  ];

  // 전송 전에 발송 기록을 선점한다. 이미 기록이 있는 회원(같은 날 다시 돈 실행)은 빠진다
  const claimedPlayerIds = new Set(
    await reminderLogs.claim(session.id, kind, subscribedPlayerIds, now),
  );
  const result = emptyResult(kind, dateKey, session.id, null);
  result.notifiedPlayers = claimedPlayerIds.size;
  if (claimedPlayerIds.size === 0) {
    return result;
  }

  const payload: PushNotificationPayload = {
    title: SESSION_REMINDER_TITLES[kind],
    tag: getSessionReminderTag(session.id, kind),
  };
  const body = JSON.stringify(payload);
  const ttlSeconds = getSessionReminderTtlSeconds(kind, now);

  // Edge 요청당 CPU 시간 제한이 있어 구독 전송은 모두 병렬로 한다
  await Promise.all(
    targetSubscriptions
      .filter((subscription) => claimedPlayerIds.has(subscription.playerId))
      .map(async (subscription) => {
        const sendResult = await sender.send(subscription, body, { ttlSeconds });
        if (sendResult.ok) {
          result.sent += 1;
          return;
        }
        result.failed += 1;
        if (!sendResult.expired) {
          console.error(
            `[CRON] 세션 알림 전송 실패 kind=${kind} player=${subscription.playerId} status=${sendResult.status ?? "-"}`,
            sendResult.message,
          );
          return;
        }
        try {
          await subscriptions.deleteByEndpoint(subscription.endpoint);
          result.removedSubscriptions += 1;
        } catch (error) {
          console.error("[CRON] 만료된 푸시 구독 삭제 실패", error);
        }
      }),
  );
  return result;
};

export const runSessionReminderCron = async (
  deps: SessionReminderCronDeps,
): Promise<SessionRemindersCronResponse> => {
  // 두 종류가 같은 회원 목록을 쓰므로 처음 필요할 때 한 번만 읽는다. 읽기에 실패하면 다음 종류가 다시 읽는다
  let activePlayers: Promise<Player[]> | null = null;
  const loadActivePlayers = () =>
    (activePlayers ??= deps.getActivePlayers().catch((error: unknown) => {
      activePlayers = null;
      throw error;
    }));
  // 두 종류는 서로 독립이라 한쪽이 실패해도 다른 쪽은 보낸다. 실패가 있으면 둘 다 돈 뒤 첫 오류를 던진다
  const settle = async (kind: SessionReminderKind) => {
    try {
      return { ok: true as const, result: await runReminder(kind, deps, loadActivePlayers) };
    } catch (error) {
      console.error(`[CRON] 세션 알림 실패 kind=${kind}`, error);
      return { ok: false as const, error };
    }
  };
  const dayBefore = await settle("day_before");
  const sameDay = await settle("same_day");
  if (!dayBefore.ok) throw dayBefore.error;
  if (!sameDay.ok) throw sameDay.error;
  return { dayBefore: dayBefore.result, sameDay: sameDay.result };
};
