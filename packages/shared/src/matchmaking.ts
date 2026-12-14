import {
  getSameGenderCourtGender,
  isMixedDoublesCourt,
  judgeSpecialMatch,
  SPECIAL_MATCH_RECOMMENDATION_BONUS,
  type SpecialMatch,
  type SpecialMatchHistoryMatch,
  type SpecialMatchCandidatePlayer,
  type SpecialMatchKind,
} from "./specialMatch.js";
import type { Match } from "./match.js";
import type { Player } from "./player.js";

export const MATCHMAKING_DEFAULT_COURTS = 3;
export const MATCHMAKING_MIN_COURTS = 1;
export const MATCHMAKING_MAX_COURTS = 4;
export const MATCHMAKING_PLAYERS_PER_COURT = 4;
export const MATCHMAKING_PENALTY_WEIGHTS = {
  /** 두 팀 평균 평점 차 1.0당 */
  teamAverageGap: 30,
  /** 오늘 같은 팀이었던 두 사람이 다시 한 팀, 감쇠 가중치(MATCHMAKING_REPEAT_DECAY) 1당 */
  repeatedPartner: 4,
  /** 오늘 맞붙었던 두 사람이 다시 맞붙음, 그 쌍의 맞대결 감쇠 가중치 1당 */
  repeatedOpponent: 2,
  /** 한 코트 최고·최저 평점 차 1.0당 */
  courtRatingSpread: 30,
} as const;
/**
 * 네 명 성별이 모두 같은 코트(남복·여복)마다 대진 감점에서 빼는 가산점.
 * 특수 유형 가산점(대진에서 가장 큰 코트 하나)과 달리 코트마다 더한다
 */
export const MATCHMAKING_SAME_GENDER_COURT_BONUS = 4;
/** 두 팀 모두 남 1·여 1인 코트(혼복)마다 대진 감점에서 빼는 가산점. 남복·여복 가산점과 같이 코트마다 더한다 */
export const MATCHMAKING_MIXED_COURT_BONUS = 4;
/**
 * 같은 팀·맞대결 이력 감쇠 비율. 함께한 경기마다 0.5^k를 더하고, k는 그 경기 뒤 두 사람이 각각 뛴 경기 수 중 작은 값이다.
 * 한 쌍의 합이 2 미만으로 묶여 반복 감점이 팀 평균 균형을 계속 이기지 않는다(이유·거절한 안은 docs/product.md "세션·경기")
 */
export const MATCHMAKING_REPEAT_DECAY = 0.5;
export const MATCHMAKING_RANDOM_STARTS = 40;
/** 최저 감점 + 이 값 이하 대진을 후보로 모은다 */
export const MATCHMAKING_CANDIDATE_PENALTY_MARGIN = 5;
/** 참여자 전원이 NR일 때 쓰는 복식 평점 */
export const MATCHMAKING_ALL_NR_FALLBACK_RATING = 3.5;
/** 게스트 복식 평점. 게스트는 보통 정회원보다 실력이 낮아 NR 대체 중앙값 대신 이 값으로 친다 */
export const MATCHMAKING_GUEST_RATING = 2.5;
/**
 * 가장 적게 뛴 사람의 경기 수가 이 값 이하이면 세션 초반으로 보고, 아직 안 뛴 사람의 선발용 경기 수를 보정하지 않는다.
 * 처음부터 있던 사람이 첫 라운드에 밀려 쉰 것을 한 경기 뛴 것으로 굳히지 않으려는 것이다(docs/product.md "세션·경기")
 */
export const MATCHMAKING_EARLY_SESSION_MAX_GAMES = 1;

export interface MatchmakingParticipant {
  id: string;
  /** 복식 평점. NR이면 null. 게스트면 무시하고 MATCHMAKING_GUEST_RATING으로 친다 */
  doublesRating: number | null;
  isGuest?: boolean;
  /** 성별. 없거나 null(성별 없는 게스트)이면 남복·여복·혼복 가산점 판정에서 빠진다 */
  gender?: Player["gender"];
}

/** 오늘 이 세션에서 완료된 경기의 팀 구성(선수 id) */
export interface MatchmakingPlayedMatch {
  teams: [string[], string[]];
  /** 이긴 팀. 코트의 리벤지 표시 판정에 쓰고, 없으면 승패 없는 경기로 본다 */
  winningTeamIndex?: 0 | 1 | null;
  /**
   * 경기 시작·완료 시각(ms). 선발용 경기 수 보정이 "이 경기를 시작할 때 이미 끝나 있던 경기"를 가리는 데 쓴다.
   * 시각이 없으면 목록에서 앞선 경기가 모두 끝난 뒤 시작한 것으로 본다
   */
  startedAt?: number;
  completedAt?: number;
}

export interface RecommendDoublesMatchesInput {
  /** 세션 참여자 전원. 게스트를 뺀 참여자가 NR 대체 중앙값의 기준이다 */
  participants: MatchmakingParticipant[];
  /** 진행 중 경기에 들어가 있어 이번 추천에서 빠지는 선수 id */
  busyPlayerIds: readonly string[];
  /**
   * 이번 추천에서만 빼는 대기자 id(참여자 확인에서 체크를 끈 사람). 코트에 들지 않고 restingPlayerIds에는 들어간다.
   * NR 대체 중앙값은 이들을 포함한 참여자 전체로 계산한다
   */
  excludedPlayerIds?: readonly string[];
  /** 오늘 이 세션의 완료 경기, 완료 시각 오름차순. 경기 수·같은 팀·맞대결 집계 기준이고 감쇠와 선발용 경기 수 보정이 이 순서를 쓴다 */
  completedMatches: MatchmakingPlayedMatch[];
  /** 요청 코트 수. 정수로 내리고 1~4로 자른다 */
  courts: number;
  /** 선발 동점 깨기·탐색 출발점용 난수 seed. 같은 입력·같은 seed면 같은 결과 */
  seed: number;
  /**
   * 특수 유형 판정 입력 선수(복식 랭킹 기준). 주면 대진마다 특수 유형 코트 하나의 가산점을 총 감점에서 빼고,
   * 고른 대진의 코트마다 특수 유형을 판정한다. 없으면 가산점이 없고 모든 코트의 specialMatch가 null이다
   */
  specialPlayers?: ReadonlyMap<string, SpecialMatchCandidatePlayer>;
  /**
   * 게스트 없는 코트의 평점 미반영 여부(세션 단위 값 하나). true면 가산점·코트 판정 모두 라이벌전·도전 매치가 아니다.
   * 게스트가 든 코트는 판정 함수가 선수 isGuest로 따로 뺀다. 생략하면 false
   */
  ratingExcluded?: boolean;
}

export interface RecommendedCourtPlan {
  teams: [[string, string], [string, string]];
  /** NR 대체값을 반영한 팀 평균 평점 */
  teamAverages: [number, number];
  repeatedPartnerPairs: Array<[string, string]>;
  repeatedOpponentPairs: Array<[string, string]>;
  /** 특수 유형 코트면 판정 결과(judgeSpecialMatch, outcome null), 아니면 null. 여러 코트에 붙을 수 있다 */
  specialMatch: SpecialMatch | null;
}

export interface DoublesRecommendationPlan {
  courts: RecommendedCourtPlan[];
  /** 진행 중이 아닌 참여자 중 이번에 코트에 들지 않은 선수 id(excludedPlayerIds 포함), 참여자 순서 */
  restingPlayerIds: string[];
  /** 고른 대진의 총 감점(특수 유형·남복·여복·혼복 가산점을 뺀 값이라 음수일 수 있다) */
  penalty: number;
  /** 최저 감점 + 여유폭 안 대진 수. 대진이 없으면 0 */
  candidateCount: number;
}

/** POST /api/match-sessions/:sessionId/recommended-matches 요청 */
export interface StartRecommendedMatchesRequest {
  /** 이번 추천에서만 뺄 선수 id. 생략하면 빈 목록 */
  excludedPlayerIds?: string[];
  /** 이번에 만드는 코트 전부에 적용. true면 평점 반영, 생략·false면 미반영(고정 규칙 getMatchRatingLockReason이 우선해 게스트 코트는 미반영) */
  rated?: boolean;
}

/** POST /api/match-sessions/:sessionId/recommended-matches 응답 */
export interface StartRecommendedMatchesResponse {
  /** 이번에 시작한 진행 중 경기(코트 순서). 특수 매치는 Match.specialMatch */
  matches: Match[];
  /** 진행 중이 아닌 세션 참여자 중 이번에 뛰지 않는 선수 id(요청에서 뺀 사람 포함) */
  restingPlayerIds: string[];
  /** 시작한 경기 선수의 판 표시용 정보(선수 id → 정보). 랭킹 원천을 못 읽으면 빈 객체 */
  playerStats: Record<string, RecommendedMatchPlayerStats>;
}

export interface RecommendedMatchPlayerStats {
  /** 복식 랭킹 순위. 랭킹에 없으면(게스트·NR) null */
  doublesRank: number | null;
  /** 지금 연승 수(랭킹 winStreak과 같은 규칙) */
  winStreak: number;
}

/** 부동소수 합산 오차로 후보 경계·개선 판정이 흔들리지 않게 하는 허용치 */
const PENALTY_EPSILON = 1e-9;

/** mulberry32: [0, 1) 균등 난수를 내는 결정적 생성기 */
const createRandom = (seed: number): (() => number) => {
  let state = Math.trunc(Number.isFinite(seed) ? seed : 0) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

/**
 * 추천 탐색 seed. 세션과 오늘 완료 경기 수로 정해 같은 상황이면 같은 추천이 나오고,
 * 경기가 끝날 때마다 바뀌어 선발 동점 깨기가 한 사람에게 계속 유리하지 않다(FNV-1a 32비트).
 */
export const getMatchmakingSeed = (
  sessionId: string,
  completedMatchCount: number,
): number => {
  let hash = 0x811c9dc5;
  for (const char of `${sessionId}:${completedMatchCount}`) {
    hash ^= char.charCodeAt(0);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
};

/** 정수로 내리고 1~4로 자른다. NaN만 기본값이고 ±Infinity는 상·하한으로 잘린다 */
export const clampMatchmakingCourts = (courts: number): number => {
  if (Number.isNaN(courts)) {
    return MATCHMAKING_DEFAULT_COURTS;
  }
  return Math.min(
    MATCHMAKING_MAX_COURTS,
    Math.max(MATCHMAKING_MIN_COURTS, Math.floor(courts)),
  );
};

const pairKey = (a: string, b: string): string =>
  a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`;

const increment = (counts: Map<string, number>, key: string): void => {
  counts.set(key, (counts.get(key) ?? 0) + 1);
};

interface TodayHistory {
  /** 쌍별 같은 팀 감쇠 가중치 합. 오늘 한 번이라도 같은 팀이었으면 0보다 크다 */
  partnerWeights: Map<string, number>;
  /** 쌍별 맞대결 감쇠 가중치 합. 오늘 한 번이라도 맞붙었으면 0보다 크다 */
  opponentWeights: Map<string, number>;
}

/** matches는 완료 시각 오름차순이다. 뒤에서부터 훑으며 각 경기 뒤에 선수마다 뛴 경기 수를 센다 */
const collectTodayHistory = (
  matches: MatchmakingPlayedMatch[],
): TodayHistory => {
  const gamesAfter = new Map<string, number>();
  const partnerWeights = new Map<string, number>();
  const opponentWeights = new Map<string, number>();
  const addDecayed = (
    weights: Map<string, number>,
    a: string,
    b: string,
  ): void => {
    const age = Math.min(gamesAfter.get(a) ?? 0, gamesAfter.get(b) ?? 0);
    const key = pairKey(a, b);
    weights.set(key, (weights.get(key) ?? 0) + MATCHMAKING_REPEAT_DECAY ** age);
  };

  for (let index = matches.length - 1; index >= 0; index -= 1) {
    const [teamA, teamB] = matches[index].teams.map((team) => [...new Set(team)]);
    for (const team of [teamA, teamB]) {
      for (let i = 0; i < team.length; i += 1) {
        for (let j = i + 1; j < team.length; j += 1) {
          addDecayed(partnerWeights, team[i], team[j]);
        }
      }
    }
    for (const a of teamA) {
      for (const b of teamB) {
        if (a !== b) {
          addDecayed(opponentWeights, a, b);
        }
      }
    }
    for (const id of new Set([...teamA, ...teamB])) {
      increment(gamesAfter, id);
    }
  }

  return { partnerWeights, opponentWeights };
};

interface SelectionGames {
  /** 한 경기라도 뛴 선수의 선발용 경기 수(첫 경기를 시작할 때의 기준 경기 수 + 실제 경기 수) */
  played: Map<string, number>;
  /** 아직 한 경기도 안 뛴 사람이 지금 받는 선발용 경기 수 */
  unplayed: number;
}

/**
 * 선발용 경기 수. 세션 중간에 온 사람이 0경기에서 시작해 따라잡을 때까지 매번 뽑히지 않게,
 * 안 뛴 사람은 뛴 사람들 중 가장 적은 선발용 경기 수(기준)에서 시작하고 첫 경기를 시작할 때의 기준이 그대로 굳는다.
 * 기준은 한 경기라도 뛴 사람만 보므로 참여만 누르고 안 온 사람은 영향을 주지 않는다.
 * matches는 완료 시각 오름차순이다
 */
const collectSelectionGames = (
  matches: MatchmakingPlayedMatch[],
): SelectionGames => {
  const played = new Map<string, number>();
  // baselineAfter[k]: 앞 k경기가 끝난 시점에 안 뛴 사람이 받는 경기 수
  const baselineAfter = [0];
  matches.forEach((match, index) => {
    const startedAt = match.startedAt ?? Number.POSITIVE_INFINITY;
    let completedBeforeStart = 0;
    while (
      completedBeforeStart < index &&
      (matches[completedBeforeStart].completedAt ??
        Number.NEGATIVE_INFINITY) <= startedAt
    ) {
      completedBeforeStart += 1;
    }
    const baseline = baselineAfter[completedBeforeStart];
    for (const id of new Set(match.teams.flat())) {
      played.set(id, (played.get(id) ?? baseline) + 1);
    }
    const fewest = Math.min(...played.values());
    baselineAfter.push(
      fewest <= MATCHMAKING_EARLY_SESSION_MAX_GAMES ? 0 : fewest,
    );
  });
  return { played, unplayed: baselineAfter[matches.length] };
};

/** NR 대체값: 게스트를 뺀 참여자 non-null 평점의 중앙값, 전원 NR이면 고정값 */
const resolveNrRating = (participants: MatchmakingParticipant[]): number => {
  const ratings = participants
    .filter((participant) => !participant.isGuest)
    .map((participant) => participant.doublesRating)
    .filter((rating): rating is number => rating !== null)
    .sort((a, b) => a - b);
  if (ratings.length === 0) {
    return MATCHMAKING_ALL_NR_FALLBACK_RATING;
  }
  const middle = Math.floor(ratings.length / 2);
  return ratings.length % 2 === 1
    ? ratings[middle]
    : (ratings[middle - 1] + ratings[middle]) / 2;
};

const shuffle = <T>(items: T[], random: () => number): T[] => {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
};

/**
 * 배치는 길이 `코트 수 × 4`의 id 배열이다.
 * 코트 k는 [4k, 4k+4) 구간이고 앞 두 자리가 한 팀, 뒤 두 자리가 상대 팀이다.
 */
type Arrangement = string[];

const courtSlice = (
  arrangement: Arrangement,
  court: number,
): [string, string, string, string] => {
  const start = court * MATCHMAKING_PLAYERS_PER_COURT;
  return [
    arrangement[start],
    arrangement[start + 1],
    arrangement[start + 2],
    arrangement[start + 3],
  ];
};

/** 팀 순서·팀 안 순서를 무시한 코트 식별 키 */
const courtKey = (arrangement: Arrangement, court: number): string => {
  const [a1, a2, b1, b2] = courtSlice(arrangement, court);
  return [[a1, a2].sort().join("+"), [b1, b2].sort().join("+")]
    .sort()
    .join(" vs ");
};

/** 코트 순서·팀 순서·팀 안 순서를 무시한 대진 식별 키 */
const canonicalKey = (arrangement: Arrangement, courtCount: number): string => {
  const courts: string[] = [];
  for (let court = 0; court < courtCount; court += 1) {
    courts.push(courtKey(arrangement, court));
  }
  return courts.sort().join(" | ");
};

/** 추천 매칭에서 특수 유형 코트가 받는 가산점 */
export const getSpecialMatchRecommendationBonus = (
  kind: SpecialMatchKind,
): number => SPECIAL_MATCH_RECOMMENDATION_BONUS[kind];

export const recommendDoublesMatches = (
  input: RecommendDoublesMatchesInput,
): DoublesRecommendationPlan => {
  const busy = new Set(input.busyPlayerIds);
  const excluded = new Set(input.excludedPlayerIds ?? []);
  const seen = new Set<string>();
  // 같은 id가 여러 번 들어와도 NR 중앙값·추천 대상 모두 한 번만 센다
  const participants = input.participants.filter((participant) => {
    if (seen.has(participant.id)) {
      return false;
    }
    seen.add(participant.id);
    return true;
  });
  const waiting = participants.filter(
    (participant) => !busy.has(participant.id),
  );
  const eligible = waiting.filter(
    (participant) => !excluded.has(participant.id),
  );

  const courtCount = Math.min(
    clampMatchmakingCourts(input.courts),
    Math.floor(eligible.length / MATCHMAKING_PLAYERS_PER_COURT),
  );
  if (courtCount === 0) {
    return {
      courts: [],
      restingPlayerIds: waiting.map((participant) => participant.id),
      penalty: 0,
      candidateCount: 0,
    };
  }

  const history = collectTodayHistory(input.completedMatches);
  const nrRating = resolveNrRating(participants);
  const ratingById = new Map(
    eligible.map((participant) => [
      participant.id,
      participant.isGuest
        ? MATCHMAKING_GUEST_RATING
        : (participant.doublesRating ?? nrRating),
    ]),
  );
  const ratingOf = (id: string): number => ratingById.get(id) ?? nrRating;
  const genderById = new Map(
    eligible.map((participant) => [participant.id, participant.gender]),
  );
  const partnerWeight = (a: string, b: string): number =>
    history.partnerWeights.get(pairKey(a, b)) ?? 0;
  const opponentWeight = (a: string, b: string): number =>
    history.opponentWeights.get(pairKey(a, b)) ?? 0;
  const selectedCount = courtCount * MATCHMAKING_PLAYERS_PER_COURT;

  const weights = MATCHMAKING_PENALTY_WEIGHTS;
  const courtPenalty = (arrangement: Arrangement, court: number): number => {
    const [a1, a2, b1, b2] = courtSlice(arrangement, court);
    const ratings = [a1, a2, b1, b2].map(ratingOf);
    const averageA = (ratings[0] + ratings[1]) / 2;
    const averageB = (ratings[2] + ratings[3]) / 2;
    const repeatedPartners = partnerWeight(a1, a2) + partnerWeight(b1, b2);
    const repeatedOpponents =
      opponentWeight(a1, b1) +
      opponentWeight(a1, b2) +
      opponentWeight(a2, b1) +
      opponentWeight(a2, b2);
    const genders = [a1, a2, b1, b2].map((id) => genderById.get(id));
    const genderBonus = getSameGenderCourtGender(genders)
      ? MATCHMAKING_SAME_GENDER_COURT_BONUS
      : isMixedDoublesCourt([genders.slice(0, 2), genders.slice(2)])
        ? MATCHMAKING_MIXED_COURT_BONUS
        : 0;
    return (
      Math.abs(averageA - averageB) * weights.teamAverageGap +
      repeatedPartners * weights.repeatedPartner +
      repeatedOpponents * weights.repeatedOpponent +
      (Math.max(...ratings) - Math.min(...ratings)) * weights.courtRatingSpread -
      genderBonus
    );
  };
  // 특수 유형 판정. 판정 입력에 없는 선수가 있으면 그 코트는 특수 유형이 아니다
  const specialPlayers = input.specialPlayers;
  // 가산점은 이력 없이(리벤지 없이) 판정하고, 표시는 세션 완료 경기 이력으로 리벤지까지 판정한다
  const judgeCourt = (
    arrangement: Arrangement,
    court: number,
    history: readonly SpecialMatchHistoryMatch[] = [],
  ): SpecialMatch | null => {
    if (!specialPlayers) {
      return null;
    }
    const players = courtSlice(arrangement, court).map((id) =>
      specialPlayers.get(id),
    );
    const [a1, a2, b1, b2] = players;
    if (!a1 || !a2 || !b1 || !b2) {
      return null;
    }
    return judgeSpecialMatch(
      [
        [a1, a2],
        [b1, b2],
      ],
      history,
      { ratingExcluded: input.ratingExcluded ?? false },
    );
  };
  // 유형은 팀 순서와 상관없으므로 코트 키로 가산점을 캐시한다
  const bonusByCourtKey = new Map<string, number>();
  const courtBonus = (arrangement: Arrangement, court: number): number => {
    if (!specialPlayers) {
      return 0;
    }
    const key = courtKey(arrangement, court);
    const cached = bonusByCourtKey.get(key);
    if (cached !== undefined) {
      return cached;
    }
    const special = judgeCourt(arrangement, court);
    const bonus = special ? getSpecialMatchRecommendationBonus(special.kind) : 0;
    bonusByCourtKey.set(key, bonus);
    return bonus;
  };
  /** 대진 전체에서 가산점이 가장 큰 코트 하나만 뺀다 */
  const maxBonus = (bonuses: readonly number[]): number =>
    Math.max(0, ...bonuses);

  const courtOf = (slot: number): number =>
    Math.floor(slot / MATCHMAKING_PLAYERS_PER_COURT);
  const teamOf = (slot: number): number => Math.floor(slot / 2);

  const random = createRandom(input.seed);

  // 선발: 선발용 경기 수 오름차순. 같으면 아직 안 뛴 사람이 먼저고, 그다음만 난수로 순서를 정한다
  const selectionGames = collectSelectionGames(input.completedMatches);
  const selectionOrder = eligible
    .map((participant) => {
      const games = selectionGames.played.get(participant.id);
      return {
        id: participant.id,
        games: games ?? selectionGames.unplayed,
        hasPlayed: games !== undefined,
        tieBreak: random(),
      };
    })
    .sort(
      (a, b) =>
        a.games - b.games ||
        Number(a.hasPlayed) - Number(b.hasPlayed) ||
        a.tieBreak - b.tieBreak,
    );
  const selectedIds = new Set(
    selectionOrder.slice(0, selectedCount).map((entry) => entry.id),
  );
  const selected = eligible
    .filter((participant) => selectedIds.has(participant.id))
    .map((participant) => participant.id);
  const restingPlayerIds = waiting
    .filter((participant) => !selectedIds.has(participant.id))
    .map((participant) => participant.id);

  // 평가한 배치 중 (지금까지의 최저 + 여유폭) 안 대진만 대진 키로 모은다.
  // 대진이 같으면 감점도 같으므로 키마다 처음 본 배치 하나만 둔다. 최저가 나중에 내려가 밖으로 밀린 대진은 마지막에 거른다.
  const candidates = new Map<
    string,
    { arrangement: Arrangement; penalty: number }
  >();
  let bestPenalty = Number.POSITIVE_INFINITY;
  const isWithinMargin = (penalty: number): boolean =>
    penalty <=
    bestPenalty + MATCHMAKING_CANDIDATE_PENALTY_MARGIN + PENALTY_EPSILON;
  const record = (arrangement: Arrangement, penalty: number): void => {
    bestPenalty = Math.min(bestPenalty, penalty);
    if (!isWithinMargin(penalty)) {
      return;
    }
    const key = canonicalKey(arrangement, courtCount);
    if (!candidates.has(key)) {
      candidates.set(key, { arrangement: [...arrangement], penalty });
    }
  };

  for (let start = 0; start < MATCHMAKING_RANDOM_STARTS; start += 1) {
    const arrangement = shuffle(selected, random);
    const perCourt = Array.from({ length: courtCount }, (_, court) =>
      courtPenalty(arrangement, court),
    );
    const perBonus = Array.from({ length: courtCount }, (_, court) =>
      courtBonus(arrangement, court),
    );
    let penaltySum = perCourt.reduce((sum, value) => sum + value, 0);
    let total = penaltySum - maxBonus(perBonus);
    record(arrangement, total);

    // 두 자리 교환 국소 탐색(최선 개선). 같은 팀 안 교환은 같은 대진이라 건너뛴다
    let improved = true;
    while (improved) {
      improved = false;
      let bestSwap: { i: number; j: number; total: number } | null = null;
      for (let i = 0; i < selectedCount; i += 1) {
        for (let j = i + 1; j < selectedCount; j += 1) {
          if (teamOf(i) === teamOf(j)) {
            continue;
          }
          const courtI = courtOf(i);
          const courtJ = courtOf(j);
          [arrangement[i], arrangement[j]] = [arrangement[j], arrangement[i]];
          let swappedPenaltySum = penaltySum - perCourt[courtI];
          swappedPenaltySum += courtPenalty(arrangement, courtI);
          if (courtJ !== courtI) {
            swappedPenaltySum +=
              courtPenalty(arrangement, courtJ) - perCourt[courtJ];
          }
          const swappedBonuses = [...perBonus];
          swappedBonuses[courtI] = courtBonus(arrangement, courtI);
          swappedBonuses[courtJ] = courtBonus(arrangement, courtJ);
          const swappedTotal = swappedPenaltySum - maxBonus(swappedBonuses);
          record(arrangement, swappedTotal);
          [arrangement[i], arrangement[j]] = [arrangement[j], arrangement[i]];
          if (
            swappedTotal < total - PENALTY_EPSILON &&
            (bestSwap === null || swappedTotal < bestSwap.total)
          ) {
            bestSwap = { i, j, total: swappedTotal };
          }
        }
      }
      if (bestSwap) {
        const { i, j } = bestSwap;
        [arrangement[i], arrangement[j]] = [arrangement[j], arrangement[i]];
        for (const court of [courtOf(i), courtOf(j)]) {
          perCourt[court] = courtPenalty(arrangement, court);
          perBonus[court] = courtBonus(arrangement, court);
        }
        penaltySum = perCourt.reduce((sum, value) => sum + value, 0);
        total = penaltySum - maxBonus(perBonus);
        improved = true;
      }
    }
  }

  // 여유폭 안 후보를 감점 오름차순, 감점이 같으면 대진 키 순으로 줄 세운다
  const ranked = [...candidates.entries()]
    .filter(([, candidate]) => isWithinMargin(candidate.penalty))
    .sort(([keyA, a], [keyB, b]) => {
      if (Math.abs(a.penalty - b.penalty) > PENALTY_EPSILON) {
        return a.penalty - b.penalty;
      }
      return keyA < keyB ? -1 : keyA > keyB ? 1 : 0;
    });

  // 감점이 가장 낮은 대진(같으면 대진 키 순 첫 번째)을 고른다
  const result = {
    arrangement: ranked[0][1].arrangement,
    penalty: ranked[0][1].penalty,
    candidateCount: ranked.length,
  };

  // 코트마다 시작 때 저장할 판정과 같은 규칙(리벤지 포함)으로 특수 유형을 붙인다
  const specialHistory: SpecialMatchHistoryMatch[] = input.completedMatches.map(
    (match) => ({
      teamPlayerIds: match.teams,
      winningTeamIndex: match.winningTeamIndex ?? null,
    }),
  );

  const courts: RecommendedCourtPlan[] = [];
  for (let court = 0; court < courtCount; court += 1) {
    const [a1, a2, b1, b2] = courtSlice(result.arrangement, court);
    const repeatedPartnerPairs: Array<[string, string]> = [];
    const repeatedOpponentPairs: Array<[string, string]> = [];
    for (const [x, y] of [
      [a1, a2],
      [b1, b2],
    ] as const) {
      if (partnerWeight(x, y) > 0) {
        repeatedPartnerPairs.push([x, y]);
      }
    }
    for (const x of [a1, a2]) {
      for (const y of [b1, b2]) {
        if (opponentWeight(x, y) > 0) {
          repeatedOpponentPairs.push([x, y]);
        }
      }
    }
    courts.push({
      teams: [
        [a1, a2],
        [b1, b2],
      ],
      teamAverages: [
        (ratingOf(a1) + ratingOf(a2)) / 2,
        (ratingOf(b1) + ratingOf(b2)) / 2,
      ],
      repeatedPartnerPairs,
      repeatedOpponentPairs,
      specialMatch: judgeCourt(result.arrangement, court, specialHistory),
    });
  }

  return {
    courts,
    restingPlayerIds,
    penalty: result.penalty,
    candidateCount: result.candidateCount,
  };
};
