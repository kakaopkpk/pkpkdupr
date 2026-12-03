import { getExpectedPointShare } from "../../src/services/ScorePerformanceRatingService";
import {
  createProductionEngine,
  createRulesEngine,
  type RatingEngine,
  type SimParticipant,
} from "./rules";
import type { RuleVariant } from "./variants";

/** 신규 회원의 실제 실력 가정. 한 값이거나 구간(고르게 뽑음)이다 */
export interface SkillAssumption {
  label: string;
  min: number;
  max: number;
}

export interface WorldOptions {
  /** 초기 회원 수 */
  members: number;
  months: number;
  /** 1인당 한 달 경기 수의 가운데 값과 ± 폭 */
  matchesPerMonth: number;
  matchesSpread: number;
  /**
   * 초기 회원의 시작 평점. 숫자면 전원이 그 값에서 신규 회원처럼(confidence 0, 0경기)
   * 시작하고, "skill"이면 자리 잡은 회원으로 평점 = 실력에서 시작한다.
   */
  initialRating: number | "skill";
  /** `initialRating`이 "skill"일 때 초기 회원의 confidence */
  initialConfidence: number;
  /** 팀 나누기. balanced는 네 명의 평점으로 팀 평균 차가 가장 작은 조합이다 */
  matching: "balanced" | "random";
  /** 실제 실력 차를 득점률로 바꾸는 곡선의 폭. null이면 운영 산식과 같은 곡선이다 */
  trueScale: number | null;
  /** 경기마다 선수 실력에 더하는 그날 컨디션의 표준편차 */
  formNoise: number;
  newcomers: {
    everyWeeks: number;
    /** replace면 기존 회원 한 명이 나가고, add면 인원이 늘어난다 */
    mode: "replace" | "add";
    rating: number;
    skill: SkillAssumption;
  } | null;
}

export interface Checkpoint {
  month: number;
  memberCount: number;
  meanAbsDiff: number;
  meanSignedDiff: number;
  meanRating: number;
  meanSkill: number;
  /** 신규로 시작한 회원과 자리 잡은 채 시작한 회원의 |평점 − 실력| 평균 */
  startedNewMeanAbsDiff: number | null;
  establishedMeanAbsDiff: number | null;
}

/** 신규로 시작한 회원이 이 경기 수를 채운 시점의 |평점 − 실력|을 모은다 */
export const NEW_MEMBER_MILESTONES = [10, 20, 40] as const;

export interface RunResult {
  checkpoints: Checkpoint[];
  matchCount: number;
  /** 회원·달마다 실제로 뛴 경기 수의 평균 */
  meanMatchesPerMemberMonth: number;
  newMemberAbsDiffAt: Record<number, number[]>;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const MONTH_MS = 30 * DAY_MS;
const WEEK_MS = 7 * DAY_MS;
const CHECKPOINT_EVERY_MONTHS = 3;
/** 자리 잡은 회원은 상승 배수 대상이 아니도록 충분히 큰 경기 수에서 시작한다 */
const ESTABLISHED_RATED_MATCHES = 1000;
const GAME_POINTS = 11;

export type Random = () => number;

export const createRandom = (seed: number): Random => {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

const uniform = (random: Random, min: number, max: number) =>
  min + (max - min) * random();

const randomInt = (random: Random, min: number, max: number) =>
  Math.floor(uniform(random, min, max + 1));

const gaussian = (random: Random) =>
  Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());

const binomial = (n: number, k: number) => {
  let value = 1;
  for (let i = 1; i <= k; i += 1) {
    value = (value * (n - k + i)) / i;
  }
  return value;
};

/** 점수 하나를 확률 p로 딸 때 11점·2점 차 한 게임의 평균 득점률 */
export const getMeanPointShare = (p: number) => {
  const q = 1 - p;
  let share = 0;
  for (let loser = 0; loser <= GAME_POINTS - 2; loser += 1) {
    const ways = binomial(GAME_POINTS - 1 + loser, loser);
    const total = GAME_POINTS + loser;
    share += ways * p ** GAME_POINTS * q ** loser * (GAME_POINTS / total);
    share += ways * q ** GAME_POINTS * p ** loser * (loser / total);
  }
  const deuce =
    binomial(2 * (GAME_POINTS - 1), GAME_POINTS - 1) *
    (p * q) ** (GAME_POINTS - 1);
  let stillTied = deuce;
  for (let extra = 0; extra < 200; extra += 1) {
    const winner = GAME_POINTS + 1 + extra;
    const loser = GAME_POINTS - 1 + extra;
    share += stillTied * p * p * (winner / (winner + loser));
    share += stillTied * q * q * (loser / (winner + loser));
    stillTied *= 2 * p * q;
  }
  return share;
};

const POINT_PROBABILITY_STEPS = 2000;
let pointProbabilityTable: Float64Array | null = null;

const solvePointProbability = (expectedShare: number) => {
  let low = 0;
  let high = 1;
  for (let i = 0; i < 50; i += 1) {
    const middle = (low + high) / 2;
    if (getMeanPointShare(middle) < expectedShare) {
      low = middle;
    } else {
      high = middle;
    }
  }
  return (low + high) / 2;
};

/**
 * 한 게임의 평균 득점률이 기대 득점률과 같아지는 점수 하나의 확률.
 * 득점률은 앞선 쪽이 11점에서 멈춰 기대값이 p보다 0.5에서 멀어지므로 역으로 푼다.
 */
export const getPointProbability = (expectedShare: number) => {
  if (!pointProbabilityTable) {
    pointProbabilityTable = Float64Array.from(
      { length: POINT_PROBABILITY_STEPS + 1 },
      (_, index) => solvePointProbability(index / POINT_PROBABILITY_STEPS),
    );
  }
  const position =
    Math.min(1, Math.max(0, expectedShare)) * POINT_PROBABILITY_STEPS;
  const index = Math.min(POINT_PROBABILITY_STEPS - 1, Math.floor(position));
  const fraction = position - index;
  return (
    pointProbabilityTable[index] * (1 - fraction) +
    pointProbabilityTable[index + 1] * fraction
  );
};

export const playGame = (random: Random, pointProbability: number) => {
  let scoreA = 0;
  let scoreB = 0;
  while (
    Math.max(scoreA, scoreB) < GAME_POINTS ||
    Math.abs(scoreA - scoreB) < 2
  ) {
    if (random() < pointProbability) {
      scoreA += 1;
    } else {
      scoreB += 1;
    }
  }
  return { scoreA, scoreB };
};

interface Member {
  id: string;
  skill: number;
  rating: number;
  confidence: number;
  ratedMatches: number;
  lastPlayedAt: number | null;
  /** 2.5 같은 시작 평점에서 신규로 시작했는지 */
  startedNew: boolean;
  /** 이번 달에 더 뛸 경기 수 */
  remaining: number;
}

const TEAM_SPLITS: Array<[number, number, number, number]> = [
  [0, 1, 2, 3],
  [0, 2, 1, 3],
  [0, 3, 1, 2],
];

const pickPlayers = (random: Random, candidates: Member[]) => {
  const pool = [...candidates];
  const picked: Member[] = [];
  let totalWeight = pool.reduce((sum, member) => sum + member.remaining, 0);
  while (picked.length < 4) {
    let target = random() * totalWeight;
    let index = 0;
    while (index < pool.length - 1 && target >= pool[index].remaining) {
      target -= pool[index].remaining;
      index += 1;
    }
    const [member] = pool.splice(index, 1);
    totalWeight -= member.remaining;
    picked.push(member);
  }
  return picked;
};

const splitTeams = (
  random: Random,
  players: Member[],
  matching: WorldOptions["matching"],
) => {
  if (matching === "random") {
    return TEAM_SPLITS[randomInt(random, 0, TEAM_SPLITS.length - 1)];
  }
  let best = TEAM_SPLITS[0];
  let bestGap = Infinity;
  for (const split of TEAM_SPLITS) {
    const gap = Math.abs(
      players[split[0]].rating +
        players[split[1]].rating -
        players[split[2]].rating -
        players[split[3]].rating,
    );
    if (gap < bestGap) {
      best = split;
      bestGap = gap;
    }
  }
  return best;
};

const mean = (values: number[]) =>
  values.length
    ? values.reduce((sum, value) => sum + value, 0) / values.length
    : 0;

const meanOrNull = (values: number[]) => (values.length ? mean(values) : null);

const takeCheckpoint = (month: number, members: Member[]): Checkpoint => {
  const absDiffs = (group: Member[]) =>
    group.map((member) => Math.abs(member.rating - member.skill));
  return {
    month,
    memberCount: members.length,
    meanAbsDiff: mean(absDiffs(members)),
    meanSignedDiff: mean(members.map((member) => member.rating - member.skill)),
    meanRating: mean(members.map((member) => member.rating)),
    meanSkill: mean(members.map((member) => member.skill)),
    startedNewMeanAbsDiff: meanOrNull(
      absDiffs(members.filter((member) => member.startedNew)),
    ),
    establishedMeanAbsDiff: meanOrNull(
      absDiffs(members.filter((member) => !member.startedNew)),
    ),
  };
};

/**
 * 가상 클럽 한 번을 돌린다. 같은 seed면 회원 실력·참여 빈도·신규 유입 시점이
 * 규칙 변형과 상관없이 같아, 변형 사이의 차이가 규칙에서만 나온다.
 */
export const runWorld = (
  options: WorldOptions,
  variant: RuleVariant,
  seed: number,
): RunResult => {
  const worldRandom = createRandom(seed);
  const playRandom = createRandom(seed ^ 0x9e3779b9);
  const engine: RatingEngine = variant.rules
    ? createRulesEngine(variant.rules)
    : createProductionEngine();
  const seasonMonths = variant.rules?.seasonMonths ?? null;
  const trueScale = options.trueScale ?? undefined;
  let nextMemberNumber = 0;

  const createMember = (
    skill: number,
    start: { rating: number; confidence: number; startedNew: boolean },
  ): Member => ({
    id: `m${(nextMemberNumber += 1)}`,
    skill,
    rating: start.rating,
    confidence: start.confidence,
    ratedMatches: start.startedNew ? 0 : ESTABLISHED_RATED_MATCHES,
    lastPlayedAt: null,
    startedNew: start.startedNew,
    remaining: 0,
  });

  const members: Member[] = Array.from({ length: options.members }, () => {
    const skill = uniform(worldRandom, 2, 4);
    return options.initialRating === "skill"
      ? createMember(skill, {
          rating: skill,
          confidence: options.initialConfidence,
          startedNew: false,
        })
      : createMember(skill, {
          rating: options.initialRating,
          confidence: 0,
          startedNew: true,
        });
  });

  const drawMonthlyMatches = () =>
    Math.max(
      0,
      randomInt(
        worldRandom,
        options.matchesPerMonth - options.matchesSpread,
        options.matchesPerMonth + options.matchesSpread,
      ),
    );

  const newcomerIntervalMs = options.newcomers
    ? options.newcomers.everyWeeks * WEEK_MS
    : Infinity;
  let nextArrivalAt = newcomerIntervalMs;

  let matchCount = 0;
  let memberMonths = 0;

  const admitNewcomers = (now: number, monthStart: number) => {
    const newcomers = options.newcomers;
    while (newcomers && nextArrivalAt <= now) {
      if (newcomers.mode === "replace" && members.length > 0) {
        members.splice(randomInt(worldRandom, 0, members.length - 1), 1);
      }
      const member = createMember(
        uniform(worldRandom, newcomers.skill.min, newcomers.skill.max),
        { rating: newcomers.rating, confidence: 0, startedNew: true },
      );
      const monthLeft = Math.max(0, 1 - (now - monthStart) / MONTH_MS);
      member.remaining = Math.round(drawMonthlyMatches() * monthLeft);
      members.push(member);
      if (newcomers.mode === "add") {
        memberMonths += monthLeft;
      }
      nextArrivalAt += newcomerIntervalMs;
    }
  };

  const checkpoints: Checkpoint[] = [];
  const newMemberAbsDiffAt: Record<number, number[]> = Object.fromEntries(
    NEW_MEMBER_MILESTONES.map((milestone) => [milestone, []]),
  );

  for (let month = 0; month < options.months; month += 1) {
    const monthStart = month * MONTH_MS;

    if (seasonMonths != null && month % seasonMonths === 0) {
      for (const member of members) {
        member.confidence = 0;
      }
    }

    for (const member of members) {
      member.remaining = drawMonthlyMatches();
    }
    const plannedMatches = Math.max(
      1,
      Math.floor(
        members.reduce((sum, member) => sum + member.remaining, 0) / 4,
      ),
    );
    memberMonths += members.length;

    for (let index = 0; ; index += 1) {
      const now =
        monthStart + Math.min(0.999, index / plannedMatches) * MONTH_MS;
      admitNewcomers(now, monthStart);

      const candidates = members.filter((member) => member.remaining > 0);
      if (candidates.length < 4) {
        break;
      }
      const players = pickPlayers(playRandom, candidates);
      const split = splitTeams(playRandom, players, options.matching);
      const form = (member: Member) =>
        member.skill +
        (options.formNoise > 0 ? gaussian(playRandom) * options.formNoise : 0);
      const teamSkill = (first: number, second: number) =>
        (form(players[first]) + form(players[second])) / 2;
      const expectedShare = getExpectedPointShare(
        teamSkill(split[0], split[1]),
        teamSkill(split[2], split[3]),
        trueScale,
      );
      const { scoreA, scoreB } = playGame(
        playRandom,
        getPointProbability(expectedShare),
      );

      const participants: SimParticipant[] = split.map(
        (playerIndex, position) => {
          const member = players[playerIndex];
          return {
            id: member.id,
            teamIndex: position < 2 ? 0 : 1,
            rating: member.rating,
            confidence: member.confidence,
            ratedMatches: member.ratedMatches,
            inactiveElapsedMs:
              member.lastPlayedAt == null
                ? undefined
                : now - member.lastPlayedAt,
          };
        },
      );
      const result = engine({ participants, scoreA, scoreB });

      for (const member of players) {
        member.rating = result[member.id].rating;
        member.confidence = result[member.id].confidence;
        member.ratedMatches += 1;
        member.lastPlayedAt = now;
        member.remaining -= 1;
        if (member.startedNew && member.ratedMatches in newMemberAbsDiffAt) {
          newMemberAbsDiffAt[member.ratedMatches].push(
            Math.abs(member.rating - member.skill),
          );
        }
      }
      matchCount += 1;
    }

    admitNewcomers(monthStart + MONTH_MS - 1, monthStart);

    if ((month + 1) % CHECKPOINT_EVERY_MONTHS === 0) {
      checkpoints.push(takeCheckpoint(month + 1, members));
    }
  }

  return {
    checkpoints,
    matchCount,
    meanMatchesPerMemberMonth: (matchCount * 4) / memberMonths,
    newMemberAbsDiffAt,
  };
};

export interface VariantSummary {
  variant: RuleVariant;
  checkpoints: Array<
    Checkpoint & {
      /** 반복 사이의 표준편차 */
      meanAbsDiffStdev: number;
      meanRatingStdev: number;
    }
  >;
  newMemberAbsDiffAt: Record<number, number | null>;
  meanMatchesPerMemberMonth: number;
}

const stdev = (values: number[]) => {
  const average = mean(values);
  return Math.sqrt(mean(values.map((value) => (value - average) ** 2)));
};

/** 한 변형을 seed만 바꿔 여러 번 돌려 평균을 낸다 */
export const summarizeVariant = (
  options: WorldOptions,
  variant: RuleVariant,
  runs: number,
  seed: number,
): VariantSummary => {
  const results = Array.from({ length: runs }, (_, run) =>
    runWorld(options, variant, seed + run),
  );
  const checkpointCount = results[0].checkpoints.length;
  const pick = (index: number, read: (checkpoint: Checkpoint) => number | null) =>
    results
      .map((result) => read(result.checkpoints[index]))
      .filter((value): value is number => value != null);

  return {
    variant,
    checkpoints: Array.from({ length: checkpointCount }, (_, index) => ({
      month: results[0].checkpoints[index].month,
      memberCount: mean(pick(index, (c) => c.memberCount)),
      meanAbsDiff: mean(pick(index, (c) => c.meanAbsDiff)),
      meanSignedDiff: mean(pick(index, (c) => c.meanSignedDiff)),
      meanRating: mean(pick(index, (c) => c.meanRating)),
      meanSkill: mean(pick(index, (c) => c.meanSkill)),
      startedNewMeanAbsDiff: meanOrNull(
        pick(index, (c) => c.startedNewMeanAbsDiff),
      ),
      establishedMeanAbsDiff: meanOrNull(
        pick(index, (c) => c.establishedMeanAbsDiff),
      ),
      meanAbsDiffStdev: stdev(pick(index, (c) => c.meanAbsDiff)),
      meanRatingStdev: stdev(pick(index, (c) => c.meanRating)),
    })),
    newMemberAbsDiffAt: Object.fromEntries(
      NEW_MEMBER_MILESTONES.map((milestone) => [
        milestone,
        meanOrNull(
          results.flatMap((result) => result.newMemberAbsDiffAt[milestone]),
        ),
      ]),
    ),
    meanMatchesPerMemberMonth: mean(
      results.map((result) => result.meanMatchesPerMemberMonth),
    ),
  };
};
