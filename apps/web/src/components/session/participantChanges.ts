/** 저장할 변경. 실패한 것만 남겨 다시 시도한다 */
export interface ParticipantChange {
  playerId: string;
  action: "add" | "remove";
}

/**
 * 수정 폼이 보낼 추가·삭제. 폼을 연 시점(저장·게스트 추가 뒤에는 그때까지 반영한 값)의 기준값과
 * 체크 상태만 비교하므로, 그사이 다른 회원이 바꾼 참여는 요청에 섞이지 않는다.
 * 잠긴 선수(진행 중 경기)는 체크를 풀 수 없어 삭제 대상에서 뺀다.
 * 삭제를 추가보다 먼저 둔다. 정원이 찬 회원 세션에서 맞바꾸면 빼기로 자리가 나야 추가가 409 없이 들어간다
 */
export const computeParticipantChanges = ({
  baselineIds,
  selectedIds,
  lockedIds,
}: {
  baselineIds: ReadonlySet<string>;
  selectedIds: ReadonlySet<string>;
  lockedIds: ReadonlySet<string>;
}): ParticipantChange[] => [
  ...[...baselineIds]
    .filter((id) => !selectedIds.has(id) && !lockedIds.has(id))
    .map((playerId) => ({ playerId, action: "remove" as const })),
  ...[...selectedIds]
    .filter((id) => !baselineIds.has(id))
    .map((playerId) => ({ playerId, action: "add" as const })),
];

/** 서버에 반영된 변경을 기준값에 더한 새 기준값 */
export const applyParticipantChanges = (
  baselineIds: ReadonlySet<string>,
  applied: readonly ParticipantChange[],
): Set<string> => {
  const next = new Set(baselineIds);
  for (const change of applied) {
    if (change.action === "add") next.add(change.playerId);
    else next.delete(change.playerId);
  }
  return next;
};
