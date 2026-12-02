import React from "react";
import { buttonPressClassName } from "./Button";
import { cx } from "./cx";

/**
 * 켜기·끄기 스위치. 켜면 블루, 끄면 회색 바탕이고, 끌 수 없을 때(disabled)는 흐린 회색이다.
 * 이름은 `aria-label` 또는 바깥 `<label>`로 붙인다.
 */
export const Switch: React.FC<{
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  ariaLabel?: string;
  className?: string;
}> = ({ checked, onChange, disabled = false, ariaLabel, className }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={ariaLabel}
    disabled={disabled}
    onClick={() => onChange(!checked)}
    className={cx(
      "relative inline-flex h-[30px] w-[50px] shrink-0 items-center rounded-full p-[3px] transition-colors duration-200 ease-pk-move motion-reduce:transition-none",
      checked && !disabled ? "bg-pk-primary" : "bg-pk-neutral",
      disabled && "opacity-60",
      buttonPressClassName,
      className,
    )}
  >
    <span
      aria-hidden
      className={cx(
        "h-6 w-6 rounded-full bg-white shadow-[0_1px_2px] shadow-pk-ink/12 transition-transform duration-200 ease-pk-move motion-reduce:transition-none",
        checked ? "translate-x-5" : "translate-x-0",
      )}
    />
  </button>
);
