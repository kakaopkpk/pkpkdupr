import React, { useCallback, useEffect, useMemo, useState } from "react";
import { getMatchRatingLockReason } from "@pkpkdupr/shared/match";
import { MATCHMAKING_PLAYERS_PER_COURT } from "@pkpkdupr/shared/matchmaking";
import BottomSheet from "@/components/BottomSheet";
import HoldToConfirmButton from "@/components/HoldToConfirmButton";
import { PkButton } from "@/components/ui/Button";
import { CheckMark } from "@/components/ui/CheckMark";
import { PlayerAvatar } from "@/components/ui/PlayerAvatar";
import { RatedMatchRow } from "@/components/ui/RatedMatchRow";
import { SheetTitle } from "@/components/ui/SheetTitle";
import { cx } from "@/components/ui/cx";
import { useAuth } from "@/context/AuthContext";
import { useInvalidateData } from "@/context/DataSyncContext";
import { useLiveSession } from "@/context/LiveSessionContext";
import { useTabNavigation } from "@/context/TabNavigationContext";
import { useLayerDepth } from "@/hooks/useLayerDepth";
import { useMinuteClock } from "@/hooks/useMinuteClock";
import { prefersReducedMotion } from "@/hooks/useSheetDrag";
import {
  startRecommendedMatches,
  type MatchSessionDetailInfo,
} from "@/lib/matchSessions";
import {
  RECOMMENDED_GUEST_COURT_NOTE,
  resolveRatedSelection,
} from "@/lib/ratedMatch";
import { findRecommendedStartMatches } from "@/lib/recommendedStart";
import { getMatchPlayerIds } from "@/types/match";
import RecommendedCourtBoard from "./RecommendedCourtBoard";
import {
  getRevealDurationMs,
  REVEAL_SETTLE_MS,
  orderMyCourtFirst,
  toBoardCourt,
  type BoardCourt,
} from "./recommendedMatch.utils";

/** 홈 탭 깊이 스택에 쌓는 id. 셸이 시트가 열려 있는지 볼 때도 쓴다 */
export const RECOMMENDED_MATCH_SHEET_DEPTH_ID = "recommended-match-sheet";
const DEPTH_ID = RECOMMENDED_MATCH_SHEET_DEPTH_ID;
const SHEET_LAYER = 70;
const START_FAILURE_MESSAGE = "경기를 시작하지 못했어요. 다시 시도해 주세요";

type Participant = MatchSessionDetailInfo["participants"][number];

/** 시작한 경기 결과. starterUsername이 있으면 남이 시작한 매칭이다 */
interface MatchResult {
  courts: BoardCourt[];
  restingPlayers: Participant[];
  starterUsername: string | null;
}

/** 연출 중 제목. 점 세 개가 차례로 깜빡인다 */
const MatchingTitle: React.FC = () => (
  <>
    매칭하는 중
    <span aria-hidden="true">
      <span className="pk-match-dot">.</span>
      <span className="pk-match-dot">.</span>
      <span className="pk-match-dot">.</span>
    </span>
  </>
);

const SheetHeading: React.FC<{
  children: React.ReactNode;
  sub?: string;
}> = ({ children, sub }) => (
  <BottomSheet.Header>
    <SheetTitle title={children} sub={sub} />
  </BottomSheet.Header>
);

/**
 * 시트 내용. 참여자 확인(pick) → 연출(revealing) → 결과(done) 순서이고, 열 때마다 새로 마운트해 고른 것을 기억하지 않는다.
 * 시트가 열린 동안 남이 이 세션에서 추천 매칭을 시작하면(세션의 lastRecommendedStart가 새 값으로 바뀜) 고르던 것을 버리고 그 경기의 연출·결과로 바뀐다.
 * 남이 직접 시작한 경기(경기 시작·한 판 더)로는 바뀌지 않는다
 */
const RecommendedMatchSheetContent: React.FC<{
  session: MatchSessionDetailInfo;
  sessionWinStreaks?: ReadonlyMap<string, number>;
  onClose: () => void;
  onBusyChange: (isBusy: boolean) => void;
}> = ({ session, sessionWinStreaks, onClose, onBusyChange }) => {
  const { player } = useAuth();
  const playerId = player?.id;
  const live = useLiveSession();
  const invalidateData = useInvalidateData();
  const { inProgressMatches, inProgressWinStreaks } = live;

  const [excludedIds, setExcludedIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [isStarting, setIsStarting] = useState(false);
  const [hasStartFailed, setHasStartFailed] = useState(false);
  const [result, setResult] = useState<MatchResult | null>(null);
  // 회원이 고른 평점 반영 값(기본 꺼짐). 정기 세션 8시 이후 켬 고정이 풀리면 이 값으로 돌아간다
  const [ratedChoice, setRatedChoice] = useState(false);
  const now = useMinuteClock();
  const [isRevealing, setIsRevealing] = useState(false);
  // 결과가 보인 직후. 판의 연출 클래스를 잠깐 더 남겨 VS 원·유형 알약이 끝까지 나타나게 한다
  const [isSettling, setIsSettling] = useState(false);
  // 시트를 열 때 세션에 남아 있던 추천 매칭 시작. 이 값이 바뀌면 그 뒤 누가 추천 매칭을 시작한 것이다
  const [initialStartedAt] = useState(
    () => session.lastRecommendedStart?.startedAt ?? null,
  );

  const busyIds = useMemo(
    () => new Set(inProgressMatches.flatMap(getMatchPlayerIds)),
    [inProgressMatches],
  );
  const waiting = session.participants.filter(
    (participant) => !busyIds.has(participant.id),
  );
  const busy = session.participants.filter((participant) =>
    busyIds.has(participant.id),
  );
  const checkedWaiting = waiting.filter(
    (participant) => !excludedIds.has(participant.id),
  );
  const checkedCount = checkedWaiting.length;
  // 게스트는 코트마다 들어가는 사람이 달라 잠그지 않는다. 서버가 게스트 코트만 미반영으로 만든다
  const ratedSelection = resolveRatedSelection(
    ratedChoice,
    getMatchRatingLockReason({
      hasGuest: false,
      sessionKind: session.kind,
      startsAt: now,
    }),
  );
  const ratedNote = checkedWaiting.some((participant) => participant.isGuest)
    ? RECOMMENDED_GUEST_COURT_NOTE
    : ratedSelection.lockLabel;

  const showResult = useCallback((next: MatchResult) => {
    setResult(next);
    setIsRevealing(!prefersReducedMotion());
  }, []);

  // 연출은 서버 응답이 빨리 와도 끝까지 보인 뒤 결과로 넘어간다
  useEffect(() => {
    if (!result || !isRevealing) return undefined;
    const timer = window.setTimeout(() => {
      setIsRevealing(false);
      setIsSettling(true);
    }, getRevealDurationMs(result.courts));
    return () => window.clearTimeout(timer);
  }, [isRevealing, result]);

  useEffect(() => {
    if (!isSettling) return undefined;
    const timer = window.setTimeout(
      () => setIsSettling(false),
      REVEAL_SETTLE_MS,
    );
    return () => window.clearTimeout(timer);
  }, [isSettling]);

  // 남의 매칭 감지. 내 결과가 이미 보이면 바꾸지 않는다
  const lastStart = session.lastRecommendedStart;
  useEffect(() => {
    if (result || !lastStart || lastStart.startedAt === initialStartedAt) {
      return;
    }
    const isMine = lastStart.playerId === playerId;
    // 내 시작은 응답으로 결과를 보인다. 응답을 받지 못했지만 서버가 내 경기를 만든 경우만 여기서 보인다
    // (실패로 두면 다시 눌러도 "다른 경기 중"으로 거절된다)
    if (isMine && !hasStartFailed) return;
    const started = findRecommendedStartMatches(
      inProgressMatches,
      session.id,
      lastStart,
    );
    if (started.length === 0) return;
    showResult({
      courts: orderMyCourtFirst(
        started.map((match) => toBoardCourt(match, null, inProgressWinStreaks)),
        playerId,
      ),
      restingPlayers: session.participants.filter(
        (participant) => !busyIds.has(participant.id),
      ),
      starterUsername: isMine ? null : lastStart.username,
    });
  }, [
    busyIds,
    hasStartFailed,
    inProgressMatches,
    inProgressWinStreaks,
    initialStartedAt,
    lastStart,
    playerId,
    result,
    session.id,
    session.participants,
    showResult,
  ]);

  const start = async () => {
    if (isStarting) return;
    setIsStarting(true);
    setHasStartFailed(false);
    onBusyChange(true);
    try {
      const response = await startRecommendedMatches(
        session.id,
        [...excludedIds],
        ratedSelection.rated,
      );
      invalidateData(["matches"]);
      const restingIds = new Set(response.restingPlayerIds);
      showResult({
        courts: orderMyCourtFirst(
          response.matches.map((match) =>
            toBoardCourt(match, response.playerStats, inProgressWinStreaks),
          ),
          playerId,
        ),
        restingPlayers: session.participants.filter((participant) =>
          restingIds.has(participant.id),
        ),
        starterUsername: null,
      });
    } catch {
      // 다른 사람이 먼저 추천 매칭을 시작해 거절됐으면 진행 중 세션을 다시 읽어 그 사람의 매칭 화면으로 넘어간다.
      // 넘어가지 않으면(새 추천 매칭 시작이 없으면) 고른 것을 둔 채 실패만 알린다
      await live.reload().catch(() => undefined);
      setHasStartFailed(true);
    } finally {
      onBusyChange(false);
      setIsStarting(false);
    }
  };

  if (result) {
    const count = result.courts.length;
    const doneTitle =
      count > 1 ? `경기 ${count}개를 시작했어요` : "경기를 시작했어요";
    let revealFrom = 0;
    return (
      <>
        <SheetHeading>
          {result.starterUsername !== null ? (
            `${result.starterUsername}님이 매칭을 시작했어요`
          ) : isRevealing ? (
            <MatchingTitle />
          ) : (
            doneTitle
          )}
        </SheetHeading>
        {/* 판이 하나면 세로 가운데에 두고, 여러 개면 위에서부터 쌓아 본문만 스크롤한다 */}
        <BottomSheet.Body
          className={cx(
            "gap-3 pb-2",
            count > 1 ? "overflow-y-auto" : "justify-center pb-8",
          )}
        >
          {result.courts.map((court) => {
            const from = revealFrom;
            revealFrom += court.teams[0].length + court.teams[1].length;
            return (
              <RecommendedCourtBoard
                key={court.matchId}
                court={court}
                revealFrom={isRevealing || isSettling ? from : null}
                sessionWinStreaks={sessionWinStreaks}
              />
            );
          })}
          {result.restingPlayers.length > 0 ? (
            <p
              className={cx(
                "shrink-0 pt-2 text-center text-pk-13 text-pk-sub",
                isRevealing ? "invisible" : "animate-pk-fade-in motion-reduce:animate-none",
              )}
            >
              쉬는 사람{" "}
              {result.restingPlayers
                .map((participant) => participant.username)
                .join(" · ")}
            </p>
          ) : null}
        </BottomSheet.Body>
        <BottomSheet.Footer className="-mx-4 border-t border-pk-divider px-4">
          <PkButton
            variant="soft"
            size="lg"
            fullWidth
            disabled={isRevealing}
            className={cx(isRevealing && "invisible")}
            onClick={onClose}
          >
            닫기
          </PkButton>
        </BottomSheet.Footer>
      </>
    );
  }

  const toggle = (id: string) => {
    setExcludedIds((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  };
  const rowClassName =
    "flex h-[52px] items-center gap-2.5 rounded-pk-sm bg-pk-bg px-2.5 text-left";

  return (
    <>
      <SheetHeading sub={`현재 참여자: ${checkedCount}명`}>
        추천 매칭
      </SheetHeading>
      <BottomSheet.Body className="overflow-y-auto pb-2">
        <div className="grid shrink-0 grid-cols-2 gap-2 pt-0.5">
          {waiting.map((participant) => {
            const isChecked = !excludedIds.has(participant.id);
            return (
              <button
                key={participant.id}
                type="button"
                role="checkbox"
                aria-checked={isChecked}
                disabled={isStarting}
                onClick={() => toggle(participant.id)}
                className={cx(rowClassName, "text-pk-ink")}
              >
                <PlayerAvatar player={participant} size={32} />
                <span className="min-w-0 flex-1 truncate text-pk-15 font-bold">
                  {participant.username}
                </span>
                <CheckMark isChecked={isChecked} />
              </button>
            );
          })}
          {/* 고를 수 없는 사람(경기 중)만 아바타까지 흐리게 한다 */}
          {busy.map((participant) => (
            <div
              key={participant.id}
              aria-disabled="true"
              className={cx(rowClassName, "text-pk-muted")}
            >
              <span className="inline-flex opacity-45">
                <PlayerAvatar player={participant} size={32} />
              </span>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-pk-15 font-bold">
                  {participant.username}
                </span>
                <span className="text-pk-12">경기 중</span>
              </span>
            </div>
          ))}
        </div>
      </BottomSheet.Body>
      <BottomSheet.Footer className="-mx-4 flex flex-col gap-2.5 border-t border-pk-divider px-4">
        <RatedMatchRow
          rated={ratedSelection.rated}
          onRatedChange={setRatedChoice}
          isLocked={ratedSelection.isLocked}
          note={ratedNote}
        />
        {hasStartFailed && !isStarting ? (
          <p role="alert" className="px-1 text-pk-13 font-medium text-pk-down">
            {START_FAILURE_MESSAGE}
          </p>
        ) : null}
        <HoldToConfirmButton
          className="w-full"
          isDisabled={
            isStarting || checkedCount < MATCHMAKING_PLAYERS_PER_COURT
          }
          onComplete={() => void start()}
        >
          {isStarting ? "매칭하는 중…" : "길게 눌러 경기 시작"}
        </HoldToConfirmButton>
      </BottomSheet.Footer>
    </>
  );
};

/** 추천 매칭 시트. 높이는 단계가 바뀌어도 그대로다(고정 높이 바텀시트) */
const RecommendedMatchSheet: React.FC<{
  isOpen: boolean;
  session: MatchSessionDetailInfo;
  sessionWinStreaks?: ReadonlyMap<string, number>;
  onClose: () => void;
}> = ({ isOpen, session, sessionWinStreaks, onClose }) => {
  const { closeDepth } = useTabNavigation();
  const isLayerOpen = useLayerDepth({
    isOpen,
    tabKey: "home",
    depthId: DEPTH_ID,
    kind: "bottom-sheet",
    onClose,
  });
  // 서버 응답을 기다리는 동안은 끌어 닫거나 바깥을 눌러 닫지 못한다
  const [isBusy, setIsBusy] = useState(false);
  // 열 때마다 내용을 새로 마운트해 지난번에 고른 것·결과를 버린다
  const [openCount, setOpenCount] = useState(0);
  const [wasOpen, setWasOpen] = useState(isOpen);
  if (isOpen !== wasOpen) {
    setWasOpen(isOpen);
    if (isOpen) setOpenCount((count) => count + 1);
  }

  const close = useCallback(() => {
    if (!closeDepth("home", DEPTH_ID)) onClose();
  }, [closeDepth, onClose]);

  return (
    <BottomSheet
      isOpen={isOpen && isLayerOpen}
      onOpenChange={(open) => {
        if (!open) close();
      }}
      ariaLabel="추천 매칭"
      layer={SHEET_LAYER}
      isDismissable={!isBusy}
    >
      <RecommendedMatchSheetContent
        key={openCount}
        session={session}
        sessionWinStreaks={sessionWinStreaks}
        onClose={close}
        onBusyChange={setIsBusy}
      />
    </BottomSheet>
  );
};

export default RecommendedMatchSheet;
