import React from "react";
import { cx } from "@/components/ui/cx";

/**
 * 하단 버튼 위 13px 문구. error(기본)는 빨강으로 서버 오류·저장할 수 없는 점수 안내에,
 * notice는 본문색으로 오류가 아닌 말(저장 전에 한 번 묻기)에 쓴다
 */
export const FooterError: React.FC<{
  message: string | null;
  tone?: "error" | "notice";
}> = ({ message, tone = "error" }) =>
  message ? (
    <p
      role="alert"
      className={cx(
        "mx-1 mb-2 text-pk-13 font-bold",
        tone === "error" ? "text-pk-down" : "text-pk-ink",
      )}
    >
      {message}
    </p>
  ) : null;
