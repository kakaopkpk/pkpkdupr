import React from "react";
import { useNavigate } from "react-router-dom";
import {
  RulesGuideActions,
  RulesGuideCarousel,
  RulesGuideCounter,
} from "@/components/rules/RulesGuideCarousel";
import RulesGuideShareButton from "@/components/rules/RulesGuideShareButton";
import {
  RULES_GUIDE_TITLE,
  useRulesGuideCarousel,
} from "@/components/rules/useRulesGuideCarousel";
import { DetailHeader } from "@/components/ui/Headers";
import { useAuth } from "@/context/AuthContext";

/**
 * 로그인 없이 링크(/rules)로 보는 피클볼 기본 규칙 안내. 카드는 앱 안 화면(RulesGuideScreen)과 같다.
 * 돌아갈 곳이 없어 뒤로 버튼이 없고, 본 장·완독(업적 모범생)을 남기지 않으며 API를 부르지 않는다.
 * 마지막 카드의 주 버튼은 로그인(비밀번호 변경 강제 상태면 비밀번호 변경)으로 간다
 */
const PublicRulesGuide: React.FC = () => {
  const navigate = useNavigate();
  const { status } = useAuth();
  const carousel = useRulesGuideCarousel();
  const mustChangePassword = status === "mustChangePassword";

  return (
    <div className="flex h-full w-full flex-col bg-pk-bg">
      <DetailHeader
        title={RULES_GUIDE_TITLE}
        right={
          <>
            <RulesGuideShareButton />
            <RulesGuideCounter activeIndex={carousel.activeIndex} />
          </>
        }
      />
      <div className="relative min-h-0 flex-1 pb-4">
        <RulesGuideCarousel carousel={carousel} />
      </div>
      <div className="shrink-0 border-t border-pk-divider bg-pk-bg px-4 pt-3 pb-[var(--safe-bottom)]">
        <RulesGuideActions
          carousel={carousel}
          lastLabel={mustChangePassword ? "비밀번호 변경하기" : "로그인하기"}
          onLast={() =>
            navigate(mustChangePassword ? "/force-change-password" : "/login")
          }
        />
      </div>
    </div>
  );
};

export default PublicRulesGuide;
