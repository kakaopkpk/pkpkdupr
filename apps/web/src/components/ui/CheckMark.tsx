import React from "react";
import { CheckIcon } from "./Icons";
import { cx } from "./cx";

/** 22px 원형 체크. 고르면 블루(잠긴 것은 회색), 아니면 빈 원 */
export const CheckMark: React.FC<{ isChecked: boolean; isLocked?: boolean }> = ({
  isChecked,
  isLocked = false,
}) =>
  isChecked ? (
    <span
      aria-hidden="true"
      className={cx(
        "inline-flex size-[22px] shrink-0 items-center justify-center rounded-full text-white",
        isLocked ? "bg-pk-quiet" : "bg-pk-primary",
      )}
    >
      <CheckIcon size={12} />
    </span>
  ) : (
    <span
      aria-hidden="true"
      className="size-[22px] shrink-0 rounded-full shadow-[inset_0_0_0_2px_var(--color-pk-quiet)]"
    />
  );
