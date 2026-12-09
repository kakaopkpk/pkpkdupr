import React, { useCallback, useState } from "react";
import { PageHeader } from "../../components/ui/PageHeader";
import { AchievementHoldersCard } from "./AchievementHoldersCard";
import { RecalculateCard } from "./RecalculateCard";

const RatingsPage: React.FC = () => {
  // 평점이 바뀌면 올려서 업적 현황을 다시 읽는다
  const [reloadKey, setReloadKey] = useState(0);
  const reload = useCallback(() => setReloadKey((prev) => prev + 1), []);

  return (
    <>
      <PageHeader title="평점" />
      <div className="grid grid-cols-[minmax(0,1fr)_380px] items-start gap-5">
        <AchievementHoldersCard reloadKey={reloadKey} />
        <RecalculateCard onRecalculated={reload} />
      </div>
    </>
  );
};

export default RatingsPage;
