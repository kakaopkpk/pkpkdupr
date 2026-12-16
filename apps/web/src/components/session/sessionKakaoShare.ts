import { formatSessionDateTimePlace } from "./sessionTimeLabel";
import { formatKstShortDate } from "@/lib/format";
import type { KakaoShareRequest } from "@/lib/kakaoShare";
import type { MatchSessionDetailInfo } from "@/lib/matchSessions";

/**
 * 세션 카카오톡 공유 카드. 템플릿은 Kakao Developers에 저장해 두고(docs/deploy.md "카카오톡 공유") 인자만 넘긴다.
 * 인자는 TITLE·DESCRIPTION·SESSION_ID이고, 카드 링크(`/sessions/${SESSION_ID}`)는 템플릿이 만든다.
 */

/** 세션 초대. 버튼 "참여하기"가 `?join=1`로 열어 자동 참여한다 */
export const SESSION_INVITE_TEMPLATE_ID = 140046;
/** 세션 결과. 버튼 "결과 보기" */
export const SESSION_RESULT_TEMPLATE_ID = 140047;

export const KAKAO_SHARE_FAILED_MESSAGE = "카카오톡 공유를 열지 못했어요";

type SessionShareSource = Pick<
  MatchSessionDetailInfo,
  | "id"
  | "name"
  | "kind"
  | "date"
  | "dateKey"
  | "startTime"
  | "endTime"
  | "location"
  | "capacity"
  | "participants"
>;

/** 결과 카드 숫자. 세션 리포트(`report.session`)와 같은 값을 쓴다 */
export interface SessionResultCounts {
  participantCount: number;
  matchCount: number;
}

const joinParts = (parts: (string | null | undefined)[]) =>
  parts.filter(Boolean).join(" · ");

const getKindPrefix = (session: Pick<SessionShareSource, "kind">) =>
  session.kind === "tournament" ? "대회" : null;

/**
 * 초대 카드 본문: 날짜·시간 → 장소 → 정원. 대회면 맨 앞에 "대회".
 * 공유한 뒤 바뀌는 지금 참여 수는 넣지 않는다
 */
export const getSessionInviteDescription = (session: SessionShareSource) =>
  joinParts([
    getKindPrefix(session),
    formatSessionDateTimePlace(session),
    session.capacity != null ? `정원 ${session.capacity}명` : null,
  ]);

/** 결과 카드 본문: 날짜 · n명 참여 · n경기. 대회면 맨 앞에 "대회" */
export const getSessionResultDescription = (
  session: SessionShareSource,
  counts: SessionResultCounts,
) =>
  joinParts([
    getKindPrefix(session),
    formatKstShortDate(new Date(session.date)),
    `${counts.participantCount}명 참여`,
    `${counts.matchCount}경기`,
  ]);

/**
 * 세션 상세 머리 공유 아이콘이 여는 카드. 끝나기 전이면 초대, 끝났으면 결과다.
 * 결과 숫자는 리포트 값이고, 리포트가 없으면(완료 경기 없이 끝남) 참여자 수와 0경기다
 */
export const buildSessionKakaoShare = (
  session: SessionShareSource,
  result: { isEnded: false } | { isEnded: true; counts: SessionResultCounts | null },
): KakaoShareRequest => {
  if (!result.isEnded) {
    return {
      templateId: SESSION_INVITE_TEMPLATE_ID,
      templateArgs: {
        TITLE: session.name,
        DESCRIPTION: getSessionInviteDescription(session),
        SESSION_ID: session.id,
      },
    };
  }
  return {
    templateId: SESSION_RESULT_TEMPLATE_ID,
    templateArgs: {
      TITLE: session.name,
      DESCRIPTION: getSessionResultDescription(
        session,
        result.counts ?? {
          participantCount: session.participants.length,
          matchCount: 0,
        },
      ),
      SESSION_ID: session.id,
    },
  };
};

/** 공유 아이콘 이름. 끝나기 전은 초대, 끝난 세션은 결과 공유다 */
export const getSessionKakaoShareLabel = (isEnded: boolean) =>
  isEnded ? "카카오톡으로 결과 공유" : "카카오톡으로 초대";
