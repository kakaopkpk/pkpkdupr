import React from "react";
import { cx } from "./cx";

// PWA precache(includeAssets)에 든 아이콘이라 추가로 받지 않는다. 하위 경로 배포를 위해 BASE_URL을 붙인다
const APP_LOGO_SRC = `${import.meta.env.BASE_URL}favicon-v3.png`;

const radiusClassNames = {
  18: "rounded-[5px]",
  28: "rounded-[7px]",
} as const;

/**
 * 앱 로고(평점 반영 경기 표시). size 18은 둥글기 5px, 28은 둥글기 7px.
 * label이 있으면 role="img"·aria-label로 읽히고, 없으면 장식(alt="", aria-hidden)이다.
 */
export const AppLogoMark: React.FC<{
  size: 18 | 28;
  label?: string;
  className?: string;
}> = ({ size, label, className }) => (
  <img
    src={APP_LOGO_SRC}
    width={size}
    height={size}
    alt={label ?? ""}
    role={label ? "img" : undefined}
    aria-label={label}
    aria-hidden={label ? undefined : true}
    draggable={false}
    className={cx("block shrink-0", radiusClassNames[size], className)}
    style={{ width: size, height: size }}
  />
);
