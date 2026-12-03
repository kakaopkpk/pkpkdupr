import { Spinner } from "@heroui/react";
import { useEffect, useState } from "react";
import { PkButton } from "@/components/ui/Button";
import { useAuth } from "@/context/AuthContext";

/** 로딩이 이만큼 이어지면 연결 실패 안내를 보인다(당겨서 새로고침의 응답 지연 기준과 같은 8초) */
export const AUTH_LOADING_SLOW_MS = 8_000;

/**
 * 인증 확인(세션 복원·`/api/me`) 중 화면. 원인과 상관없이 8초가 넘으면 안내와 다시 시도·로그아웃 버튼을 보인다.
 * 로딩이 끝나면 언마운트되므로 다음 로딩은 다시 8초부터 센다.
 */
const AuthLoadingScreen = () => {
  const { retryConnection, logout } = useAuth();
  const [isSlow, setIsSlow] = useState(false);
  const [isLoggingOut, setIsLoggingOut] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => setIsSlow(true), AUTH_LOADING_SLOW_MS);
    return () => window.clearTimeout(timer);
  }, []);

  const handleLogout = () => {
    setIsLoggingOut(true);
    void logout().finally(() => setIsLoggingOut(false));
  };

  return (
    <div className="flex h-full w-full flex-col items-center justify-center gap-5 overflow-hidden px-6 text-center">
      <Spinner
        aria-label="앱 로딩 중"
        className="text-pk-primary"
        color="current"
        size="md"
      />
      {isSlow && (
        <div className="flex flex-col items-center gap-4 animate-pk-fade-in motion-reduce:animate-none">
          <div className="flex flex-col gap-1" role="alert">
            <p className="text-pk-15 font-bold text-pk-ink">
              서버에 연결하지 못했어요
            </p>
            <p className="text-pk-13 text-pk-sub">
              인터넷 연결을 확인해 주세요. 연결되면 바로 이어서 열려요.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <PkButton variant="soft" size="sm" onClick={retryConnection}>
              다시 시도
            </PkButton>
            <PkButton
              variant="ghost"
              size="sm"
              disabled={isLoggingOut}
              onClick={handleLogout}
            >
              로그아웃
            </PkButton>
          </div>
        </div>
      )}
    </div>
  );
};

export default AuthLoadingScreen;
