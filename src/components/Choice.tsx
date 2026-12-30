import { cn } from "@/lib/cn";

/** A few options side by side, one of them on: a page's tabs, period or filter. */
export function Choice<V extends string>({ label, value, options, onChange }: { label: string; value: V; options: readonly { value: V; label: string }[]; onChange: (value: V) => void }) {
  return (
    <div role="group" aria-label={label} className="flex items-center rounded-lg border border-hairline/50 bg-panel p-0.5">
      {options.map((option) => (
        <button key={option.value} type="button" aria-pressed={value === option.value} onClick={() => onChange(option.value)}
          className={cn("rounded-md px-3 py-1 text-[13px] font-medium", value === option.value ? "bg-raised text-ink" : "text-ink-secondary hover:text-ink")}>
          {option.label}
        </button>
      ))}
    </div>
  );
}
