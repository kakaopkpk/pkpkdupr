import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MATCHMAKING_PLAYERS_PER_COURT } from "@pkpkdupr/shared/matchmaking";
import BottomSheet from "@/components/BottomSheet";
import HoldToConfirmButton from "@/components/HoldToConfirmButton";
import { PkButton } from "@/components/ui/Button";
import { CheckIcon } from "@/components/ui/Icons";
import { PlayerAvatar } from "@/components/ui/PlayerAvatar";
import { cx } from "@/components/ui/cx";
import { useAuth } from "@/context/AuthContext";
import { useInvalidateData } from "@/context/DataSyncContext";
import { useLiveSession } from "@/context/LiveSessionContext";
import { useTabNavigation } from "@/context/TabNavigationContext";
import { useLayerDepth } from "@/hooks/useLayerDepth";
import { prefersReducedMotion } from "@/hooks/useSheetDrag";
import {
  startRecommendedMatches,
  type MatchSessionDetailInfo,
} from "@/lib/matchSessions";
import RecommendedCourtBoard from "./RecommendedCourtBoard";
import {
  findOthersNewSessionMatches,
  getBusyPlayerIds,
  getRevealDurationMs,
  orderMyCourtFirst,
  toBoardCourt,
  type BoardCourt,
} from "./recommendedMatch.utils";

const DEPTH_ID = "recommended-match-sheet";
const SHEET_LAYER = 70;
const START_FAILURE_MESSAGE = "경기를 시작하지 못했어요. 다시 시도해 주세요";

type Participant = MatchSessionDetailInfo["participants"][number];

/** 시작한 경기 결과. starterUsername이 있으면 남이 시작한 매칭이다 */
interface MatchResult {
  courts: BoardCourt[];
  restingPlayers: Participant[];
  starterUsername: string | null;
}

/** 22px 원형 체크. 고르면 블루, 아니면 빈 원 */
const CheckMark: React.FC<{ isChecked: boolean }> = ({ isChecked }) =>
  isChecked ? (
    <span
      aria-hidden="true"
      className="inline-flex size-[22px] shrink-0 items-center justify-center rounded-full bg-pk-primary text-white"
    >
      <CheckIcon size={12} />
    </span>
  ) : (
    <span
      aria-hidden="true"
      className="size-[22px] shrink-0 rounded-full shadow-[inset_0_0_0_2px_var(--color-pk-quiet)]"
    />
  );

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
    <div className="flex min-w-0 flex-col gap-0.5 px-1 pt-0.5">
      <h2 className="truncate text-pk-22 font-extrabold tracking-[-0.02em] text-pk-ink">
        {children}
      </h2>
      {sub ? <p className="text-pk-13 text-pk-sub">{sub}</p> : null}
    </div>
  </BottomSheet.Header>
);

/**
 * 시트 내용. 참여자 확인(pick) → 연출(revealing) → 결과(done) 순서이고, 열 때마다 새로 마운트해 고른 것을 기억하지 않는다.
 * 시트가 열린 동안 이 세션에 남의 새 진행 중 경기가 생기면 고르던 것을 버리고 그 경기의 연출·결과로 바뀐다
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
  const [isRevealing, setIsRevealing] = useState(false);
  // 시트를 열 때 이미 있던 이 세션 진행 중 경기. 그 뒤 생긴 남의 경기를 남의 매칭으로 본다
  const [knownMatchIds] = useState(
    () => new Set(inProgressMatches.map((match) => match.id)),
  );

  const busyIds = useMemo(
    () => getBusyPlayerIds(inProgressMatches),
    [inProgressMatches],
  );
  const waiting = session.participants.filter(
    (participant) => !busyIds.has(participant.id),
  );
  const busy = session.participants.filter((participant) =>
    busyIds.has(participant.id),
  );
  const checkedCount = waiting.filter(
    (participant) => !excludedIds.has(participant.id),
  ).length;

  const showResult = useCallback((next: MatchResult) => {
    setResult(next);
    setIsRevealing(!prefersReducedMotion());
  }, []);

  // 연출은 서버 응답이 빨리 와도 끝까지 보인 뒤 결과로 넘어간다
  useEffect(() => {
    if (!result || !isRevealing) return undefined;
    const timer = window.setTimeout(
      () => setIsRevealing(false),
      getRevealDurationMs(result.courts),
    );
    return () => window.clearTimeout(timer);
  }, [isRevealing, result]);

  // 남의 매칭 감지. 내 결과가 이미 보이면 바꾸지 않는다
  useEffect(() => {
    if (result) return;
    const others = findOthersNewSessionMatches(
      inProgressMatches,
      session.id,
      knownMatchIds,
      playerId,
    );
    // 응답을 받지 못했지만 서버가 내 경기를 만든 경우. 실패로 두면 다시 눌러도 "다른 경기 중"으로 거절된다
    const mine =
      hasStartFailed && playerId
        ? inProgressMatches.filter(
            (match) =>
              match.session?.id === session.id &&
              !knownMatchIds.has(match.id) &&
              match.creatorPlayerId === playerId,
          )
        : [];
    const started = others.length > 0 ? others : mine;
    if (started.length === 0) return;
    const starterId = started[0].creatorPlayerId;
    const starter = session.participants.find(
      (participant) => participant.id === starterId,
    );
    showResult({
      courts: orderMyCourtFirst(
        started
          .filter((match) => match.creatorPlayerId === starterId)
          .map((match) => toBoardCourt(match, null, inProgressWinStreaks)),
        playerId,
      ),
      restingPlayers: session.participants.filter(
        (participant) => !busyIds.has(participant.id),
      ),
      starterUsername:
        starterId === playerId ? null : (starter?.username ?? "다른 회원"),
    });
  }, [
    busyIds,
    hasStartFailed,
    inProgressMatches,
    inProgressWinStreaks,
    knownMatchIds,
    playerId,
    result,
    session.id,
    session.participants,
    showResult,
  ]);

  const isMountedRef = useRef(false);
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const start = async () => {
    if (isStarting) return;
    setIsStarting(true);
    setHasStartFailed(false);
    onBusyChange(true);
    try {
      const response = await startRecommendedMatches(session.id, [
        ...excludedIds,
      ]);
      invalidateData(["matches"]);
      if (!isMountedRef.current) return;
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
      // 다른 사람이 먼저 시작해 거절됐으면 진행 중 경기를 다시 읽어 그 사람의 매칭 화면으로 넘어간다.
      // 넘어가지 않으면(남의 새 경기가 없으면) 고른 것을 둔 채 실패만 알린다
      await live.reload().catch(() => undefined);
      if (isMountedRef.current) setHasStartFailed(true);
    } finally {
      onBusyChange(false);
      if (isMountedRef.current) setIsStarting(false);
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
                revealFrom={isRevealing ? from : null}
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
