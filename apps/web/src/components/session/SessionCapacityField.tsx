import React, { useId } from "react";
import { MATCH_SESSION_CAPACITY_MAX } from "@pkpkdupr/shared/session";
import { buttonPressClassName } from "@/components/ui/Button";
import { MinusIcon, PlusIcon } from "@/components/ui/Icons";
import { cx } from "@/components/ui/cx";
import { FieldLabel } from "./SessionSchedulePicker";
import {
  decreaseSessionCapacity,
  increaseSessionCapacity,
} from "./sessionCapacity";

const StepButton: React.FC<{
  label: string;
  disabled: boolean;
  onPress: () => void;
  children: React.ReactNode;
}> = ({ label, disabled, onPress, children }) => (
  <button
    type="button"
    aria-label={label}
    disabled={disabled}
    onClick={onPress}
    className={cx(
      "flex size-10 shrink-0 items-center justify-center rounded-full",
      disabled
        ? "text-pk-quiet"
        : cx("bg-white text-pk-primary", buttonPressClassName),
    )}
  >
    {children}
  </button>
);

/**
 * 세션 만들기·수정 시트의 "정원" 줄. 이름·장소 칸과 같은 라벨 아래 52px 칸에 왼쪽 값, 오른쪽 −·+ 원 버튼이다.
 * 값이 없으면 "제한 없음"이고 −는 꺼진다. +는 하한(4명)부터, 하한에서 −는 다시 제한 없음, 상한(20명)이면 +가 꺼진다
 */
export const SessionCapacityField: React.FC<{
  value: number | null;
  onChange: (value: number | null) => void;
}> = ({ value, onChange }) => {
  const labelId = useId();
  return (
    <div role="group" aria-labelledby={labelId} className="flex flex-col gap-1.5">
      <FieldLabel id={labelId} label="정원" />
      <div className="flex h-[52px] items-center gap-2 rounded-pk-sm bg-pk-bg pr-1.5 pl-4">
        <span
          aria-live="polite"
          className={cx(
            "min-w-0 flex-1 truncate text-pk-15 tabular-nums",
            value == null ? "text-pk-muted" : "font-bold text-pk-ink",
          )}
        >
          {value == null ? "제한 없음" : `${value}명`}
        </span>
        <StepButton
          label="정원 줄이기"
          disabled={value == null}
          onPress={() => onChange(decreaseSessionCapacity(value))}
        >
          <MinusIcon />
        </StepButton>
        <StepButton
          label="정원 늘리기"
          disabled={value != null && value >= MATCH_SESSION_CAPACITY_MAX}
          onPress={() => onChange(increaseSessionCapacity(value))}
        >
          <PlusIcon />
        </StepButton>
      </div>
    </div>
  );
};
