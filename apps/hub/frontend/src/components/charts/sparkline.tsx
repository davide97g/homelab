import { cn } from "@/lib/utils";

/** A day of one number as a thin line. No axes, no tooltip: the number above
 *  it is the reading, the line only says whether today has been like this. The
 *  stroke takes its colour from the text colour, so the caller tones it. */
export function Sparkline({
  values,
  domain,
  className,
}: {
  values: (number | null)[];
  /** Fixed bounds for percentages, so a flat 3% does not draw as a mountain. */
  domain?: [number | null, number | null];
  className?: string;
}) {
  const real = values.filter((v): v is number => v !== null && Number.isFinite(v));
  if (real.length < 2) {
    return <div className={cn("bg-border/60 h-px self-end", className)} aria-hidden />;
  }

  let lo = domain?.[0] ?? Math.min(...real);
  let hi = domain?.[1] ?? Math.max(...real);
  // Free-floating ranges get some air, so a sensor moving by a degree is not
  // drawn edge to edge.
  if (domain?.[0] == null || domain?.[1] == null) {
    const pad = Math.max((hi - lo) * 0.25, 2);
    if (domain?.[0] == null) lo -= pad;
    if (domain?.[1] == null) hi += pad;
  }
  const span = hi - lo || 1;

  const W = 100;
  const H = 28;
  const step = W / Math.max(values.length - 1, 1);
  let line = "";
  let pen = false;
  values.forEach((v, i) => {
    if (v === null || !Number.isFinite(v)) {
      pen = false;
      return;
    }
    const x = i * step;
    const y = H - ((Math.min(Math.max(v, lo), hi) - lo) / span) * H;
    line += `${pen ? "L" : "M"}${x.toFixed(2)},${y.toFixed(2)}`;
    pen = true;
  });

  const firstX = values.findIndex((v) => v !== null) * step;
  let lastIdx = values.length - 1;
  while (lastIdx > 0 && values[lastIdx] === null) lastIdx--;
  const area = `${line}L${(lastIdx * step).toFixed(2)},${H}L${firstX.toFixed(2)},${H}Z`;

  return (
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className={cn("h-7 w-full overflow-visible", className)} aria-hidden>
      <path d={area} fill="currentColor" opacity={0.08} />
      <path d={line} fill="none" stroke="currentColor" strokeWidth={1.5} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
    </svg>
  );
}
