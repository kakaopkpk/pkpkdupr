import React from "react";
import { LivePill } from "@/components/ui/Badges";
import { buttonPressClassName, rowPressClassName } from "@/components/ui/Button";
import { CheckIcon, ChevronRightIcon, TrophyIcon } from "@/components/ui/Icons";
import { PlayerAvatar } from "@/components/ui/PlayerAvatar";
import { cx } from "@/components/ui/cx";
import {
  getSessionKindShortLabel,
  type MatchSessionDetailInfo,
} from "@/lib/matchSessions";
import PickleballIllustration from "./PickleballIllustration";
import TrophyIllustration from "./TrophyIllustration";
import { formatSessionParticipantsLabel } from "./sessionCapacity";
import { formatSessionTimePlace } from "./sessionTimeLabel";

const MAX_VISIBLE_AVATARS = 4;
const AVATAR_SIZE = 28;

export type ParticipationAction = "join" | "leave";

/** 참여자 줄 색. 블루·남색 카드는 카드 바탕색 링·흰 글자, 끝난 세션 흰 카드(세션 상세 머리)는 흰 링·회색 글자 */
type ParticipantsRowTone = "primary" | "deep" | "light";

const PARTICIPANTS_ROW_TONES: Record<
  ParticipantsRowTone,
  { ring: string; rest: string; label: string; chevron: string }
> = {
  primary: {
    ring: "var(--color-pk-primary)",
    rest: "bg-white/[0.22]",
    label: "text-white/90",
    chevron: "",
  },
  deep: {
    ring: "var(--color-pk-deep)",
    rest: "bg-white/[0.22]",
    label: "text-white/90",
    chevron: "",
  },
  light: {
    ring: "var(--color-white)",
    rest: "bg-pk-bg text-pk-sub",
    label: "text-pk-sub",
    chevron: "text-pk-quiet",
  },
};

/**
 * 참여자 줄: 아바타 최대 4개 + "+N" + 라벨. onPress가 있으면 눌러 참여자 시트를 열고 라벨 끝에 화살표가 붙는다.
 * 블루 카드와 끝난 세션 흰 카드(세션 상세 머리)가 같이 쓴다
 */
export const ParticipantsRow: React.FC<{
  participants: MatchSessionDetailInfo["participants"];
  label: string;
  tone: ParticipantsRowTone;
  onPress?: () => void;
  className?: string;
}> = ({ participants, label, tone, onPress, className }) => {
  const colors = PARTICIPANTS_ROW_TONES[tone];
  const visible = participants.slice(0, MAX_VISIBLE_AVATARS);
  const restCount = participants.length - visible.length;
  const ring = `0 0 0 2px ${colors.ring}`;
  const content = (
    <>
      <span aria-hidden="true" className="inline-flex">
        {visible.map((participant, index) => (
          <span
            key={participant.id}
            className={cx("inline-flex rounded-full", index > 0 && "-ml-1.5")}
            style={{ boxShadow: ring }}
          >
            <PlayerAvatar player={participant} size={AVATAR_SIZE} />
          </span>
        ))}
        {restCount > 0 ? (
          <span
            className={cx(
              "-ml-1.5 inline-flex size-7 items-center justify-center rounded-full text-pk-12 font-bold tabular-nums",
              colors.rest,
            )}
            style={{ boxShadow: ring }}
          >
            +{restCount}
          </span>
        ) : null}
      </span>
      <span
        className={cx(
          "inline-flex items-center gap-0.5 text-pk-13 font-bold tabular-nums",
          colors.label,
        )}
      >
        {label}
        {onPress ? (
          <ChevronRightIcon className={cx("size-3.5 shrink-0", colors.chevron)} />
        ) : null}
      </span>
    </>
  );
  const rowClassName = cx(
    "flex min-h-11 items-center gap-2.5 text-left",
    className,
  );

  return onPress ? (
    <button
      type="button"
      onClick={onPress}
      className={cx(rowClassName, rowPressClassName)}
    >
      {content}
    </button>
  ) : (
    <div className={rowClassName}>{content}</div>
  );
};

/** 첫 줄 세션 종류 칩. 대회는 금색 "트로피 + 대회" */
const SessionKindChip: React.FC<{ kind: MatchSessionDetailInfo["kind"] }> = ({
  kind,
}) =>
  kind === "tournament" ? (
    <span className="inline-flex items-center gap-1 rounded-full bg-pk-gold px-2.5 py-[3px] text-pk-12 font-extrabold text-pk-ink">
      <TrophyIcon size={12} strokeWidth={2.4} />
      {getSessionKindShortLabel(kind)}
    </span>
  ) : (
    <span className="rounded-full bg-white/[0.18] px-2.5 py-[3px] text-pk-12 font-bold">
      {getSessionKindShortLabel(kind)}
    </span>
  );

/** 오른쪽 위 장식(피클볼·트로피) 자리 */
const decorationClassName =
  "pointer-events-none absolute -top-[62px] -right-[54px]";

/**
 * 세션 블루 카드 틀: 첫 줄(종류 칩 "정기"/"회원"/"대회" → 남은 날 → 오른쪽 끝 trailing) → 이름·메타
 * → 참여자 줄(onOpenParticipants가 있으면 누르면 참여자 시트) → children(버튼, 없으면 참여자 줄로 끝난다).
 * 오른쪽 위에 피클볼 장식이 걸친다. 대회 세션은 남색(pk-deep) 바탕·금색 칩·연한 트로피 장식이다.
 * onPress가 있으면 카드 빈 곳(안의 버튼 제외)을 눌러 부르고, 키보드·스크린리더용 숨은 버튼을 따로 둔다.
 * 홈 다음 세션·진행 중 세션 카드와 일정 탭 세션 카드가 같이 쓴다
 */
export const SessionBlueCard: React.FC<{
  session: MatchSessionDetailInfo;
  /** "D-1" | "D-Day" | "종료". 진행 중 세션은 없다 */
  dDayLabel?: string;
  /** 첫 줄 오른쪽 끝(LIVE 등) */
  trailing?: React.ReactNode;
  meta: string;
  /** "9명 참여 예정" | "9명 참여" | "5/8명 참여 예정"(formatSessionParticipantsLabel) */
  participantsLabel: string;
  /** 참여자 줄을 누르면. 생략하면 참여자 줄은 누를 수 없는 줄이다 */
  onOpenParticipants?: () => void;
  /** 카드 빈 곳을 누르면(안의 버튼 제외). 세션 상세 열기에 쓴다 */
  onPress?: () => void;
  children?: React.ReactNode;
  className?: string;
}> = ({
  session,
  dDayLabel,
  trailing,
  meta,
  participantsLabel,
  onOpenParticipants,
  onPress,
  children,
  className,
}) => {
  const isTournament = session.kind === "tournament";

  return (
    <article
      onClick={
        onPress
          ? (event) => {
              // 안의 버튼(참여·참여자 줄·숨은 버튼)은 각자 처리한다
              const target = event.target as HTMLElement;
              if (target.closest("button, a")) return;
              onPress();
            }
          : undefined
      }
      className={cx(
        "relative overflow-hidden rounded-pk-lg text-white",
        isTournament ? "bg-pk-deep" : "bg-pk-primary",
        onPress && "cursor-pointer",
        onPress && rowPressClassName,
        className,
      )}
    >
      {isTournament ? (
        <TrophyIllustration className={decorationClassName} />
      ) : (
        <PickleballIllustration className={decorationClassName} />
      )}
      {/* 장식 위에 그려지도록 내용은 relative로 쌓는다 */}
      <div className="relative flex flex-col gap-4 px-5 pt-[22px] pb-5">
        {onPress ? (
          <button type="button" onClick={onPress} className="sr-only">
            {session.name} 자세히 보기
          </button>
        ) : null}
        <div className="flex items-center gap-2">
          <SessionKindChip kind={session.kind} />
          {dDayLabel ? (
            <span className="text-pk-13 font-extrabold tabular-nums">
              {dDayLabel}
            </span>
          ) : null}
          {trailing ? <span className="ml-auto flex">{trailing}</span> : null}
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <h2 className="truncate text-pk-26 font-extrabold tracking-[-0.02em]">
            {session.name}
          </h2>
          <span className="truncate text-pk-13 text-white/85 tabular-nums">
            {meta}
          </span>
        </div>
        <ParticipantsRow
          participants={session.participants}
          label={participantsLabel}
          tone={isTournament ? "deep" : "primary"}
          onPress={onOpenParticipants}
          className="-my-1.5"
        />
        {children}
      </div>
    </article>
  );
};

/** 블루 카드 위 큰 버튼(52px) 공통 틀 */
const blueCardButtonClassName = cx(
  "flex h-[52px] items-center rounded-pk-sm disabled:opacity-60",
  buttonPressClassName,
);

/** 블루 카드 위 흰 바탕·블루 글자 큰 버튼(참여하기·진행 화면 보기) */
export const BlueCardSolidButton: React.FC<{
  onPress: () => void;
  disabled?: boolean;
  children: React.ReactNode;
}> = ({ onPress, disabled, children }) => (
  <button
    type="button"
    onClick={onPress}
    disabled={disabled}
    className={cx(
      blueCardButtonClassName,
      "justify-center gap-1 bg-white text-pk-15 font-extrabold text-pk-primary",
    )}
  >
    {children}
  </button>
);

/**
 * 오늘 진행 중 세션 블루 카드. 칩 줄 오른쪽 끝에 LIVE가 붙고, 참여·참여 취소는 진행 화면(홈 탭)에서 한다.
 * 일정 탭은 onOpenLive를 넘겨 "진행 화면 보기" 버튼을 두고, 진행 화면인 홈은 넘기지 않아 버튼 없이 그린다.
 * onPress를 넘기면 카드 빈 곳을 눌러 세션 상세를 연다. children은 참여자 줄 아래(버튼 위)에 둔다
 */
export const LiveSessionCard: React.FC<{
  session: MatchSessionDetailInfo;
  onOpenParticipants: () => void;
  onOpenLive?: () => void;
  onPress?: () => void;
  children?: React.ReactNode;
}> = ({ session, onOpenParticipants, onOpenLive, onPress, children }) => (
  <SessionBlueCard
    session={session}
    trailing={<LivePill />}
    meta={formatSessionTimePlace(session)}
    participantsLabel={formatSessionParticipantsLabel(session, true)}
    onOpenParticipants={onOpenParticipants}
    onPress={onPress}
  >
    {children}
    {onOpenLive ? (
      <BlueCardSolidButton onPress={onOpenLive}>
        진행 화면 보기
        <ChevronRightIcon className="size-4 shrink-0" />
      </BlueCardSolidButton>
    ) : null}
  </SessionBlueCard>
);

/**
 * 참여 중이면 "✓ 참여 중 … 취소" 버튼 하나(누르면 참여 취소), 아니면 참여하기.
 * 참여하지 않았고 정원이 찼으면(isFull) 참여하기 자리에 꺼진 "정원 마감" 버튼을 둔다(서버도 409).
 * 요청 중에는 버튼을 막고 진행 문구를 보인다. 내가 이 세션 진행 중 경기에 있으면(isPlaying) 참여 취소를 막는다(서버도 409)
 */
export const ParticipationControls: React.FC<{
  isJoined: boolean;
  pendingAction: ParticipationAction | null;
  onJoin: () => void;
  onLeave: () => void;
  isPlaying?: boolean;
  isFull?: boolean;
}> = ({
  isJoined,
  pendingAction,
  onJoin,
  onLeave,
  isPlaying = false,
  isFull = false,
}) => {
  const isPending = pendingAction !== null;
  // 참여하는 중에 정원이 차도(남이 먼저 들어옴) 요청 결과가 올 때까지는 진행 문구를 둔다
  if (!isJoined && isFull && pendingAction !== "join") {
    return (
      <button
        type="button"
        disabled
        className={cx(
          blueCardButtonClassName,
          "justify-center bg-white/[0.14] text-pk-15 font-extrabold text-white/60 disabled:opacity-100",
        )}
      >
        정원 마감
      </button>
    );
  }
  if (!isJoined) {
    return (
      <BlueCardSolidButton onPress={onJoin} disabled={isPending}>
        {pendingAction === "join" ? "참여하는 중…" : "참여하기"}
      </BlueCardSolidButton>
    );
  }
  const isLeaving = pendingAction === "leave";
  return (
    <button
      type="button"
      onClick={onLeave}
      disabled={isPending || isPlaying}
      aria-label={
        isLeaving
          ? undefined
          : isPlaying
            ? "참여 중, 경기 중에는 참여를 취소할 수 없어요"
            : "참여 중, 누르면 참여 취소"
      }
      className={cx(
        blueCardButtonClassName,
        "justify-between gap-2 bg-white/[0.14] px-4 text-white",
      )}
    >
      <span className="inline-flex items-center gap-1.5 text-pk-15 font-extrabold">
        <CheckIcon />
        참여 중
      </span>
      <span className="text-pk-13 font-bold text-white/80">
        {isLeaving ? "취소하는 중…" : "취소"}
      </span>
    </button>
  );
};

/** 카드 아래 참여 변경 오류 문구 */
export const ParticipationError: React.FC<{ error: string | null }> = ({
  error,
}) =>
  error ? (
    <p role="alert" className="px-1 text-pk-13 font-medium text-pk-down">
      {error}
    </p>
  ) : null;
