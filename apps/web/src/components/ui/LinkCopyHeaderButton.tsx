import React from "react";
import { useSystemNotice } from "@/context/SystemNoticeContext";
import { copyLink, LINK_COPY_FAILED_MESSAGE } from "@/lib/copyLink";
import { HeaderIconButton } from "./Headers";
import { LinkIcon } from "./Icons";

/**
 * 머리 오른쪽 링크 아이콘. 누르면 기기 공유 시트 없이 링크를 클립보드에 복사하고 토스트로 알린다.
 * 세션 상세·규칙 안내(앱 안·로그인 없이 보는 화면)가 같이 쓴다
 */
export const LinkCopyHeaderButton: React.FC<{
  label: string;
  url: string;
  copiedMessage: string;
}> = ({ label, url, copiedMessage }) => {
  const { showToast } = useSystemNotice();

  const handleCopy = async () => {
    const copied = await copyLink(url);
    showToast({ message: copied ? copiedMessage : LINK_COPY_FAILED_MESSAGE });
  };

  return (
    <HeaderIconButton label={label} onPress={() => void handleCopy()}>
      <LinkIcon size={22} />
    </HeaderIconButton>
  );
};
