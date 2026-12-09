import React from "react";
import type { ManagedMatchSession } from "@pkpkdupr/shared/match";
import { formatSessionTimeRange } from "@pkpkdupr/shared/session";
import { Chip } from "../../components/ui/Chip";
import { formatKstDateWithWeekday } from "../../lib/format";
import {
  SESSION_KIND_CHIP_CLASS,
  SESSION_KIND_LABELS,
  TOURNAMENT_PLACEMENT_METHOD_LABELS,
} from "./sessionKind";

/** 패널 머리 제목: 이름 + 종류(정기·회원 세션·대회) 칩 */
export const SessionPanelTitle: React.FC<{
  session: Pick<ManagedMatchSession, "name" | "kind">;
}> = ({ session }) => (
  <span className="flex min-w-0 items-center gap-2">
    <span className="truncate">{session.name}</span>
    <Chip className={SESSION_KIND_CHIP_CLASS[session.kind]}>
      {SESSION_KIND_LABELS[session.kind]}
    </Chip>
  </span>
);

/** 대회 세션의 지금 순위 방식 한 줄 */
export const PlacementMethodLine: React.FC<{
  session: Pick<ManagedMatchSession, "placementMethod">;
}> = ({ session }) => (
  <p className="text-pk-15 text-pk-ink">
    <span className="font-bold">순위 방식</span>{" "}
    <span className="text-pk-sub">
      {TOURNAMENT_PLACEMENT_METHOD_LABELS[session.placementMethod]}
    </span>
  </p>
);

/** "11월 19일 목요일 · 18:00~22:00 · <끝>" 시각이 없으면 날짜와 끝 값만 */
export const formatSessionSubtitle = (
  session: Pick<ManagedMatchSession, "date" | "startTime" | "endTime">,
  tail: string,
): string =>
  [formatKstDateWithWeekday(session.date), formatSessionTimeRange(session), tail]
    .filter(Boolean)
    .join(" · ");

/** 패널 아래쪽 위험 작업 구획(취소·삭제) */
export const DangerSection: React.FC<{
  title: string;
  description: React.ReactNode;
  action: React.ReactNode;
}> = ({ title, description, action }) => (
  <section className="rounded-pk-sm bg-pk-bg p-4">
    <h3 className="text-pk-15 font-bold text-pk-ink">{title}</h3>
    <p className="mt-1 text-pk-13 text-pk-sub">{description}</p>
    <div className="mt-3">{action}</div>
  </section>
);

/** 패널 안 조회 중·실패 문구 */
export const PanelStatus: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <p className="text-pk-13 text-pk-muted">{children}</p>
);
