import React, { useEffect } from "react";
import { HeaderIconButton } from "@/components/ui/Headers";
import { EnvelopeIcon, LinkIcon } from "@/components/ui/Icons";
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
 * 끝나기 전 세션은 초대(봉투), 끝난 세션은 결과(링크)다. 결과는 리포트가 있는 끝난 세션에만 둔다(부르는 쪽이 정한다).
 * 카카오 키가 없는 빌드면 그리지 않고, 열지 못하면 토스트로 알린다(링크 복사로 대신하지 않음)
 */
export const SessionKakaoShareButton: React.FC<{
  isEnded: boolean;
  /** 누르면 보낼 카드(`buildSessionKakaoShare`) */
  request: KakaoShareRequest;
}> = ({ isEnded, request }) => {
  const { showToast } = useSystemNotice();
  const isAvailable = isKakaoShareAvailable();

  // 누른 동작 안에서 바로 공유하도록 아이콘이 보일 때 SDK를 미리 불러 둔다
  useEffect(() => {
    if (isAvailable) loadKakaoSdk().catch(() => undefined);
  }, [isAvailable]);

  if (!isAvailable) return null;

  const handlePress = async () => {
    const opened = await sendKakaoShare(request);
    if (!opened) showToast({ message: KAKAO_SHARE_FAILED_MESSAGE });
  };

  return (
    <HeaderIconButton
      label={getSessionKakaoShareLabel(isEnded)}
      onPress={() => void handlePress()}
    >
      {isEnded ? <LinkIcon size={22} /> : <EnvelopeIcon size={22} />}
    </HeaderIconButton>
  );
};
