import React, { useCallback, useEffect, useRef } from "react";
import PushScreen from "@/components/PushScreen";
import { useInvalidateData } from "@/context/DataSyncContext";
import { type TabKey, useTabNavigation } from "@/context/TabNavigationContext";
import { useLayerDepth } from "@/hooks/useLayerDepth";
import { markRulesGuideCardSeen } from "@/lib/rulesGuide";
import { submitRulesGuideCompletion } from "@/lib/rulesGuideCompletion";
import {
  RulesGuideActions,
  RulesGuideCarousel,
  RulesGuideCounter,
} from "./RulesGuideCarousel";
import RulesGuideShareButton from "./RulesGuideShareButton";
import {
  RULES_GUIDE_TITLE,
  useRulesGuideCarousel,
} from "./useRulesGuideCarousel";

export interface RulesGuideScreenProps {
  /** 열어 달라는 요청. false가 되면 닫히는 움직임 뒤 onExited를 부른다 */
  isOpen: boolean;
  tabKey: TabKey;
  /** 화면 스택에서 이 화면을 구분하는 깊이 id */
  depthId: string;
  onClose: () => void;
  onExited: () => void;
}

/**
 * 신입 회원용 피클볼 기본 규칙 안내(앱 안 화면). 카드 넘기기는 RulesGuideCarousel이 맡는다.
 * 로그인 없이 링크(/rules)로 보는 화면은 pages/PublicRulesGuide이고, 아래 기록은 이 화면만 남긴다.
 * 지금 카드가 된 장을 그 기기의 본 장으로 남긴다(홈 규칙 안내 카드의 진행률).
 * 모든 장을 본 채로 닫으면 서버에 완독(업적 모범생)을 남긴다
 */
export default function RulesGuideScreen({
  isOpen,
  tabKey,
  depthId,
  onClose,
  onExited,
}: RulesGuideScreenProps): React.ReactElement {
  const { closeDepth, restoreScrollTop, selectedTab } = useTabNavigation();
  const carousel = useRulesGuideCarousel();
  const { activeIndex } = carousel;

  const isLayerOpen = useLayerDepth({
    isOpen,
    tabKey,
    depthId,
    kind: "push-screen",
    onClose,
    saveScroll: true,
  });

  useEffect(() => {
    if (isOpen) markRulesGuideCardSeen(activeIndex);
  }, [activeIndex, isOpen]);

  // 모든 장을 본 채로 닫으면(다 읽었어요·뒤로 모두) 완독을 남긴다. 업적 축하는 화면이 모두 닫힌 뒤 셸이 띄운다
  const invalidateData = useInvalidateData();
  const wasOpenRef = useRef(false);
  useEffect(() => {
    if (isOpen) {
      wasOpenRef.current = true;
      return;
    }
    if (!wasOpenRef.current) return;
    wasOpenRef.current = false;
    void submitRulesGuideCompletion().then((isSent) => {
      if (isSent) invalidateData(["achievements"]);
    });
  }, [invalidateData, isOpen]);

  const close = useCallback(() => {
    if (!closeDepth(tabKey, depthId)) onClose();
  }, [closeDepth, depthId, onClose, tabKey]);

  const handleExited = useCallback(() => {
    restoreScrollTop(tabKey);
    onExited();
  }, [onExited, restoreScrollTop, tabKey]);

  return (
    <PushScreen
      isOpen={isLayerOpen}
      isActive={tabKey === selectedTab}
      ariaLabel={RULES_GUIDE_TITLE}
      title={RULES_GUIDE_TITLE}
      onBack={close}
      onExited={handleExited}
      headerRight={
        <>
          <RulesGuideShareButton />
          <RulesGuideCounter activeIndex={activeIndex} />
        </>
      }
      actions={
        <RulesGuideActions
          carousel={carousel}
          lastLabel="다 읽었어요"
          onLast={close}
        />
      }
    >
      <RulesGuideCarousel carousel={carousel} />
    </PushScreen>
  );
}
