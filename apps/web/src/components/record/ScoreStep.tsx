import React, { useLayoutEffect, useRef, useState } from "react";
import type { SpecialMatchKind } from "@pkpkdupr/shared/specialMatch";
import BottomSheet from "@/components/BottomSheet";
import HoldToConfirmButton, {
  HOLD_TO_CONFIRM_DURATION_MS,
} from "@/components/HoldToConfirmButton";
import { PkButton, buttonPressClassName } from "@/components/ui/Button";
import { TextField } from "@/components/ui/Form";
import {
  TeamAvatars,
  type AvatarPlayer,
} from "@/components/ui/PlayerAvatar";
import { ChevronRightIcon } from "@/components/ui/Icons";
import {
  RatedMatchRow,
  type RatedMatchRowProps,
} from "@/components/ui/RatedMatchRow";
import { SheetTitle } from "@/components/ui/SheetTitle";
import { SpecialMatchLabel } from "@/components/ui/SpecialMatchLabel";
import { cx } from "@/components/ui/cx";
import { isScoreTie, type ScoreDraft } from "./recordMatch.utils";
import { FooterError } from "./RecordMatchParts";

// 듀스 연장·대회 룰로 11점을 넘을 수 있어 0~30을 고른다
const SCORE_OPTIONS = Array.from({ length: 31 }, (_, n) => n);
const CHIP_SIZE = 44;
const CHIP_GAP = 6;
/** 선택 칩 왼쪽으로 몇 칸을 더 보여 줄지 */
const CHIP_LEAD = 4;
/** 점수가 비었을 때 처음 보이는 위치의 기준 점수 */
const INITIAL_SCROLL_SCORE = 9;

export interface ScoreStepProps {
  teams: [AvatarPlayer[], AvatarPlayer[]];
  score: ScoreDraft;
  onScoreChange: (score: ScoreDraft) => void;
  location: string;
  onLocationChange: (location: string) => void;
  /** 저장할 수 없는 점수 안내, "고칠 수 없는 경기예요", 서버 오류 */
  error: string | null;
  canSave: boolean;
  isSaving: boolean;
  /** 11점제 밖 점수라 저장 전에 한 번 묻는 중. 한 번 더 길게 누르면 저장한다 */
  isConfirmingScore: boolean;
  /** 플레이어 선택으로 돌아간다. 고른 점수·장소는 그대로 남는다 */
  onBack: () => void;
  onSave: () => void;
  /** 저장 전 미리 판정한 특수 매치 유형(useSpecialMatchPreview). 없으면 제목 줄에 아무것도 없다 */
  specialMatchKind?: SpecialMatchKind | null;
  /** 새 경기의 평점 반영 줄(플레이어 선택 단계와 같은 값). 고치는 경기면 null이라 줄이 없다 */
  ratedRow?: RatedMatchRowProps | null;
}

export default function ScoreStep({
  teams,
  score,
  onScoreChange,
  location,
  onLocationChange,
  error,
  canSave,
  isSaving,
  isConfirmingScore,
  onBack,
  onSave,
  specialMatchKind = null,
  ratedRow = null,
}: ScoreStepProps): React.ReactElement {
  const [isEditingLocation, setIsEditingLocation] = useState(false);
  const isTie = isScoreTie(score);
  const values = [score.scoreA, score.scoreB] as const;
  const winnerIndex =
    score.scoreA === null || score.scoreB === null || isTie
      ? null
      : score.scoreA > score.scoreB
        ? 0
        : 1;
  const trimmedLocation = location.trim();
  const isSaveEnabled = canSave && !isSaving;
  // 오류를 보이는 동안에는 묻지 않는다. 버튼 문구도 묻는 중일 때만 바뀐다
  const isAskingScore = isConfirmingScore && !error;
  const saveLabel = isAskingScore ? "한 번 더 길게 눌러 저장" : "길게 눌러 저장";

  const setTeamScore = (teamIndex: 0 | 1, value: number) => {
    onScoreChange(
      teamIndex === 0
        ? { ...score, scoreA: value }
        : { ...score, scoreB: value },
    );
  };

  return (
    <>
      <BottomSheet.Header>
        <SheetTitle
          title="경기 기록"
          right={
            specialMatchKind ? (
              <SpecialMatchLabel kind={specialMatchKind} />
            ) : undefined
          }
          sub={
            <button
              type="button"
              onClick={() => setIsEditingLocation((open) => !open)}
              className={cx("inline-flex items-center gap-0.5 text-pk-13 text-pk-sub", buttonPressClassName)}
            >
              {trimmedLocation || "장소 없음"}
              <ChevronRightIcon className="size-3.5 shrink-0" />
            </button>
          }
        />
      </BottomSheet.Header>
      <BottomSheet.Body className="pb-2">
        {isEditingLocation ? (
          <form
            className="shrink-0"
            onSubmit={(event) => {
              event.preventDefault();
              if (trimmedLocation) setIsEditingLocation(false);
            }}
          >
            <TextField
              label="장소"
              value={location}
              autoFocus
              enterKeyHint="done"
              placeholder="장소 입력"
              error={!trimmedLocation}
              onChange={(event) => onLocationChange(event.target.value)}
              onBlur={() => {
                if (trimmedLocation) setIsEditingLocation(false);
              }}
            />
          </form>
        ) : null}
        {([0, 1] as const).map((teamIndex) => (
          <TeamScore
            key={teamIndex}
            players={teams[teamIndex]}
            value={values[teamIndex]}
            isWinner={winnerIndex === teamIndex}
            isLast={teamIndex === 1}
            onChange={(value) => setTeamScore(teamIndex, value)}
          />
        ))}
      </BottomSheet.Body>
      <BottomSheet.Footer>
        {ratedRow ? <RatedMatchRow {...ratedRow} /> : null}
        <FooterError
          message={
            isAskingScore ? "11점제 점수가 아니에요. 이 점수가 맞나요?" : error
          }
          tone={isAskingScore ? "notice" : "error"}
        />
        <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-2">
          <PkButton
            variant="soft"
            size="lg"
            disabled={isSaving}
            onClick={onBack}
          >
            이전
          </PkButton>
          <HoldToConfirmButton
            ariaLabel={saveLabel}
            holdDurationMs={HOLD_TO_CONFIRM_DURATION_MS}
            isDisabled={!isSaveEnabled}
            onComplete={onSave}
          >
            {saveLabel}
          </HoldToConfirmButton>
        </div>
      </BottomSheet.Footer>
    </>
  );
}

interface TeamScoreProps {
  players: AvatarPlayer[];
  value: number | null;
  isWinner: boolean;
  isLast: boolean;
  onChange: (value: number) => void;
}

/** 팀 이름·큰 점수와 0~30 가로 점수 칩. 마운트할 때만 선택값 근처로 스크롤한다 */
const TeamScore: React.FC<TeamScoreProps> = ({
  players,
  value,
  isWinner,
  isLast,
  onChange,
}) => {
  const scrollRef = useRef<HTMLDivElement>(null);
  const initialValueRef = useRef(value);
  // 사용자가 칩으로 점수를 바꾼 횟수. 0이면 마운트 때 있던 점수라 pop하지 않는다
  const [pickCount, setPickCount] = useState(0);
  const names = players.map((player) => player.username).join(" · ");

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const anchor = initialValueRef.current ?? INITIAL_SCROLL_SCORE;
    el.scrollLeft = Math.max(0, anchor - CHIP_LEAD) * (CHIP_SIZE + CHIP_GAP);
  }, []);

  return (
    <div
      className={cx(
        "flex shrink-0 flex-col gap-3 pt-1 pb-4",
        !isLast && "border-b border-pk-divider",
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <TeamAvatars players={players} size={28} />
          <span className="truncate text-pk-15 font-bold">{names}</span>
        </div>
        <span
          className={cx(
            "font-num text-[52px] leading-[0.9] font-bold tabular-nums transition-colors duration-180 ease-pk-move motion-reduce:transition-none",
            value === null
              ? "text-pk-quiet"
              : isWinner
                ? "text-pk-primary"
                : "text-pk-ink",
          )}
        >
          {/* 고를 때마다 key로 다시 마운트해 pop을 재생한다. 색 전환은 바깥 span이 맡는다 */}
          <span
            key={pickCount}
            className={cx(
              "inline-block",
              pickCount > 0 && "animate-pk-pop motion-reduce:animate-none",
            )}
          >
            {value ?? "–"}
          </span>
        </span>
      </div>
      <div
        ref={scrollRef}
        role="radiogroup"
        aria-label={`${names} 점수`}
        className="flex gap-1.5 overflow-x-auto [mask-image:linear-gradient(to_right,#000_calc(100%-40px),transparent_100%)] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {SCORE_OPTIONS.map((n) => {
          const isSelected = value === n;
          return (
            <button
              key={n}
              type="button"
              role="radio"
              aria-checked={isSelected}
              aria-label={`${n}점`}
              onClick={() => {
                if (n === value) return;
                setPickCount((count) => count + 1);
                onChange(n);
              }}
              style={{ width: CHIP_SIZE, height: CHIP_SIZE }}
              className={cx(
                "shrink-0 rounded-pk-sm text-pk-17 tabular-nums",
                isSelected
                  ? "bg-pk-primary font-extrabold text-white"
                  : "bg-pk-bg font-bold text-pk-sub",
                isSelected &&
                  pickCount > 0 &&
                  "animate-pk-pop motion-reduce:animate-none",
              )}
            >
              {n}
            </button>
          );
        })}
      </div>
    </div>
  );
};
