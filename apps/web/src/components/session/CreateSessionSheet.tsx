import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  addKstDays,
  DEFAULT_MATCH_LOCATION,
  formatSessionEndTime,
  formatSessionTimeRange,
  isPastSessionStart,
  kstDateKeyToDate,
  MATCH_SESSION_LOCATION_MAX_LENGTH,
  MATCH_SESSION_NAME_MAX_LENGTH,
  minutesToSessionTime,
  sessionTimeToMinutes,
  toKstDateKey,
} from "@pkpkdupr/shared/session";
import BottomSheet from "@/components/BottomSheet";
import { PkButton } from "@/components/ui/Button";
import { TextField } from "@/components/ui/Form";
import { SheetTitle } from "@/components/ui/SheetTitle";
import { GLOBAL_LAYER } from "@/context/AppNavigationContext";
import { useAuth } from "@/context/AuthContext";
import { useSystemNotice } from "@/context/SystemNoticeContext";
import {
  type TabKey,
  useTabNavigation,
} from "@/context/TabNavigationContext";
import { useLayerDepth } from "@/hooks/useLayerDepth";
import { formatKstShortDate } from "@/lib/format";
import {
  createMatchSession,
  updateMatchSession,
  type MatchSessionDetailInfo,
} from "@/lib/matchSessions";
import { isNetworkError } from "@/lib/errors";
import { getErrorMessage } from "./saveError";
import { SessionCapacityField } from "./SessionCapacityField";
import {
  AnimatedHeight,
  formatDurationHours,
  isSessionDateSelectable,
  SessionCalendar,
  SessionDurationPicker,
  SessionStartTimePicker,
  StepSummaryRow,
} from "./SessionSchedulePicker";

export interface CreateSessionSheetProps {
  isOpen: boolean;
  tabKey: TabKey;
  /** 처음 골라 둘 날짜. 고를 수 없는 날짜(오늘 전)면 무시한다 */
  initialDateKey?: string | null;
  /** 주면 이 회원 세션을 고치는 수정 모드다(제목 "세션 수정", 기존 값으로 채움, 하단 [취소 | 저장]) */
  editSession?: MatchSessionDetailInfo | null;
  onClose: () => void;
  onCreated: (session: MatchSessionDetailInfo) => void;
}

const DEPTH_ID = "global-create-session-sheet";

/** 날짜 → 시작 → 길이 순서로 하나씩 열고, 셋 다 고르면 이름·장소 칸이 나타난다 */
const PICKER_STEPS = ["date", "start", "duration"] as const;
type PickerStep = (typeof PICKER_STEPS)[number];

/** 접힌 날짜 줄. "오늘 · 11월 14일 금" | "내일 · 11월 15일 토" | "11월 17일 월" */
const formatDateSummary = (dateKey: string, todayKey: string) => {
  const label = formatKstShortDate(kstDateKeyToDate(dateKey));
  if (dateKey === todayKey) return `오늘 · ${label}`;
  if (dateKey === addKstDays(todayKey, 1)) return `내일 · ${label}`;
  return label;
};

/** 시작 시각과 길이로 종료 시각("HH:MM")을 구한다. 자정을 넘기면 다음 날 시각이다 */
const getEndTime = (startTime: string, durationMinutes: number) =>
  minutesToSessionTime(
    (sessionTimeToMinutes(startTime) + durationMinutes) % (24 * 60),
  );

/** 세션 시작·종료 시각의 길이(분). 종료가 시작보다 이르거나 같으면 다음 날 종료다 */
const getDurationMinutes = (startTime: string, endTime: string) => {
  const minutes =
    sessionTimeToMinutes(endTime) - sessionTimeToMinutes(startTime);
  return minutes > 0 ? minutes : minutes + 24 * 60;
};

interface CreateSessionFormProps {
  initialDateKey: string | null;
  editSession: MatchSessionDetailInfo | null;
  onCancel: () => void;
  onCreated: (session: MatchSessionDetailInfo) => void;
}

const CreateSessionForm: React.FC<CreateSessionFormProps> = ({
  initialDateKey,
  editSession,
  onCancel,
  onCreated,
}) => {
  const isEdit = editSession != null;
  const { showSaveFailure } = useSystemNotice();
  const { player } = useAuth();
  // 시트를 여는 순간의 오늘(KST). 열 때마다 폼이 새로 마운트된다
  const [todayKey] = useState(() => toKstDateKey(new Date()));
  // 수정 모드는 세션 값으로, 날짜를 정해 연 경우는 그 날짜로 채운다. 그 밖은 기본값 없이 시작하고 고른 값만 칸에 칠해진다
  const [dateKey, setDateKey] = useState<string | null>(() => {
    if (editSession) return editSession.dateKey;
    return initialDateKey && isSessionDateSelectable(initialDateKey, todayKey)
      ? initialDateKey
      : null;
  });
  const [startTime, setStartTime] = useState<string | null>(
    () => editSession?.startTime ?? null,
  );
  const [durationMinutes, setDurationMinutes] = useState<number | null>(() =>
    editSession?.startTime && editSession.endTime
      ? getDurationMinutes(editSession.startTime, editSession.endTime)
      : null,
  );
  // 접힌 줄을 눌러 다시 펼친 단계. 값을 고르면 비운다
  const [reopenedStep, setReopenedStep] = useState<PickerStep | null>(null);
  const [name, setName] = useState(() => editSession?.name ?? "");
  const [location, setLocation] = useState(
    () => editSession?.location ?? DEFAULT_MATCH_LOCATION,
  );
  const [capacity, setCapacity] = useState<number | null>(
    () => editSession?.capacity ?? null,
  );
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const trimmedName = name.trim();
  const trimmedLocation = location.trim();

  const values = [dateKey, startTime, durationMinutes];
  const firstMissingIndex = values.findIndex((value) => value == null);
  // 다시 펼친 단계가 없으면 아직 안 고른 첫 단계를 연다. 다 골랐으면 모두 접는다
  const openStep =
    reopenedStep ??
    (firstMissingIndex < 0 ? null : PICKER_STEPS[firstMissingIndex]);
  // 고른 단계 다음 단계까지 보인다. 시작은 날짜를 바꾸면 비워질 수 있지만 길이는 지워지지 않으므로
  // 한 번 나타난 단계는 남는다
  const shownStepCount =
    durationMinutes != null || startTime != null ? 3 : dateKey != null ? 2 : 1;
  // 수정 모드는 이름·장소·정원 칸이 처음부터 보인다
  const isFieldsShown = isEdit || durationMinutes != null;
  const endTime =
    startTime && durationMinutes ? getEndTime(startTime, durationMinutes) : null;
  const timeRange = startTime && endTime ? { startTime, endTime } : null;
  // 시각 없이 만든 옛 세션은 시각을 고르지 않아도 다른 항목을 고칠 수 있다
  const keepsNoTime =
    isEdit && !editSession.startTime && startTime == null && durationMinutes == null;
  const canSave =
    !!dateKey &&
    (!!timeRange || keepsNoTime) &&
    !!trimmedName &&
    !!trimmedLocation &&
    !isSaving;

  const afterPick = () => {
    setReopenedStep(null);
    setError(null);
  };

  // 이름·장소 칸이 처음 나타나면 이름 칸으로 바로 이어 쓴다. 수정 모드는 처음부터 보여 포커스하지 않는다
  useEffect(() => {
    if (isFieldsShown && !isEdit) {
      nameInputRef.current?.focus({ preventScroll: true });
    }
  }, [isEdit, isFieldsShown]);

  const save = useCallback(async () => {
    if (!dateKey || (!timeRange && !keepsNoTime)) return;
    setIsSaving(true);
    setError(null);
    try {
      const session = editSession
        ? // 바뀐 항목만 보낸다. 자정을 넘겨 진행 중인 세션처럼 날짜·시각을 다시 보내면 거절되는 경우를 피한다
          await updateMatchSession(editSession.id, {
            ...(trimmedName !== editSession.name ? { name: trimmedName } : {}),
            ...(trimmedLocation !== editSession.location
              ? { location: trimmedLocation }
              : {}),
            ...(dateKey !== editSession.dateKey ? { dateKey } : {}),
            ...(timeRange &&
            (timeRange.startTime !== editSession.startTime ||
              timeRange.endTime !== editSession.endTime)
              ? timeRange
              : {}),
            ...(capacity !== editSession.capacity ? { capacity } : {}),
          })
        : await createMatchSession({
            name: trimmedName,
            location: trimmedLocation,
            dateKey,
            ...timeRange,
            capacity,
          });
      // 시트가 닫힐 때까지 다시 누르지 못하게 성공 후에도 저장 중 상태를 유지한다
      onCreated(session);
    } catch (err) {
      setIsSaving(false);
      if (isNetworkError(err)) throw err;
      setError(
        getErrorMessage(
          err,
          editSession ? "세션을 고치지 못했어요." : "세션을 만들지 못했어요.",
        ),
      );
    }
  }, [
    capacity,
    dateKey,
    editSession,
    keepsNoTime,
    onCreated,
    timeRange,
    trimmedLocation,
    trimmedName,
  ]);

  // 토스트의 "다시 시도"는 그 시점의 입력으로 다시 저장한다
  const saveRef = useRef(save);
  useEffect(() => {
    saveRef.current = save;
  }, [save]);

  const handleSave = async () => {
    if (!canSave) return;
    try {
      await save();
    } catch {
      showSaveFailure({ onRetry: () => saveRef.current() });
    }
  };

  // 이름·장소 두 칸이라 폼의 암묵적 제출이 일어나지 않으므로 한 줄 입력의
  // 완료/Enter를 직접 저장으로 잇는다. 한글 조합 중 Enter는 조합 확정이다
  const handleEnterToSave = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
    event.preventDefault();
    void handleSave();
  };

  const pickers: Record<PickerStep, React.ReactNode> = {
    date: (
      <SessionCalendar
        todayKey={todayKey}
        value={dateKey}
        playerId={player?.id}
        onChange={(nextDateKey) => {
          setDateKey(nextDateKey);
          // 오늘로 바꿔 이미 고른 시작 시각이 지났으면 시작을 다시 고르게 한다
          if (
            startTime &&
            isPastSessionStart(nextDateKey, startTime, new Date())
          ) {
            setStartTime(null);
          }
          afterPick();
        }}
      />
    ),
    start: (
      <SessionStartTimePicker
        value={startTime}
        isDisabled={(time) =>
          !!dateKey && isPastSessionStart(dateKey, time, new Date())
        }
        onChange={(nextStartTime) => {
          setStartTime(nextStartTime);
          afterPick();
        }}
      />
    ),
    duration: (
      <SessionDurationPicker
        value={durationMinutes}
        endLabel={timeRange ? formatSessionEndTime(timeRange) : null}
        onChange={(nextDuration) => {
          setDurationMinutes(nextDuration);
          afterPick();
        }}
      />
    ),
  };

  const summaries: Record<PickerStep, { label: string; value: string }> = {
    date: {
      label: "날짜",
      value: dateKey ? formatDateSummary(dateKey, todayKey) : "고르기",
    },
    start: { label: "시작", value: startTime ?? "고르기" },
    duration: {
      label: "길이",
      value: durationMinutes
        ? [
            formatDurationHours(durationMinutes),
            timeRange && formatSessionTimeRange(timeRange),
          ]
            .filter(Boolean)
            .join(" · ")
        : "고르기",
    },
  };

  return (
    <>
      <BottomSheet.Header>
        <SheetTitle title={isEdit ? "세션 수정" : "세션 만들기"} />
      </BottomSheet.Header>
      <BottomSheet.Body className="min-w-0">
        <AnimatedHeight>
          <form
            className="flex flex-col gap-3 px-1 pb-1"
            onSubmit={(event) => {
              event.preventDefault();
              void handleSave();
            }}
          >
            {PICKER_STEPS.slice(0, shownStepCount).map((step) =>
              // 펼침과 접힌 줄은 key가 달라 바뀔 때마다 새로 마운트되며 등장 모션이 재생된다
              openStep === step ? (
                <div
                  key={`${step}-open`}
                  className="animate-pk-fade-up motion-reduce:animate-none"
                >
                  {pickers[step]}
                </div>
              ) : (
                <StepSummaryRow
                  key={`${step}-row`}
                  label={summaries[step].label}
                  value={summaries[step].value}
                  onPress={() => setReopenedStep(step)}
                  className="animate-pk-fade-up motion-reduce:animate-none"
                />
              ),
            )}
            {isFieldsShown ? (
              <div className="mt-2 flex animate-pk-fade-up flex-col gap-5 motion-reduce:animate-none">
                <TextField
                  ref={nameInputRef}
                  label="이름"
                  value={name}
                  maxLength={MATCH_SESSION_NAME_MAX_LENGTH}
                  placeholder="예: 번개, 클럽 대회"
                  required
                  enterKeyHint="done"
                  onKeyDown={handleEnterToSave}
                  onChange={(event) => {
                    setName(event.target.value);
                    setError(null);
                  }}
                />
                <TextField
                  label="장소"
                  value={location}
                  maxLength={MATCH_SESSION_LOCATION_MAX_LENGTH}
                  placeholder="장소 입력"
                  required
                  enterKeyHint="done"
                  onKeyDown={handleEnterToSave}
                  onChange={(event) => {
                    setLocation(event.target.value);
                    setError(null);
                  }}
                />
                <SessionCapacityField
                  value={capacity}
                  onChange={(nextCapacity) => {
                    setCapacity(nextCapacity);
                    setError(null);
                  }}
                />
              </div>
            ) : null}
          </form>
        </AnimatedHeight>
      </BottomSheet.Body>
      <BottomSheet.Footer className="flex flex-col gap-2">
        {error ? (
          <p role="alert" className="px-1 text-pk-13 font-bold text-pk-down">
            {error}
          </p>
        ) : null}
        <div className="flex items-center gap-2">
          <PkButton
            variant="soft"
            size="lg"
            disabled={isSaving}
            onClick={onCancel}
          >
            취소
          </PkButton>
          <PkButton
            size="lg"
            className="flex-1"
            disabled={!canSave}
            onClick={() => void handleSave()}
          >
            {isEdit
              ? isSaving
                ? "저장하는 중…"
                : "저장"
              : isSaving
                ? "만드는 중…"
                : "만들기"}
          </PkButton>
        </div>
      </BottomSheet.Footer>
    </>
  );
};

/**
 * 전역 세션 만들기 시트. 날짜·시작 시각·길이·이름·장소·정원을 한 단계씩 골라 세션을 만든다.
 * editSession을 주면 같은 시트를 수정 모드로 연다(날짜·시작·길이는 접힌 줄, 이름·장소·정원 칸이 처음부터 보임)
 */
export default function CreateSessionSheet({
  isOpen,
  tabKey,
  initialDateKey = null,
  editSession = null,
  onClose,
  onCreated,
}: CreateSessionSheetProps): React.ReactElement {
  const { closeDepth, selectedTab } = useTabNavigation();
  // 열 때마다 올려서 입력을 초기화한다
  const [sheetKey, setSheetKey] = useState(0);
  const isLayerOpen = useLayerDepth({
    isOpen,
    tabKey,
    depthId: DEPTH_ID,
    kind: "bottom-sheet",
    onClose,
  });

  useEffect(() => {
    if (isOpen) setSheetKey((key) => key + 1);
  }, [isOpen]);

  const close = useCallback(
    (afterClose?: () => void) => {
      if (!closeDepth(tabKey, DEPTH_ID, afterClose)) {
        onClose();
        afterClose?.();
      }
    },
    [closeDepth, onClose, tabKey],
  );

  const handleCreated = useCallback(
    (session: MatchSessionDetailInfo) => close(() => onCreated(session)),
    [close, onCreated],
  );

  return (
    <BottomSheet
      isOpen={isLayerOpen}
      isActive={tabKey === selectedTab}
      onOpenChange={(nextIsOpen) => {
        if (!nextIsOpen) close();
      }}
      ariaLabel={editSession ? "세션 수정" : "세션 만들기"}
      layer={GLOBAL_LAYER.createSession}
      isFixedHeight={false}
    >
      <CreateSessionForm
        key={sheetKey}
        initialDateKey={initialDateKey}
        editSession={editSession}
        onCancel={() => close()}
        onCreated={handleCreated}
      />
    </BottomSheet>
  );
}
