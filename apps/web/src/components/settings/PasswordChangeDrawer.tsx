import React, { useCallback, useRef } from "react";
import PasswordChangeForm from "@/components/PasswordChangeForm";
import PushScreen from "@/components/PushScreen";
import { useAuth } from "@/context/AuthContext";
import { type TabKey, useTabNavigation } from "@/context/TabNavigationContext";
import { useLayerDepth } from "@/hooks/useLayerDepth";
import { useSaveFailureRetry } from "@/hooks/useSaveFailureRetry";

const DEPTH_ID = "global-settings-password";

interface PasswordChangeDrawerProps {
  isOpen: boolean;
  tabKey: TabKey;
  onClose: () => void;
}

/** 설정 안의 비밀번호 변경 하위 화면. 설정 화면 위에 한 깊이 더 쌓는다 */
export default function PasswordChangeDrawer({
  isOpen,
  tabKey,
  onClose,
}: PasswordChangeDrawerProps): React.ReactElement {
  const { changePassword } = useAuth();
  const { closeDepth, selectedTab } = useTabNavigation();
  const isLayerOpen = useLayerDepth({
    isOpen,
    tabKey,
    depthId: DEPTH_ID,
    kind: "push-screen",
    onClose,
  });

  const close = useCallback(() => {
    if (!closeDepth(tabKey, DEPTH_ID)) onClose();
  }, [closeDepth, onClose, tabKey]);

  // 저장 실패 토스트의 다시 시도는 실패 당시가 아니라 지금 폼에 입력된 비밀번호로 바꾼다
  const submittablePasswordRef = useRef<string | null>(null);
  const handleSubmittablePasswordChange = useCallback(
    (newPassword: string | null) => {
      submittablePasswordRef.current = newPassword;
    },
    [],
  );

  // 폼 제출과 다시 시도 모두 성공하면 화면을 닫는다(폼에는 실패 문구가 남아 있을 수 있다)
  const changeToCurrentPassword = useSaveFailureRetry(async () => {
    const newPassword = submittablePasswordRef.current;
    if (!newPassword) {
      throw new Error("새 비밀번호를 확인해 주세요.");
    }
    await changePassword(newPassword);
    close();
  });

  const submit = async (newPassword: string) => {
    submittablePasswordRef.current = newPassword;
    const { saved } = await changeToCurrentPassword();
    // 입력을 지우지 않도록 폼에도 실패로 알린다
    if (!saved) throw new Error("네트워크 연결을 확인해 주세요.");
  };

  return (
    <PushScreen
      isOpen={isLayerOpen}
      isActive={tabKey === selectedTab}
      ariaLabel="비밀번호 변경"
      title="비밀번호 변경"
      onBack={close}
    >
      <div className="flex flex-1 flex-col px-4 pt-1 pb-4">
        <PasswordChangeForm
          onSubmit={submit}
          onSubmittablePasswordChange={handleSubmittablePasswordChange}
        />
      </div>
    </PushScreen>
  );
}
