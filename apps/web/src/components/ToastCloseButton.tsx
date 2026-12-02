import React from "react";
import { IoClose } from "react-icons/io5";
import { buttonPressClassName } from "@/components/ui/Button";
import { cx } from "@/components/ui/cx";

/** 카드 토스트 오른쪽 닫기 버튼. 44px 터치 영역 가운데에 아이콘을 둔다 */
const ToastCloseButton: React.FC<{ onClick: () => void }> = ({ onClick }) => (
  <button
    type="button"
    aria-label="닫기"
    className={cx(
      "flex size-11 shrink-0 items-center justify-center text-pk-muted touch-manipulation",
      buttonPressClassName,
    )}
    onClick={onClick}
  >
    <IoClose className="size-6" aria-hidden />
  </button>
);

export default ToastCloseButton;
