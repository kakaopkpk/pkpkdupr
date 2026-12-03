import { describe, expect, it } from "vitest";
import {
  createProductionEngine,
  createRulesEngine,
  CURRENT_RULES,
  getRiseBoost,
  type RatingRules,
  type SimMatch,
} from "./rules";
import { createRandom, playGame } from "./world";

const DAY_MS = 24 * 60 * 60 * 1000;

const createRandomMatch = (random: () => number): SimMatch => ({
  ...playGame(random, 0.2 + random() * 0.6),
  participants: [0, 0, 1, 1].map((teamIndex, index) => ({
    id: `p${index}`,
    teamIndex: teamIndex as 0 | 1,
    rating: 2 + random() * 3,
    confidence: Math.floor(random() * 101),
    ratedMatches: Math.floor(random() * 30),
    inactiveElapsedMs:
      random() < 0.3 ? undefined : Math.floor(random() * 60 * DAY_MS),
  })),
});

const createMatch = (
  rating: number,
  ratedMatches: number,
  scoreA: number,
  scoreB: number,
): SimMatch => ({
  scoreA,
  scoreB,
  participants: [0, 0, 1, 1].map((teamIndex, index) => ({
    id: `p${index}`,
    teamIndex: teamIndex as 0 | 1,
    rating,
    confidence: 0,
    ratedMatches,
  })),
});

describe("평점 규칙 시뮬레이션 산식", () => {
  it("기본 규칙이면 운영 replayMatch와 결과가 같다", () => {
    const random = createRandom(7);
    const production = createProductionEngine();
    const rules = createRulesEngine(CURRENT_RULES);

    for (let index = 0; index < 3000; index += 1) {
      const match = createRandomMatch(random);
      expect(rules(match)).toEqual(production(match));
    }
  });

  it("상승 배수는 첫 경기의 시작 배수에서 일정하게 내려 11번째 경기부터 1이다", () => {
    const rules: RatingRules = {
      ...CURRENT_RULES,
      riseBoost: { start: 3, matches: 10 },
    };

    expect(getRiseBoost(rules, 0)).toBe(3);
    expect(getRiseBoost(rules, 5)).toBe(2);
    expect(getRiseBoost(rules, 9)).toBeCloseTo(1.2);
    expect(getRiseBoost(rules, 10)).toBe(1);
    expect(getRiseBoost(CURRENT_RULES, 0)).toBe(1);
  });

  it("상승 배수는 오르는 변화량에만 곱한다", () => {
    const base: RatingRules = { ...CURRENT_RULES, maxChange: null };
    const boosted: RatingRules = {
      ...base,
      riseBoost: { start: 2, matches: 10 },
    };
    const match = createMatch(3, 0, 11, 5);
    const plain = createRulesEngine(base)(match);
    const withBoost = createRulesEngine(boosted)(match);

    expect(withBoost.p0.rating - 3).toBeCloseTo((plain.p0.rating - 3) * 2, 3);
    expect(withBoost.p2.rating).toBe(plain.p2.rating);
  });

  it("상한이 없으면 한 경기 변화가 0.2를 넘을 수 있다", () => {
    const rules: RatingRules = {
      ...CURRENT_RULES,
      kFactors: [0.64, 0.4, 0.24, 0.16],
    };
    const match = createMatch(3, 100, 11, 0);

    expect(createRulesEngine(rules)(match).p0.rating).toBe(3.2);
    expect(
      createRulesEngine({ ...rules, maxChange: null })(match).p0.rating,
    ).toBe(3.32);
  });

  it("confidence 증가를 고정값으로 바꿀 수 있다", () => {
    const match = createMatch(3, 100, 11, 9);

    expect(
      createRulesEngine({ ...CURRENT_RULES, confidenceGain: 2 })(match).p0
        .confidence,
    ).toBe(2);
  });
});
