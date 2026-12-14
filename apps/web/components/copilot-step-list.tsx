"use client";

const STEP_LABEL: Record<string, string> = {
  meta: "Đã nhận cửa sổ",
  regime: "Chế độ",
  analysis: "Phân tích",
  text: "Tóm tắt",
  shapes: "Hình",
  markers: "Mốc",
  extendRange: "Thêm nến",
  skipped: "Bỏ qua",
  error: "Lỗi",
  done: "Xong",
};

type CopilotStepListProps = {
  steps: string[];
};

export function CopilotStepList({ steps }: CopilotStepListProps) {
  if (steps.length === 0) return null;

  return (
    <ol
      className="flex flex-wrap gap-1.5 text-[10px] text-[#848e9c]"
      aria-label="Các bước phân tích"
    >
      {steps.map((step) => {
        const label = STEP_LABEL[step];
        if (!label) return null;
        return (
          <li
            key={step}
            className="rounded border border-[#2b313a] bg-[#1e2329] px-1.5 py-0.5 text-[#eaecef]"
          >
            {label}
          </li>
        );
      })}
    </ol>
  );
}

/** Test helper: labels for recorded step ids in order. */
export function copilotStepLabels(steps: string[]): string[] {
  return steps.map((step) => STEP_LABEL[step]).filter((label): label is string => Boolean(label));
}