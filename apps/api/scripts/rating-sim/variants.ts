import { CURRENT_RULES, type RatingRules } from "./rules";

/**
 * 비교할 규칙 변형. 새 규칙은 여기에 한 줄 추가하고 `--variants <id>`로 고른다.
 * `rules`가 없는 변형은 운영 산식을 그대로 부른다.
 */
export interface RuleVariant {
  id: string;
  label: string;
  rules?: RatingRules;
}

const DOUBLED_K_FACTORS: RatingRules["kFactors"] = [0.64, 0.4, 0.24, 0.16];

/** 시즌 2 후보의 공통 바탕: K 2배, 상한 없음, confidence 경기당 +2, 반기 시즌 */
const SEASON_2_BASE: RatingRules = {
  ...CURRENT_RULES,
  kFactors: DOUBLED_K_FACTORS,
  maxChange: null,
  confidenceGain: 2,
  seasonMonths: 6,
};

export const RULE_VARIANTS: RuleVariant[] = [
  { id: "current", label: "현재" },
  { id: "k2", label: "K 2배·상한 없음", rules: SEASON_2_BASE },
  {
    id: "k2-boost2",
    label: "K 2배 + 배수 2.0",
    rules: { ...SEASON_2_BASE, riseBoost: { start: 2, matches: 10 } },
  },
  {
    id: "k2-boost3",
    label: "K 2배 + 배수 3.0",
    rules: { ...SEASON_2_BASE, riseBoost: { start: 3, matches: 10 } },
  },
  {
    id: "cap-off",
    label: "현재 + 상한 없음",
    rules: { ...CURRENT_RULES, maxChange: null },
  },
  {
    id: "k2-only",
    label: "현재 + K 2배",
    rules: { ...CURRENT_RULES, kFactors: DOUBLED_K_FACTORS },
  },
];

export const DEFAULT_VARIANT_IDS = ["current", "k2", "k2-boost2", "k2-boost3"];
