import { describe, expect, it } from "vitest";
import { RULE_VARIANTS } from "./variants";
import {
  createRandom,
  getMeanPointShare,
  getPointProbability,
  playGame,
  runWorld,
  type WorldOptions,
} from "./world";

const OPTIONS: WorldOptions = {
  members: 30,
  months: 6,
  matchesPerMonth: 25,
  matchesSpread: 10,
  initialRating: 2.5,
  initialConfidence: 100,
  matching: "balanced",
  trueScale: null,
  formNoise: 0,
  newcomers: {
    everyWeeks: 5,
    mode: "replace",
    rating: 2.5,
    skill: { label: "신규 실력 2.5", min: 2.5, max: 2.5 },
  },
};

const findVariant = (id: string) =>
  RULE_VARIANTS.find((variant) => variant.id === id)!;

describe("평점 규칙 시뮬레이션 세계", () => {
  it("점수 확률은 한 게임의 평균 득점률이 기대 득점률과 같도록 푼다", () => {
    for (const expectedShare of [0.5, 0.577, 0.651, 0.8]) {
      expect(
        getMeanPointShare(getPointProbability(expectedShare)),
      ).toBeCloseTo(expectedShare, 4);
    }
  });

  it("경기는 11점 이상·2점 차로 끝난다", () => {
    const random = createRandom(3);

    for (let index = 0; index < 500; index += 1) {
      const { scoreA, scoreB } = playGame(random, 0.5);
      expect(Math.max(scoreA, scoreB)).toBeGreaterThanOrEqual(11);
      expect(Math.abs(scoreA - scoreB)).toBeGreaterThanOrEqual(2);
    }
  });

  it("같은 seed면 결과가 같다", () => {
    const variant = findVariant("k2-boost2");

    expect(runWorld(OPTIONS, variant, 11)).toEqual(
      runWorld(OPTIONS, variant, 11),
    );
  });

  it("3개월마다 지표를 내고 1인당 한 달 25경기쯤 뛴다", () => {
    const result = runWorld(OPTIONS, findVariant("current"), 5);

    expect(result.checkpoints.map((checkpoint) => checkpoint.month)).toEqual([
      3, 6,
    ]);
    expect(result.meanMatchesPerMemberMonth).toBeGreaterThan(22);
    expect(result.meanMatchesPerMemberMonth).toBeLessThan(28);
  });

  it("신규 유입을 끄면 실력 구성이 바뀌지 않는다", () => {
    const result = runWorld(
      { ...OPTIONS, newcomers: null },
      findVariant("current"),
      5,
    );
    const [first, last] = result.checkpoints;

    expect(last.memberCount).toBe(30);
    expect(last.meanSkill).toBe(first.meanSkill);
  });

  it("대체 유입은 인원을 유지하고 추가 유입은 인원을 늘린다", () => {
    const replaced = runWorld(OPTIONS, findVariant("current"), 5);
    const added = runWorld(
      { ...OPTIONS, newcomers: { ...OPTIONS.newcomers!, mode: "add" } },
      findVariant("current"),
      5,
    );

    expect(replaced.checkpoints[1].memberCount).toBe(30);
    // 180일 동안 35일마다 한 명
    expect(added.checkpoints[1].memberCount).toBe(35);
  });

  it("자리 잡은 클럽으로 시작하면 초기 회원은 평점 = 실력에서 출발한다", () => {
    const result = runWorld(
      { ...OPTIONS, months: 3, initialRating: "skill", newcomers: null },
      findVariant("current"),
      5,
    );

    expect(result.checkpoints[0].establishedMeanAbsDiff).toBeLessThan(0.2);
    expect(result.checkpoints[0].startedNewMeanAbsDiff).toBeNull();
  });
});
