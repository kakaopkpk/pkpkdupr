import React from "react";
import { RULES_GUIDE_CARD_COUNT as CARD_COUNT } from "@pkpkdupr/shared/rulesGuide";
import { PkButton } from "@/components/ui/Button";
import { LinkCopyHeaderButton } from "@/components/ui/LinkCopyHeaderButton";
import { cx } from "@/components/ui/cx";
import { getRulesGuideUrl } from "@/lib/rulesGuideLink";
import { RULES_GUIDE_CARDS, RULES_GUIDE_RULE_COUNT } from "./RulesGuideCards";
import { RuleHeading } from "./RulesGuideParts";
import {
  RULES_GUIDE_TITLE,
  type RulesGuideCarouselState,
} from "./useRulesGuideCarousel";
import "./rulesGuide.css";

/** 머리 오른쪽 링크 아이콘(로그인 없이 보는 /rules 링크 복사)과 "지금 장 / 전체 장" */
export const RulesGuideHeaderRight: React.FC<{ activeIndex: number }> = ({
  activeIndex,
}) => (
  <>
    <LinkCopyHeaderButton
      label="규칙 안내 링크 복사"
      url={getRulesGuideUrl()}
      copiedMessage="링크를 복사했어요"
    />
    <span className="pr-2 text-pk-13 font-bold tabular-nums text-pk-sub">
      {activeIndex + 1} / {CARD_COUNT}
    </span>
  </>
);

/** 하단 이전·다음 버튼. 마지막 카드의 주 버튼은 lastLabel을 보이고 onLast를 부른다 */
export const RulesGuideActions: React.FC<{
  carousel: RulesGuideCarouselState;
  lastLabel: string;
  onLast: () => void;
}> = ({ carousel, lastLabel, onLast }) => (
  <div className="flex gap-2">
    {carousel.activeIndex > 0 ? (
      <PkButton
        variant="soft"
        size="lg"
        onClick={() => carousel.moveByButton(-1)}
      >
        이전
      </PkButton>
    ) : null}
    <PkButton
      size="lg"
      className="flex-1"
      onClick={() => (carousel.isLastCard ? onLast() : carousel.moveByButton(1))}
    >
      {carousel.isLastCard ? lastLabel : "다음"}
    </PkButton>
  </div>
);

/** 카드 아래 위치 점. 지금 카드는 블루로 길게, 나머지는 회색 작은 원이고, 규칙과 부록 사이를 띄운다 */
const PositionDots: React.FC<{ activeIndex: number }> = ({ activeIndex }) => (
  <div aria-hidden="true" className="flex shrink-0 justify-center gap-1.5 pt-4">
    {RULES_GUIDE_CARDS.map((card, index) => (
      <span
        key={card.title}
        className={cx(
          "h-1.5 rounded-full transition-colors duration-200 motion-reduce:transition-none",
          index === activeIndex ? "w-[18px] bg-pk-primary" : "w-1.5 bg-pk-quiet",
          index === RULES_GUIDE_RULE_COUNT && "ml-2",
        )}
      />
    ))}
  </div>
);

/**
 * 카드 15장(규칙 12장 + 부록 3장)을 한 장씩 좌우로 넘기며(다음 카드가 오른쪽에 살짝 보임),
 * 지금 카드의 그림만 움직이고 카드로 넘어올 때마다 처음부터 재생한다
 */
export const RulesGuideCarousel: React.FC<{
  carousel: RulesGuideCarouselState;
}> = ({ carousel: { activeIndex, setArea, setTrack } }) => (
  <div className="flex h-full flex-col">
    {/* 바깥이 터치를 받고 카드 밖을 자른다. 트랙은 한 장 거리(카드 폭 + 간격)씩 translate로 지금 카드를 보이고, 끄는 거리는 훅이 transform으로 더한다.
        카드 폭·간격·한 장 거리는 트랙의 --rules-peek(다음 카드가 보이는 몫 + 간격)·--rules-gap 하나로 정한다 */}
    <div
      ref={setArea}
      role="region"
      aria-roledescription="carousel"
      aria-label={RULES_GUIDE_TITLE}
      className="flex min-h-0 flex-1 touch-pan-y overflow-hidden px-4 pt-2"
    >
      <div
        ref={setTrack}
        className="flex w-full min-w-0 shrink-0 gap-(--rules-gap)"
        style={
          {
            "--rules-peek": "28px",
            "--rules-gap": "10px",
            translate: `calc(${activeIndex} * (var(--rules-peek) - var(--rules-gap) - 100%))`,
          } as React.CSSProperties
        }
      >
        {RULES_GUIDE_CARDS.map((card, index) => {
          const isActive = index === activeIndex;
          const { Figure } = card;
          return (
            <article
              key={card.title}
              role="group"
              aria-roledescription="slide"
              aria-label={`${CARD_COUNT}장 중 ${index + 1}번째: ${card.title}`}
              inert={!isActive}
              style={
                {
                  "--pk-rules-still": `-${card.stillSeconds}s`,
                } as React.CSSProperties
              }
              className={cx(
                "pk-rules-card flex shrink-0 flex-col overflow-y-auto rounded-pk-lg bg-white break-keep",
                card.scope,
                !isActive && "pk-rules-paused",
                // 마지막 카드는 다음 카드가 없어 폭 가득이다
                index === CARD_COUNT - 1 ? "w-full" : "w-[calc(100%-var(--rules-peek))]",
                Figure ? "gap-4 p-4" : "gap-3 px-4 pt-5 pb-2",
              )}
            >
              {/* 지금 카드가 될 때마다 새로 그려 움직임을 처음부터 재생한다 */}
              <React.Fragment key={isActive ? "active" : "idle"}>
                {Figure ? <Figure /> : null}
                <RuleHeading eyebrow={card.eyebrow} title={card.title} />
                {card.body}
              </React.Fragment>
            </article>
          );
        })}
      </div>
    </div>
    <PositionDots activeIndex={activeIndex} />
  </div>
);
