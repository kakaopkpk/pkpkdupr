import type { MatchReplayInput } from "../../src/services/RatingContract";
import {
  getDecayedConfidenceByInactivity,
  getExpectedPointShare,
  getTeamPointShares,
  ScorePerformanceRatingService,
} from "../../src/services/ScorePerformanceRatingService";
import {
  normalizeDuprRatingValue,
  roundDuprRating,
} from "@pkpkdupr/shared/player";

/** 바꿔 끼우는 평점 규칙. `CURRENT_RULES`가 운영 산식과 같은 값이다 */
export interface RatingRules {
  /** confidence 0~19 / 20~49 / 50~79 / 80 이상의 기본 변동폭 */
  kFactors: [number, number, number, number];
  /** 한 경기 변화 상한(±). null이면 상한이 없다 */
  maxChange: number | null;
  /** 팀 평균 평점 차를 기대 득점률로 바꾸는 곡선의 폭 */
  scoreScale: number;
  /** "peer"면 상대 confidence에 따라 +1~5, 숫자면 경기당 그 값만큼 오른다 */
  confidenceGain: "peer" | number;
  /**
   * 신규 회원 상승 배수. 오르는 변화량에만 곱하고, 첫 경기의 `start`에서
   * `matches`경기에 걸쳐 일정하게 내려 그다음 경기부터 1.0이다.
   */
  riseBoost: { start: number; matches: number } | null;
  /** 이 개월 수마다(시작 시점 포함) 전원의 confidence를 0으로 되돌린다 */
  seasonMonths: number | null;
}

export const CURRENT_RULES: RatingRules = {
  kFactors: [0.32, 0.2, 0.12, 0.08],
  maxChange: 0.2,
  scoreScale: 1.48,
  confidenceGain: "peer",
  riseBoost: null,
  seasonMonths: null,
};

export interface SimParticipant {
  id: string;
  teamIndex: 0 | 1;
  rating: number;
  confidence: number;
  /** 이 경기 전까지 평점에 반영된 경기 수 */
  ratedMatches: number;
  /** 직전 경기 뒤 지난 시간. 첫 경기면 없다 */
  inactiveElapsedMs?: number;
}

export interface SimMatch {
  participants: SimParticipant[];
  scoreA: number;
  scoreB: number;
}

export type RatingResult = Record<string, { rating: number; confidence: number }>;

/** 경기 한 건을 받아 참가자별 새 평점·confidence를 돌려주는 계산기 */
export type RatingEngine = (match: SimMatch) => RatingResult;

export const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

export const average = (values: number[]) =>
  values.length
    ? values.reduce((sum, value) => sum + value, 0) / values.length
    : 0;

const K_FACTOR_CONFIDENCE_BOUNDS = [20, 50, 80, Infinity];

const getRuleKFactor = (rules: RatingRules, confidence: number) => {
  const normalized = clamp(Math.round(confidence), 0, 100);
  const index = K_FACTOR_CONFIDENCE_BOUNDS.findIndex(
    (maxExclusive) => normalized < maxExclusive,
  );
  return rules.kFactors[index];
};

/** 이미 `ratedMatches`경기를 뛴 회원의 다음 경기에 곱할 상승 배수 */
export const getRiseBoost = (rules: RatingRules, ratedMatches: number) => {
  const boost = rules.riseBoost;
  if (!boost || ratedMatches >= boost.matches) {
    return 1;
  }
  return boost.start - ((boost.start - 1) * ratedMatches) / boost.matches;
};

/** 규칙을 파라미터로 받는 산식. 기본 규칙이면 운영 `replayMatch`와 결과가 같다 */
export const createRulesEngine =
  (rules: RatingRules): RatingEngine =>
  (match) => {
    const teamRatings = ([0, 1] as const).map((teamIndex) =>
      average(
        match.participants
          .filter((participant) => participant.teamIndex === teamIndex)
          .map((participant) => participant.rating),
      ),
    );
    const actualShares = getTeamPointShares([
      { scoreA: match.scoreA, scoreB: match.scoreB },
    ]);
    if (!actualShares) {
      throw new Error("점수가 없는 경기는 계산하지 않아요.");
    }
    const expectedShares = [
      getExpectedPointShare(teamRatings[0], teamRatings[1], rules.scoreScale),
      getExpectedPointShare(teamRatings[1], teamRatings[0], rules.scoreScale),
    ];
    const decayedConfidences = match.participants.map((participant) =>
      getDecayedConfidenceByInactivity(
        participant.confidence,
        participant.inactiveElapsedMs,
      ),
    );
    const result: RatingResult = {};

    match.participants.forEach((participant, index) => {
      const confidence = decayedConfidences[index];
      const peerConfidence = average(
        decayedConfidences.filter((_, peerIndex) => peerIndex !== index),
      );
      const gap =
        actualShares[participant.teamIndex] -
        expectedShares[participant.teamIndex];
      let change = gap * getRuleKFactor(rules, confidence);
      if (change > 0) {
        change *= getRiseBoost(rules, participant.ratedMatches);
      }
      if (rules.maxChange != null) {
        change = clamp(change, -rules.maxChange, rules.maxChange);
      }
      const confidenceGain =
        rules.confidenceGain === "peer"
          ? clamp(Math.round(1 + (peerConfidence / 100) * 4), 1, 5)
          : rules.confidenceGain;

      result[participant.id] = {
        rating: normalizeDuprRatingValue(
          normalizeDuprRatingValue(participant.rating) +
            roundDuprRating(change),
        ),
        confidence: Math.round(clamp(confidence + confidenceGain, 0, 100)),
      };
    });

    return result;
  };

/** 운영 `ScorePerformanceRatingService.replayMatch`를 그대로 부르는 계산기 */
export const createProductionEngine = (): RatingEngine => {
  const service = new ScorePerformanceRatingService();

  return (match) => {
    const input: MatchReplayInput = {
      type: "unrestricted-doubles",
      winnerTeamIndex: match.scoreA > match.scoreB ? 0 : 1,
      scores: [{ scoreA: match.scoreA, scoreB: match.scoreB }],
      participants: match.participants.map((participant) => ({
        playerId: participant.id,
        teamIndex: participant.teamIndex,
        state: {
          rating: { singles: participant.rating, doubles: participant.rating },
          metrics: {
            singles: { confidence: 0, accuracy: null },
            doubles: { confidence: participant.confidence, accuracy: null },
          },
        },
      })),
      inactiveElapsedMsByPlayerId: Object.fromEntries(
        match.participants.flatMap((participant) =>
          participant.inactiveElapsedMs == null
            ? []
            : [[participant.id, participant.inactiveElapsedMs]],
        ),
      ),
    };
    const nextStates = service.replayMatch(input);

    return Object.fromEntries(
      match.participants.map((participant) => {
        const next = nextStates[participant.id];
        return [
          participant.id,
          {
            rating: next.rating.doubles,
            confidence: next.metrics.doubles.confidence,
          },
        ];
      }),
    );
  };
};

/** 표 아래 범례에 쓰는 규칙 구성 한 줄 */
export const describeRules = (rules: RatingRules) =>
  [
    `K ${rules.kFactors.join(" / ")}`,
    rules.maxChange == null ? "상한 없음" : `상한 ±${rules.maxChange}`,
    rules.confidenceGain === "peer"
      ? "confidence +1~5"
      : `confidence 경기당 +${rules.confidenceGain}`,
    rules.seasonMonths == null
      ? "시즌 없음"
      : `${rules.seasonMonths}개월마다 confidence 0`,
    ...(rules.riseBoost
      ? [
          `상승 배수 ${rules.riseBoost.start} → 1 (${rules.riseBoost.matches}경기)`,
        ]
      : []),
  ].join(" · ");
