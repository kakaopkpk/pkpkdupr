import React from "react";
import { AppLogoMark } from "./AppLogoMark";
import { buttonPressClassName } from "./Button";
import { cx } from "./cx";

/** 잠긴 스위치 손잡이 안 12px 자물쇠 */
const SwitchLockIcon: React.FC = () => (
  <svg
    width="12"
    height="12"
    viewBox="0 0 24 24"
    aria-hidden="true"
    fill="none"
    stroke="currentColor"
    strokeWidth="2.6"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <rect x="5" y="11" width="14" height="9" rx="2" />
    <path d="M8 11V8a4 4 0 0 1 8 0v3" />
  </svg>
);

/**
 * 46×28 켬/꺼짐 스위치. 켬은 pk-primary, 꺼짐은 pk-neutral 트랙이다.
 * 잠기면 비활성이라 눌러도 바뀌지 않고, 트랙 전체를 흐리게 하고 손잡이 안에 자물쇠를 둔다
 */
export const Switch: React.FC<{
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  isLocked?: boolean;
  ariaLabel: string;
  className?: string;
}> = ({ checked, onCheckedChange, isLocked = false, ariaLabel, className }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={ariaLabel}
    disabled={isLocked}
    onClick={() => onCheckedChange(!checked)}
    className={cx("flex shrink-0", buttonPressClassName, className)}
  >
    <span
      aria-hidden="true"
      className={cx(
        "relative block h-7 w-[46px] rounded-full transition-colors duration-180 ease-pk-move motion-reduce:transition-none",
        checked ? "bg-pk-primary" : "bg-pk-neutral",
        isLocked && "opacity-45",
      )}
    >
      {/* 손잡이는 left 대신 transform으로 2px ↔ 20px 옮긴다 */}
      <span
        className={cx(
          "absolute top-0.5 left-0.5 flex size-6 items-center justify-center rounded-full bg-white shadow-[0_1px_3px_rgb(15_23_38/0.25)] transition-transform duration-180 ease-pk-move motion-reduce:transition-none",
          checked
            ? "translate-x-[18px] text-pk-primary"
            : "translate-x-0 text-pk-muted",
        )}
      >
        {isLocked ? <SwitchLockIcon /> : null}
      </span>
    </span>
  </button>
);

export interface RatedMatchRowProps {
  rated: boolean;
  onRatedChange: (rated: boolean) => void;
  isLocked: boolean;
  /** 스위치 왼쪽 이유 글자(고정 이유·게스트 코트 안내). 흐리지 않는다 */
  note?: string | null;
  className?: string;
}

/**
 * 시트 하단 버튼 위 "경기" 평점 반영 줄(앱 로고 + "경기" + 이유 글자 + 스위치).
 * 경기 기록 시트(플레이어 선택·점수 단계)와 추천 매칭 참여자 확인 시트가 같이 쓴다
 */
export const RatedMatchRow: React.FC<RatedMatchRowProps> = ({
  rated,
  onRatedChange,
  isLocked,
  note,
  className,
}) => (
  <div className={cx("flex items-center gap-2 px-1 pb-3", className)}>
    <AppLogoMark size={28} />
    <span className="text-pk-15 font-bold text-pk-ink">경기</span>
    {note ? (
      <span className="mr-2.5 ml-auto min-w-0 truncate text-pk-13 text-pk-muted">
        {note}
      </span>
    ) : null}
    <Switch
      checked={rated}
      onCheckedChange={onRatedChange}
      isLocked={isLocked}
      ariaLabel="평점 반영"
      className={note ? undefined : "ml-auto"}
    />
  </div>
);
