/**
 * 평점 규칙을 바꾸면 결과가 어떻게 달라지는지 가상 회원으로 돌려 본다.
 * 운영 DB를 읽지 않고, 운영 평점 계산도 바꾸지 않는다.
 *
 *   pnpm sim:rating                                  # 기본 세계·기본 규칙 묶음
 *   pnpm sim:rating --newcomers off                  # 신규 유입 끔
 *   pnpm sim:rating --initial-rating skill           # 자리 잡은 클럽(평점 = 실력)에서 시작
 *   pnpm sim:rating --variants current,k2-boost3 --months 36 --detail
 *   pnpm sim:rating --help
 *
 * 규칙 변형은 variants.ts에 추가한다.
 */
import { parseArgs } from "node:util";
import { renderReport, type ReportGroup } from "./report";
import { describeRules, type RatingRules } from "./rules";
import { DEFAULT_VARIANT_IDS, RULE_VARIANTS, type RuleVariant } from "./variants";
import {
  CHECKPOINT_EVERY_MONTHS,
  INITIAL_SKILL_RANGE,
  summarizeVariant,
  type SkillAssumption,
  type WorldOptions,
} from "./world";

const SKILL_RANGE_LABEL = `실력 ${INITIAL_SKILL_RANGE.min.toFixed(1)}~${INITIAL_SKILL_RANGE.max.toFixed(1)}`;

const HELP = `평점 규칙 시뮬레이션

세계
  --members <n>             초기 회원 수 (기본 30, ${SKILL_RANGE_LABEL} 균등)
  --months <n>              기간, ${CHECKPOINT_EVERY_MONTHS}개월마다 표에 나온다 (기본 12)
  --matches-per-month <n>   1인당 한 달 경기 수 (기본 25)
  --matches-spread <n>      그 ± 폭 (기본 10)
  --initial-rating <값>     초기 회원 시작 평점. 숫자면 전원 그 값에서 신규처럼 시작,
                            skill이면 자리 잡은 회원으로 평점 = 실력 (기본 2.5)
  --initial-confidence <n>  --initial-rating skill일 때 초기 confidence (기본 100)
  --matching <방식>         balanced(평점 균형) | random (기본 balanced)
  --true-scale <n>          실력 차 → 득점률 곡선의 폭 (기본: 운영 산식과 같은 1.48)
  --form-noise <n>          경기마다 실력에 더하는 컨디션 표준편차 (기본 0)

신규 회원
  --newcomers <on|off>      신규 유입 (기본 on)
  --newcomer-every <주>     유입 간격 (기본 5)
  --newcomer-mode <방식>    replace(기존 한 명 대체) | add(인원 증가) (기본 replace)
  --newcomer-rating <n>     신규 시작 평점 (기본 2.5)
  --newcomer-skill <목록>   신규 실제 실력 가정, 쉼표로 여러 개 (기본 2.5,2.4-3.2,3.0)

규칙
  --variants <목록>         비교할 변형 id (기본 ${DEFAULT_VARIANT_IDS.join(",")})
                            전체: ${RULE_VARIANTS.map((variant) => variant.id).join(", ")}
  --conf-gain <peer|n>      운영 산식이 아닌 변형의 confidence 증가를 덮어쓴다
  --season <off|개월>       운영 산식이 아닌 변형의 시즌 길이를 덮어쓴다

실행·출력
  --runs <n>                반복 수 (기본 200)
  --seed <n>                난수 seed (기본 1)
  --diff <abs|signed>       차 평균을 절대값으로 낼지 부호를 살릴지 (기본 abs)
  --detail                  마지막 시점 자세히, 신규 회원 경기 수별 차
  --format <text|md>        출력 형식 (기본 text)
`;

const fail = (message: string): never => {
  console.error(message);
  process.exit(1);
};

const parseNumber = (name: string, value: string) => {
  const parsed = Number(value);
  return Number.isFinite(parsed)
    ? parsed
    : fail(`--${name} 값이 숫자가 아니에요: ${value}`);
};

const parseChoice = <T extends string>(
  name: string,
  value: string,
  choices: readonly T[],
): T =>
  choices.includes(value as T)
    ? (value as T)
    : fail(`--${name}은 ${choices.join(" | ")} 중 하나여야 해요: ${value}`);

const parseSkillAssumption = (text: string): SkillAssumption => {
  const range = /^(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)$/.exec(text);
  if (range) {
    return {
      label: `신규 실력 ${range[1]}~${range[2]}`,
      min: Number(range[1]),
      max: Number(range[2]),
    };
  }
  const value = parseNumber("newcomer-skill", text);
  return { label: `신규 실력 ${text}`, min: value, max: value };
};

const { values } = parseArgs({
  options: {
    members: { type: "string", default: "30" },
    months: { type: "string", default: "12" },
    "matches-per-month": { type: "string", default: "25" },
    "matches-spread": { type: "string", default: "10" },
    "initial-rating": { type: "string", default: "2.5" },
    "initial-confidence": { type: "string", default: "100" },
    matching: { type: "string", default: "balanced" },
    "true-scale": { type: "string" },
    "form-noise": { type: "string", default: "0" },
    newcomers: { type: "string", default: "on" },
    "newcomer-every": { type: "string", default: "5" },
    "newcomer-mode": { type: "string", default: "replace" },
    "newcomer-rating": { type: "string", default: "2.5" },
    "newcomer-skill": { type: "string", default: "2.5,2.4-3.2,3.0" },
    variants: { type: "string", default: DEFAULT_VARIANT_IDS.join(",") },
    "conf-gain": { type: "string" },
    season: { type: "string" },
    runs: { type: "string", default: "200" },
    seed: { type: "string", default: "1" },
    diff: { type: "string", default: "abs" },
    detail: { type: "boolean", default: false },
    format: { type: "string", default: "text" },
    help: { type: "boolean", default: false },
  },
});

if (values.help) {
  console.log(HELP);
  process.exit(0);
}

const ruleOverrides: Partial<RatingRules> = {};
if (values["conf-gain"] != null) {
  ruleOverrides.confidenceGain =
    values["conf-gain"] === "peer"
      ? "peer"
      : parseNumber("conf-gain", values["conf-gain"]);
}
if (values.season != null) {
  ruleOverrides.seasonMonths =
    values.season === "off" ? null : parseNumber("season", values.season);
  if ((ruleOverrides.seasonMonths ?? 1) <= 0) {
    fail("--season은 off이거나 0보다 커야 해요.");
  }
}

const variants: RuleVariant[] = values.variants.split(",").map((id) => {
  const variant =
    RULE_VARIANTS.find((candidate) => candidate.id === id.trim()) ??
    fail(`모르는 변형이에요: ${id}`);
  return variant.rules
    ? { ...variant, rules: { ...variant.rules, ...ruleOverrides } }
    : variant;
});

const initialRating = values["initial-rating"];
const newcomersOn =
  parseChoice("newcomers", values.newcomers, ["on", "off"] as const) === "on";
const newcomerEveryWeeks = parseNumber(
  "newcomer-every",
  values["newcomer-every"],
);
const newcomerMode = parseChoice("newcomer-mode", values["newcomer-mode"], [
  "replace",
  "add",
] as const);
const newcomerRating = parseNumber(
  "newcomer-rating",
  values["newcomer-rating"],
);
const trueScale =
  values["true-scale"] == null
    ? undefined
    : parseNumber("true-scale", values["true-scale"]);

const baseOptions: Omit<WorldOptions, "newcomers"> = {
  members: parseNumber("members", values.members),
  months: parseNumber("months", values.months),
  matchesPerMonth: parseNumber(
    "matches-per-month",
    values["matches-per-month"],
  ),
  matchesSpread: parseNumber("matches-spread", values["matches-spread"]),
  initialRating:
    initialRating === "skill"
      ? "skill"
      : parseNumber("initial-rating", initialRating),
  initialConfidence: parseNumber(
    "initial-confidence",
    values["initial-confidence"],
  ),
  matching: parseChoice("matching", values.matching, [
    "balanced",
    "random",
  ] as const),
  trueScale,
  formNoise: parseNumber("form-noise", values["form-noise"]),
};

const runs = parseNumber("runs", values.runs);
const seed = parseNumber("seed", values.seed);

if (
  baseOptions.months < CHECKPOINT_EVERY_MONTHS ||
  baseOptions.months % CHECKPOINT_EVERY_MONTHS !== 0
) {
  fail(`--months는 ${CHECKPOINT_EVERY_MONTHS}의 배수여야 해요.`);
}
if (!Number.isInteger(baseOptions.members) || baseOptions.members < 4) {
  fail("--members는 4 이상의 정수여야 해요.");
}
if (baseOptions.matchesPerMonth < 0 || baseOptions.matchesSpread < 0) {
  fail("--matches-per-month와 --matches-spread는 0 이상이어야 해요.");
}
if (newcomerEveryWeeks <= 0) {
  fail("--newcomer-every는 0보다 커야 해요.");
}
if (!Number.isInteger(runs) || runs < 1) {
  fail("--runs는 1 이상의 정수여야 해요.");
}
const format = parseChoice("format", values.format, ["text", "md"] as const);
const diff = parseChoice("diff", values.diff, ["abs", "signed"] as const);

const skillAssumptions = newcomersOn
  ? values["newcomer-skill"]
      .split(",")
      .map((text) => parseSkillAssumption(text.trim()))
  : [null];

const groups: ReportGroup[] = skillAssumptions.map((skill) => {
  const options: WorldOptions = {
    ...baseOptions,
    newcomers: skill
      ? {
          everyWeeks: newcomerEveryWeeks,
          mode: newcomerMode,
          rating: newcomerRating,
          skill,
        }
      : null,
  };
  return {
    label: skillAssumptions.length > 1 ? (skill?.label ?? null) : null,
    summaries: variants.map((variant) =>
      summarizeVariant(options, variant, runs, seed),
    ),
  };
});

const describeWorld = () => {
  const start =
    baseOptions.initialRating === "skill"
      ? `초기 회원 평점 = 실력(confidence ${baseOptions.initialConfidence})`
      : `초기 회원 전원 ${baseOptions.initialRating}에서 신규로 시작`;
  const inflow = newcomersOn
    ? `신규 유입 켬(${newcomerEveryWeeks}주마다 1명, ${newcomerRating} 시작, ${
        newcomerMode === "replace" ? "기존 한 명 대체" : "인원 증가"
      }${
        skillAssumptions.length === 1
          ? `, ${skillAssumptions[0]?.label ?? ""}`
          : ""
      })`
    : "신규 유입 끔";
  const played = groups[0].summaries[0].meanMatchesPerMemberMonth.toFixed(1);
  return [
    `${baseOptions.members}명(${SKILL_RANGE_LABEL}) · ${start} · ${inflow}`,
    `1인당 한 달 ${baseOptions.matchesPerMonth}±${baseOptions.matchesSpread}경기(실제 평균 ${played}) · ${
      baseOptions.matching === "balanced" ? "평점 균형" : "무작위"
    } 복식 · 득점률 곡선 ${trueScale ?? "운영 산식과 같음"}${
      baseOptions.formNoise > 0 ? ` · 컨디션 ±${baseOptions.formNoise}` : ""
    } · ${runs}회 평균(seed ${seed})`,
  ];
};

const header = [
  ...describeWorld(),
  ...variants.map(
    (variant) =>
      `${variant.label}: ${
        variant.rules
          ? describeRules(variant.rules)
          : "운영 산식 그대로(신규 시작 평점만 위 값)"
      }`,
  ),
];
console.log(
  (format === "md" ? header.map((line) => `- ${line}`) : header).join("\n"),
);
console.log("");
console.log(renderReport(groups, { format, diff, detail: values.detail }));
