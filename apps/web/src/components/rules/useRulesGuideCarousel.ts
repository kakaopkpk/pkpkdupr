import { useState } from "react";
import { type PanelSwipeStep, usePanelSwipe } from "@/hooks/usePanelSwipe";
import { RULES_GUIDE_CARD_COUNT } from "@pkpkdupr/shared/rulesGuide";

export const RULES_GUIDE_TITLE = "피클볼 기본 규칙";
const CARD_COUNT = RULES_GUIDE_CARD_COUNT;

const canMoveFrom = (index: number) => (step: PanelSwipeStep) => {
  const next = index + step;
  return next >= 0 && next < CARD_COUNT;
};

export interface RulesGuideCarouselState {
  activeIndex: number;
  isLastCard: boolean;
  /** 이전·다음 버튼으로 한 장 옮긴다. 넘어갈 수 없는 쪽이면 아무것도 하지 않는다 */
  moveByButton: (step: PanelSwipeStep) => void;
  setArea: (element: HTMLDivElement | null) => void;
  setTrack: (element: HTMLDivElement | null) => void;
}

/** 규칙 안내 카드 넘김 상태. 앱 안 화면(RulesGuideScreen)과 로그인 없이 보는 화면(PublicRulesGuide)이 같이 쓴다 */
export const useRulesGuideCarousel = (): RulesGuideCarouselState => {
  // 트랙은 화면이 열린 뒤에 그려지므로 콜백 ref로 받는다
  const [area, setArea] = useState<HTMLDivElement | null>(null);
  const [track, setTrack] = useState<HTMLDivElement | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const move = (step: PanelSwipeStep) => setActiveIndex((index) => index + step);
  // 지금 카드는 손가락을 뗄 때만 바뀐다(끄는 도중 카드 내용이 다시 그려지면 손가락 아래 요소가 떨어져 터치를 놓친다)
  const { slideIn } = usePanelSwipe(area, track, move, canMoveFrom(activeIndex));

  const moveByButton = (step: PanelSwipeStep) => {
    if (!canMoveFrom(activeIndex)(step)) return;
    slideIn(step);
    move(step);
  };

  return {
    activeIndex,
    isLastCard: activeIndex === CARD_COUNT - 1,
    moveByButton,
    setArea,
    setTrack,
  };
};

