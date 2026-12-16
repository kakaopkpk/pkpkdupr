import React, { useEffect } from "react";
import { HeaderIconButton } from "@/components/ui/Headers";
import { ChatBubbleIcon, PersonAddIcon } from "@/components/ui/Icons";
import { useSystemNotice } from "@/context/SystemNoticeContext";
import {
  isKakaoShareAvailable,
  loadKakaoSdk,
  sendKakaoShare,
  type KakaoShareRequest,
} from "@/lib/kakaoShare";
import {
  getSessionKakaoShareLabel,
  KAKAO_SHARE_FAILED_MESSAGE,
} from "./sessionKakaoShare";

/**
 * 세션 상세 머리의 카카오톡 공유 아이콘. 누르면 고르는 시트 없이 바로 카카오톡 공유를 연다.
 * 끝나기 전 세션은 초대(사람 + 더하기), 끝난 세션은 결과(말풍선)다.
 * 카카오 키가 없는 빌드면 그리지 않고, 열지 못하면 토스트로 알린다(링크 복사로 대신하지 않음)
 */
export const SessionKakaoShareButton: React.FC<{
  isEnded: boolean;
  /** 누를 때 공유할 카드. 누를 때마다 지금 세션으로 만든다 */
  getRequest: () => KakaoShareRequest;
}> = ({ isEnded, getRequest }) => {
  const { showToast } = useSystemNotice();
  const isAvailable = isKakaoShareAvailable();

  // 누른 동작 안에서 바로 공유하도록 아이콘이 보일 때 SDK를 미리 불러 둔다
  useEffect(() => {
    if (isAvailable) loadKakaoSdk().catch(() => undefined);
  }, [isAvailable]);

  if (!isAvailable) return null;

  const handlePress = async () => {
    const opened = await sendKakaoShare(getRequest());
    if (!opened) showToast({ message: KAKAO_SHARE_FAILED_MESSAGE });
  };

  return (
    <HeaderIconButton
      label={getSessionKakaoShareLabel(isEnded)}
      onPress={() => void handlePress()}
    >
      {isEnded ? (
        <ChatBubbleIcon size={22} />
      ) : (
        <PersonAddIcon size={22} strokeWidth={2} className="shrink-0" />
      )}
    </HeaderIconButton>
  );
};
