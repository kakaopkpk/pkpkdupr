import type { AchievementHoldersResponse } from "@pkpkdupr/shared/achievements";
import type { RankingResponse } from "@pkpkdupr/shared/ranking";
import { apiJson } from "./client";

/** 응답의 그 밖의 필드는 버린다. */
export const recalculateRatings = async (): Promise<{
  completedMatchCount: number;
  changedPlayerCount: number;
}> => {
  const data = await apiJson<{
    completedMatchCount: number;
    changedPlayerCount: number;
  }>("/api/admin/ratings/recalculate", { method: "POST" });
  return {
    completedMatchCount: data.completedMatchCount,
    changedPlayerCount: data.changedPlayerCount,
  };
};

export const fetchRankings = (category: "doubles" | "singles") =>
  apiJson<RankingResponse>(`/api/rankings?category=${category}`);

export const fetchAchievementHolders = () =>
  apiJson<AchievementHoldersResponse>("/api/achievements/holders");
