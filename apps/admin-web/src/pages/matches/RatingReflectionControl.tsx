import React from "react";
import { SegmentedControl } from "../../components/ui/SegmentedControl";

type RatingReflectionValue = "rated" | "excluded";

const OPTIONS: { value: RatingReflectionValue; label: string }[] = [
  { value: "rated", label: "반영" },
  { value: "excluded", label: "미반영" },
];

/** 평점 반영 여부 2택. 값은 경기 저장 필드와 같은 ratingExcluded(미반영이면 true)다 */
export const RatingReflectionControl: React.FC<{
  ratingExcluded: boolean;
  onChange: (ratingExcluded: boolean) => void;
  disabled?: boolean;
}> = ({ ratingExcluded, onChange, disabled }) => (
  <SegmentedControl
    ariaLabel="평점 반영"
    options={OPTIONS}
    value={ratingExcluded ? "excluded" : "rated"}
    onChange={(value) => onChange(value === "excluded")}
    disabled={disabled}
  />
);
