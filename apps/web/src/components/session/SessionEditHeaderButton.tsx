import React from "react";
import { buttonPressClassName } from "@/components/ui/Button";
import { EditIcon } from "@/components/ui/Icons";
import { cx } from "@/components/ui/cx";

/** 세션 상세 머리 오른쪽 위 편집 아이콘 버튼. 공유 버튼(SessionShareHeaderButton)과 같은 44 원·22 아이콘이다 */
export const SessionEditHeaderButton: React.FC<{ onPress: () => void }> = ({
  onPress,
}) => (
  <button
    type="button"
    aria-label="세션 수정"
    onClick={onPress}
    className={cx(
      "flex size-11 shrink-0 items-center justify-center rounded-full text-pk-ink",
      buttonPressClassName,
    )}
  >
    <EditIcon size={22} />
  </button>
);
