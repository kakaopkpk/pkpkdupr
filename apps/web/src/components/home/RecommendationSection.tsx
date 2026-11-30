import React from "react";
import {
  MATCHMAKING_DEFAULT_COURTS,
  MATCHMAKING_PLAYERS_PER_COURT,
} from "@pkpkdupr/shared/matchmaking";
import { buttonPressClassName } from "@/components/ui/Button";
import { Section } from "@/components/ui/Section";
import { cx } from "@/components/ui/cx";
import type { RecommendationAvailability } from "./recommendedMatch.utils";

const ShuffleIcon: React.FC = () => (
  <svg
    aria-hidden="true"
    width="18"
    height="18"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2.4"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="M3 7h3.5c2 0 3.2 1 4.3 2.8l2.4 4.4C14.3 16 15.5 17 17.5 17H21" />
    <path d="M18 14l3 3-3 3" />
    <path d="M3 17h3.5c1.3 0 2.3-.5 3.1-1.3" />
    <path d="M14 8.3C14.9 7.4 16 7 17.5 7H21" />
    <path d="M18 4l3 3-3 3" />
  </svg>
);

/**
 * 홈 추천 매칭 자리. 추천할 수 있으면 흰 카드 안 버튼 하나("추천 매칭 · 대기 N명")이고 누르면 추천 매칭 시트를 연다.
 * 추천할 수 없으면 꺼진 버튼 대신 이유 한 줄만 보인다(docs/design.md "홈")
 */
const RecommendationSection: React.FC<{
  availability: RecommendationAvailability;
  waitingCount: number;
  onOpen: () => void;
}> = ({ availability, waitingCount, onOpen }) => (
  <Section>
    {availability === "available" ? (
      <article className="rounded-pk-lg bg-white p-3">
        <button
          type="button"
          onClick={onOpen}
          className={cx(
            "flex h-12 w-full items-center justify-center gap-1.5 rounded-pk-sm bg-pk-primary-soft text-pk-15 font-extrabold text-pk-primary touch-manipulation",
            buttonPressClassName,
          )}
        >
          <ShuffleIcon />
          {`추천 매칭 · 대기 ${waitingCount}명`}
        </button>
      </article>
    ) : (
      <p className="px-1 text-pk-13 text-pk-sub">
        {availability === "courts_full"
          ? `코트 ${MATCHMAKING_DEFAULT_COURTS}개가 모두 경기 중이에요`
          : `대기 ${waitingCount}명 · ${MATCHMAKING_PLAYERS_PER_COURT}명이 모이면 추천할 수 있어요`}
      </p>
    )}
  </Section>
);

export default RecommendationSection;
