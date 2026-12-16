import React from "react";
import { buttonPressClassName } from "@/components/ui/Button";
import { ShareIcon } from "@/components/ui/Icons";
import { cx } from "@/components/ui/cx";
import { useSystemNotice } from "@/context/SystemNoticeContext";
import { shareRulesGuideLink } from "@/lib/rulesGuideLink";
import { RULES_GUIDE_TITLE } from "./useRulesGuideCarousel";

/** 규칙 안내 머리 오른쪽 공유 아이콘. 로그인 없이 보는 링크(/rules)를 공유하거나 복사한다 */
const RulesGuideShareButton: React.FC = () => {
  const { showToast } = useSystemNotice();

  const handleShare = async () => {
    const result = await shareRulesGuideLink(RULES_GUIDE_TITLE);
    if (result === "copied") showToast({ message: "링크를 복사했어요" });
    if (result === "failed") showToast({ message: "링크를 복사하지 못했어요" });
  };

  return (
    <button
      type="button"
      aria-label="규칙 안내 링크 공유"
      onClick={() => void handleShare()}
      className={cx(
        "flex size-11 shrink-0 items-center justify-center rounded-full text-pk-ink",
        buttonPressClassName,
      )}
    >
      <ShareIcon size={20} />
    </button>
  );
};

export default RulesGuideShareButton;
