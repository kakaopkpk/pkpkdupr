import { NEW_MEMBER_MILESTONES, type VariantSummary } from "./world";

export type ReportFormat = "text" | "md";
export type DiffKind = "abs" | "signed";

/** 한 가정(예: 신규 실력 2.5) 아래에서 돌린 변형들의 결과 */
export interface ReportGroup {
  /** 가정 이름. 가정이 하나뿐이면 null이다 */
  label: string | null;
  summaries: VariantSummary[];
}

interface Table {
  title: string;
  /** 첫 칸은 줄 이름이다 */
  header: string[];
  /** 칸이 하나뿐인 줄은 묶음 제목이다 */
  rows: string[][];
}

const displayWidth = (text: string) =>
  [...text].reduce(
    (width, character) =>
      width + ((character.codePointAt(0) ?? 0) >= 0x1100 ? 2 : 1),
    0,
  );

const padEnd = (text: string, width: number) =>
  text + " ".repeat(Math.max(0, width - displayWidth(text)));

const padStart = (text: string, width: number) =>
  " ".repeat(Math.max(0, width - displayWidth(text))) + text;

const formatNumber = (value: number | null, signed = false) => {
  if (value == null) {
    return "-";
  }
  const text = value.toFixed(3);
  return signed && value > 0 ? `+${text}` : text;
};

const renderText = (table: Table) => {
  const labelWidth = Math.max(
    displayWidth(table.title),
    ...table.rows.map((row) => displayWidth(row[0])),
  );
  const columnWidth = Math.max(
    8,
    ...table.header.slice(1).map(displayWidth),
    ...table.rows.flatMap((row) => row.slice(1).map(displayWidth)),
  );
  const line = (cells: string[]) =>
    [
      padEnd(cells[0], labelWidth),
      ...cells.slice(1).map((cell) => padStart(cell, columnWidth)),
    ]
      .join("  ")
      .trimEnd();

  return [
    line([table.title, ...table.header.slice(1)]),
    ...table.rows.map(line),
  ].join("\n");
};

const renderMarkdown = (table: Table) => {
  const row = (cells: string[]) =>
    `| ${cells.map((cell) => cell.replaceAll("|", "\\|")).join(" | ")} |`;
  const columnCount = table.header.length;
  return [
    `**${table.title}**`,
    "",
    row(table.header),
    row(["---", ...Array(columnCount - 1).fill("---:")]),
    ...table.rows.map((cells) =>
      cells.length === 1
        ? row([`**${cells[0]}**`, ...Array(columnCount - 1).fill("")])
        : row(cells),
    ),
  ].join("\n");
};

const buildTable = (
  title: string,
  header: string[],
  groups: ReportGroup[],
  format: ReportFormat,
  cells: (summary: VariantSummary) => string[],
): Table => ({
  title,
  header: ["규칙", ...header],
  rows: groups.flatMap((group) => {
    const indent = group.label != null && format === "text" ? "  " : "";
    return [
      ...(group.label == null ? [] : [[group.label]]),
      ...group.summaries.map((summary) => [
        indent + summary.variant.label,
        ...cells(summary),
      ]),
    ];
  }),
});

export const renderReport = (
  groups: ReportGroup[],
  options: { format: ReportFormat; diff: DiffKind; detail: boolean },
) => {
  const { format, diff, detail } = options;
  const months = groups[0].summaries[0].checkpoints.map(
    (checkpoint) => `${checkpoint.month}개월`,
  );
  const perMonth =
    (read: (checkpoint: VariantSummary["checkpoints"][number]) => string) =>
    (summary: VariantSummary) =>
      summary.checkpoints.map(read);
  const lastCheckpoint = (summary: VariantSummary) =>
    summary.checkpoints[summary.checkpoints.length - 1];

  const tables = [
    diff === "abs"
      ? buildTable(
          "|평점 − 실력| 평균",
          months,
          groups,
          format,
          perMonth((checkpoint) => formatNumber(checkpoint.meanAbsDiff)),
        )
      : buildTable(
          "(평점 − 실력) 평균",
          months,
          groups,
          format,
          perMonth((checkpoint) =>
            formatNumber(checkpoint.meanSignedDiff, true),
          ),
        ),
    buildTable(
      "전체 평균 평점",
      months,
      groups,
      format,
      perMonth((checkpoint) => formatNumber(checkpoint.meanRating)),
    ),
  ];

  if (detail) {
    const lastMonth = months[months.length - 1];
    tables.push(
      buildTable(
        `${lastMonth} 시점 자세히`,
        [
          "(평점−실력) 평균",
          "평균 실력",
          "신규 시작 |차|",
          "기존 회원 |차|",
          "|차| 반복 편차",
          "평균 평점 반복 편차",
        ],
        groups,
        format,
        (summary) => {
          const last = lastCheckpoint(summary);
          return [
            formatNumber(last.meanSignedDiff, true),
            formatNumber(last.meanSkill),
            formatNumber(last.startedNewMeanAbsDiff),
            formatNumber(last.establishedMeanAbsDiff),
            formatNumber(last.meanAbsDiffStdev),
            formatNumber(last.meanRatingStdev),
          ];
        },
      ),
      buildTable(
        "신규로 시작한 회원의 |평점 − 실력| 평균",
        NEW_MEMBER_MILESTONES.map((milestone) => `${milestone}경기 뒤`),
        groups,
        format,
        (summary) =>
          NEW_MEMBER_MILESTONES.map((milestone) =>
            formatNumber(summary.newMemberAbsDiffAt[milestone]),
          ),
      ),
    );
  }

  return tables
    .map(format === "md" ? renderMarkdown : renderText)
    .join("\n\n");
};
