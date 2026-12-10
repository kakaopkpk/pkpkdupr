import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  getMatchRatingLockReason,
  isMatchRecordEditable,
  isStandardMatchScore,
  type MatchScore,
  type RecordMatchRequest,
  type StartMatchRequest,
} from "@pkpkdupr/shared/match";
import type { DataKind } from "@pkpkdupr/shared/dataSync";
import { EXPIRED_IN_PROGRESS_MATCH_MESSAGE } from "@pkpkdupr/shared/session";
import type { MatchInfo } from "@/types/match";
import type { AvatarPlayer } from "@/components/ui/PlayerAvatar";
import { useAppNavigation } from "@/context/AppNavigationContext";
import { useAuth } from "@/context/AuthContext";
import { useInvalidateData } from "@/context/DataSyncContext";
import { useLiveSession } from "@/context/LiveSessionContext";
import {
  type TabKey,
  useTabNavigation,
} from "@/context/TabNavigationContext";
import { useLayerDepth } from "@/hooks/useLayerDepth";
import { useMinuteClock } from "@/hooks/useMinuteClock";
import { usePlayers } from "@/hooks/usePlayers";
import { useSaveFailureRetry } from "@/hooks/useSaveFailureRetry";
import { useSpecialMatchPreview } from "@/hooks/useSpecialMatchPreview";
import { useStartedMatchToast } from "@/hooks/useStartedMatchToast";
import { apiFetch } from "@/lib/api";
import {
  getMatchTeamPlayerIds,
  startMatch,
  toTeamRequests,
} from "@/lib/matches";
import { isNetworkError } from "@/lib/errors";
import { resolveRatedSelection } from "@/lib/ratedMatch";
import PickPlayersStep, { type SlotPlayer } from "./PickPlayersStep";
import RecordDoneStep from "./RecordDoneStep";
import {
  getErrorMessage,
  getScoreBlockMessage,
  getSlotTeams,
  isExpiredInProgressEditMatch,
  removeSlotPlayer,
  toDecidedScore,
  type RecordSlots,
  type ScoreDraft,
} from "./recordMatch.utils";
import ScoreStep from "./ScoreStep";

const SAVE_ERROR_FALLBACK = "기록을 저장하지 못했어요.";
const START_ERROR_FALLBACK = "경기를 시작하지 못했어요.";
const NOT_EDITABLE_MESSAGE = "고칠 수 없는 경기예요";
// 진행 중 경기를 시작하면 경기만, 점수를 저장하면(완료) 평점·업적까지 바뀐다
const STARTED_MATCH_DATA_KINDS: readonly DataKind[] = ["matches"];
const SAVED_MATCH_DATA_KINDS: readonly DataKind[] = [
  "matches",
  "ratings",
  "achievements",
];
/** 점수 단계에서 기기 뒤로가기로 플레이어 선택에 돌아가도록 쌓는 깊이 */
export const SCORE_STEP_DEPTH_ID = "global-record-match-score-step";

export interface RecordMatchFlowInitial {
  step: "pick" | "score";
  slots: RecordSlots;
  score: ScoreDraft;
  location: string;
  /** kind:"score"로 연 경기. 저장하면 PUT으로 고친다 */
  editMatch: MatchInfo | null;
}

export interface RecordMatchFlowProps {
  initial: RecordMatchFlowInitial;
  /** 시트가 열려 있는지. 닫힌 뒤 끝난 재시도는 화면 이동을 하지 않는다 */
  isOpen: boolean;
  /** 시트가 깊이를 쌓은 탭. 점수 단계 깊이도 같은 탭에 쌓는다 */
  tabKey: TabKey;
  /** 시트 전체를 닫는 중인지. 이때 점수 단계 깊이가 닫혀도 플레이어 선택으로 돌아가지 않는다 */
  isClosingRef: React.RefObject<boolean>;
  onClose: () => void;
}

type Step = "pick" | "score" | "done";

const saveMatch = async (
  editMatch: MatchInfo | null,
  body: RecordMatchRequest,
): Promise<MatchInfo> => {
  const res = await apiFetch(
    editMatch
      ? `/api/matches/${encodeURIComponent(editMatch.id)}`
      : "/api/matches",
    {
      method: editMatch ? "PUT" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    },
  );

  // 서버 정리가 행을 먼저 지웠으면 404 문구로는 이유를 알 수 없어 불러온 경기로 판정한다
  if (
    res.status === 404 &&
    editMatch &&
    isExpiredInProgressEditMatch(editMatch, new Date())
  ) {
    throw new Error(EXPIRED_IN_PROGRESS_MATCH_MESSAGE);
  }

  if (!res.ok) {
    const errorData = (await res.json().catch(() => ({}))) as {
      error?: string;
    };
    throw new Error(errorData.error || SAVE_ERROR_FALLBACK);
  }

  return (await res.json()) as MatchInfo;
};

/**
 * 플레이어 선택 → 점수 입력 → 기록 완료. 시트를 열 때마다 셸이 key로 새로 만든다.
 * 입력과 수정은 같은 화면이며, 수정은 저장된 값이 채워져 있고 PUT으로 저장한다는 점만 다르다.
 */
export default function RecordMatchFlow({
  initial,
  isOpen,
  tabKey,
  isClosingRef,
  onClose,
}: RecordMatchFlowProps): React.ReactElement {
  const { selectTab } = useAppNavigation();
  const invalidateData = useInvalidateData();
  const { player: currentPlayer } = useAuth();
  const { recordingSession, inProgressMatches } = useLiveSession();
  const showStartedMatchToast = useStartedMatchToast();
  const { closeDepth } = useTabNavigation();
  const {
    players,
    status: playersStatus,
    error: playersError,
    reload: reloadPlayers,
  } = usePlayers();

  const [step, setStep] = useState<Step>(initial.step);
  const [slots, setSlots] = useState(initial.slots);
  const [score, setScore] = useState(initial.score);
  const [location, setLocation] = useState(initial.location);
  const editingMatchId = initial.editMatch?.id ?? null;
  const [recordedMatch, setRecordedMatch] = useState<MatchInfo | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // "이 점수가 맞나요?"로 이미 물은 점수. 지금 점수와 같은 동안만 물은 것으로 본다
  const [askedScore, setAskedScore] = useState<MatchScore | null>(null);
  // 회원이 고른 평점 반영 값(기본 꺼짐). 고정 경기면 보이는 값은 고정값이고, 고정이 풀리면 이 값으로 돌아간다
  const [ratedChoice, setRatedChoice] = useState(false);
  // 시트를 연 채 20:00을 넘겨도 정기 세션 고정이 걸리도록 분 단위로 다시 판정한다
  const clockNow = useMinuteClock();

  // 재시도가 늦게 끝났을 때 이미 닫혔거나 다른 요청으로 바뀐 시트를 건드리지 않기 위해 쓴다
  const isActiveRef = useRef(true);
  useEffect(() => {
    isActiveRef.current = isOpen;
  }, [isOpen]);
  useEffect(
    () => () => {
      isActiveRef.current = false;
    },
    [],
  );

  const editMatch = initial.editMatch;
  const [now] = useState(() => new Date());
  const isEditable =
    !editMatch ||
    isMatchRecordEditable(
      { ...editMatch, matchStartsAt: new Date(editMatch.matchStartsAt) },
      now,
    );

  const playerById = useMemo(() => {
    const map = new Map<string, SlotPlayer>();
    const add = (player: SlotPlayer) => {
      if (!map.has(player.id)) map.set(player.id, player);
    };
    players.forEach(add);
    recordingSession?.participants.forEach(add);
    initial.editMatch?.teams.forEach((team) => team.players.forEach(add));
    // 처음부터 자리에 넣는 나는 회원 목록을 받기 전에도 그린다
    if (currentPlayer?.username) {
      add({
        id: currentPlayer.id,
        username: currentPlayer.username,
        avatarUrl: currentPlayer.avatarUrl,
      });
    }
    return map;
  }, [currentPlayer, initial.editMatch, recordingSession, players]);

  const participantIds = useMemo(
    () =>
      recordingSession?.participants.map((participant) => participant.id) ??
      [],
    [recordingSession],
  );
  const busyIds = useMemo(
    () =>
      new Set(
        inProgressMatches
          // 지금 고치는 진행 중 경기의 플레이어는 경기 중으로 보지 않는다
          .filter((match) => match.id !== editingMatchId)
          .flatMap((match) => match.teams.flatMap((team) => team.players))
          .map((player) => player.id),
      ),
    [editingMatchId, inProgressMatches],
  );
  // 새 경기에 미리 넣은 내가 경기 중이면(진행 중 경기 목록이 늦게 와도) 그 자리를 비운다. 경기 중인 사람은 고를 수 없다
  const currentPlayerId = currentPlayer?.id ?? null;
  if (
    step === "pick" &&
    !editingMatchId &&
    currentPlayerId &&
    busyIds.has(currentPlayerId) &&
    slots.includes(currentPlayerId)
  ) {
    setSlots(removeSlotPlayer(slots, currentPlayerId));
  }

  const slotTeams = getSlotTeams(slots);
  // 새 경기만 고른다. 고정 판정은 서버와 같은 shared 규칙이고, 경계 시각의 드문 차이는 서버 판정이 이긴다
  const ratedSelection = resolveRatedSelection(
    ratedChoice,
    getMatchRatingLockReason({
      hasGuest: slots.some(
        (id) => id !== null && playerById.get(id)?.isGuest === true,
      ),
      sessionKind: recordingSession?.kind ?? null,
      startsAt: clockNow,
    }),
  );
  const ratedRow = editingMatchId
    ? null
    : {
        rated: ratedSelection.rated,
        isLocked: ratedSelection.isLocked,
        note: ratedSelection.lockLabel,
        onRatedChange: setRatedChoice,
      };
  // 새 경기만 미리 보인다. 고치는 경기의 특수 매치는 이미 정해져 있다
  const previewSpecialMatch = useSpecialMatchPreview(
    !editingMatchId && step !== "done" ? slotTeams : null,
    recordingSession?.id,
    ratedSelection.rated,
  );
  const previewSpecialKind = previewSpecialMatch?.kind ?? null;
  const teamPlayers = useMemo<[AvatarPlayer[], AvatarPlayer[]]>(() => {
    const resolve = (id: string | null): AvatarPlayer[] =>
      id ? [playerById.get(id) ?? { id, username: "…" }] : [];
    return [
      [...resolve(slots[0]), ...resolve(slots[1])],
      [...resolve(slots[2]), ...resolve(slots[3])],
    ];
  }, [playerById, slots]);
  const decidedScore = toDecidedScore(score);
  const trimmedLocation = location.trim();
  const scoreBlockMessage = getScoreBlockMessage(score);
  const canSave =
    isEditable &&
    !!slotTeams &&
    !!decidedScore &&
    !scoreBlockMessage &&
    !!trimmedLocation;
  const isScoreAsked =
    !!decidedScore &&
    askedScore?.scoreA === decidedScore.scoreA &&
    askedScore?.scoreB === decidedScore.scoreB;

  /**
   * 11점제 규칙 밖 점수(11:10, 21:15 등)를 아직 묻지 않았으면 확인 안내를 띄우고 true.
   * 물은 뒤 같은 점수로 한 번 더 저장하면 false라 그대로 저장한다(15·21점제 대회 점수를 받기 위해 막지는 않는다).
   */
  const askScoreConfirm = () => {
    if (!decidedScore || isStandardMatchScore(decidedScore) || isScoreAsked) {
      return false;
    }
    setAskedScore(decidedScore);
    return true;
  };

  const goHome = () => {
    onClose();
    selectTab("home");
  };

  /**
   * 저장·시작 요청 하나. 성공하면 바뀐 데이터를 무효화하고 (시트가 열려 있으면) 다음 화면으로 간다.
   * 서버 오류는 하단 버튼 위 문구로 보이고, 오류는 모두 다시 던져 네트워크 오류는 저장 실패 토스트가 맡는다.
   */
  const perform = async <T,>(
    request: () => Promise<T>,
    changedKinds: readonly DataKind[],
    onSuccess: (result: T) => void,
    fallbackMessage: string,
  ) => {
    let result: T;
    try {
      result = await request();
    } catch (err) {
      if (!isNetworkError(err) && isActiveRef.current) {
        setError(getErrorMessage(err, fallbackMessage));
      }
      throw err;
    }
    invalidateData(changedKinds);
    if (isActiveRef.current) onSuccess(result);
  };

  // 저장 실패 토스트의 다시 시도도 그 시점 입력(실패 뒤 고친 점수·자리·장소)으로 저장한다
  const saveCurrentMatch = useSaveFailureRetry(async () => {
    // askScoreConfirm은 저장 실패 뒤 점수를 고치고 토스트의 다시 시도를 누른 경우에만 묻는다.
    // 버튼으로 저장할 때는 handleSave가 먼저 묻는다
    if (!canSave || !slotTeams || !decidedScore || askScoreConfirm()) {
      throw new Error(SAVE_ERROR_FALLBACK);
    }
    const body: RecordMatchRequest = {
      teams: toTeamRequests(slotTeams),
      location: trimmedLocation,
      scores: [decidedScore],
      // 정기 세션은 서버가 시작 시각 규칙으로 정하므로 회원·대회 세션만 지정한다
      ...(!editingMatchId &&
      recordingSession &&
      recordingSession.kind !== "regular"
        ? { sessionId: recordingSession.id }
        : {}),
      ...(!editingMatchId ? { rated: ratedSelection.rated } : {}),
      // 마지막으로 본 경기와 그사이 다른 회원이 고쳤으면 서버가 409로 막는다
      ...(editMatch ? { expectedUpdatedAt: editMatch.updatedAt } : {}),
    };
    await perform(
      () => saveMatch(editMatch, body),
      SAVED_MATCH_DATA_KINDS,
      (savedMatch) => {
        setRecordedMatch(savedMatch);
        setStep("done");
      },
      SAVE_ERROR_FALLBACK,
    );
  });

  const startMatchWithRetry = useSaveFailureRetry(
    (body: StartMatchRequest, onStarted?: (match: MatchInfo) => void) =>
      perform(
        () => startMatch(body),
        STARTED_MATCH_DATA_KINDS,
        (startedMatch) => {
          goHome();
          onStarted?.(startedMatch);
        },
        START_ERROR_FALLBACK,
      ),
  );

  /** 저장·시작 공통 처리. 네트워크 오류면 입력을 그대로 두고 저장 실패 토스트로 다시 시도하게 한다 */
  const attempt = async (run: () => Promise<unknown>) => {
    setIsBusy(true);
    setError(null);
    try {
      await run();
    } catch {
      // 서버 오류 문구는 perform이 남겼다
    } finally {
      setIsBusy(false);
    }
  };

  /** 점수 없는 진행 중 경기를 시작하고 홈 탭으로 간다. 세션이 없어도 시작할 수 있다 */
  const startInProgressMatch = (
    body: StartMatchRequest,
    onStarted?: (match: MatchInfo) => void,
  ) => {
    if (isBusy) return;
    void attempt(() => startMatchWithRetry(body, onStarted));
  };

  const handleSave = () => {
    if (!canSave || isBusy || askScoreConfirm()) return;
    void attempt(() => saveCurrentMatch());
  };

  const goToStep = (nextStep: Step) => {
    setError(null);
    setStep(nextStep);
  };

  // 깊이가 닫힐 때 아직 점수 단계면 플레이어 선택으로 간다.
  // 저장 완료로 단계가 바뀌어 닫힐 때와 시트 전체를 닫는 중일 때(닫히는 동안 내용이 바뀌지 않게)는 그대로 둔다
  const stepRef = useRef(step);
  useEffect(() => {
    stepRef.current = step;
  }, [step]);
  const backToPick = useCallback(() => {
    if (stepRef.current !== "score" || isClosingRef.current) return;
    setError(null);
    setStep("pick");
  }, [isClosingRef]);
  useLayerDepth({
    isOpen: isOpen && step === "score",
    tabKey,
    depthId: SCORE_STEP_DEPTH_ID,
    kind: "bottom-sheet",
    onClose: backToPick,
  });

  if (step === "done" && recordedMatch) {
    return (
      <RecordDoneStep
        match={recordedMatch}
        isBusy={isBusy}
        error={error}
        onPlayAgain={() =>
          startInProgressMatch(
            {
              teams: toTeamRequests(getMatchTeamPlayerIds(recordedMatch)),
              sessionId: recordedMatch.session?.id,
              location: recordedMatch.location,
              // 한 판 더는 고르는 칸이 없어 원래 경기의 반영 여부를 잇는다. 고정 규칙은 서버가 다시 적용한다
              rated: !recordedMatch.ratingExcluded,
            },
            showStartedMatchToast,
          )
        }
        onDone={onClose}
      />
    );
  }

  if (step === "score" && slotTeams) {
    return (
      <ScoreStep
        teams={teamPlayers}
        score={score}
        onScoreChange={(nextScore) => {
          setScore(nextScore);
          setError(null);
        }}
        location={location}
        onLocationChange={(nextLocation) => {
          setLocation(nextLocation);
          setError(null);
        }}
        error={
          scoreBlockMessage ?? (isEditable ? error : NOT_EDITABLE_MESSAGE)
        }
        canSave={canSave}
        isSaving={isBusy}
        isConfirmingScore={isScoreAsked}
        onBack={() => {
          if (!closeDepth(tabKey, SCORE_STEP_DEPTH_ID)) backToPick();
        }}
        onSave={handleSave}
        specialMatchKind={previewSpecialKind}
        ratedRow={ratedRow}
      />
    );
  }

  return (
    <PickPlayersStep
      slots={slots}
      onSlotsChange={(nextSlots) => {
        setSlots(nextSlots);
        setError(null);
      }}
      players={players}
      playersStatus={playersStatus}
      playersError={playersError}
      onRetryPlayers={() => void reloadPlayers()}
      playerById={playerById}
      participantIds={participantIds}
      busyIds={busyIds}
      currentPlayerId={currentPlayerId}
      footerMode={editingMatchId ? "edit" : "new"}
      specialMatchKind={previewSpecialKind}
      ratedRow={ratedRow}
      isBusy={isBusy}
      error={error}
      onCancel={onClose}
      onNext={() => {
        if (slotTeams) goToStep("score");
      }}
      onStartMatch={() => {
        if (!slotTeams) return;
        startInProgressMatch({
          teams: toTeamRequests(slotTeams),
          sessionId: recordingSession?.id,
          rated: ratedSelection.rated,
        });
      }}
    />
  );
}
