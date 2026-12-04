import { useMemo, useSyncExternalStore } from "react";
import { getVersion, readSeries, subscribe } from "./archive";
import { percent, t } from "./i18n";
import { forecast, formatAxis, formatDay, formatDuration, type GaugeModel } from "./quota";

const NARROW_W = 560;
/** About twice as wide, for a card alone on its row: same height and text size as a card of a pair. */
const WIDE_W = 1160;
const H = 210;
const PAD = { left: 40, right: 14, top: 22, bottom: 28 };

interface Props {
  harness: string;
  model: GaugeModel;
  observedAt: number;
  color: string;
  weekly: boolean;
  /** A closed cycle: what was recorded and the even pace, without "now" or a forecast. */
  past?: boolean;
  /** The card fills the row alone (Codex Free): the chart stretches instead of growing taller. */
  wide?: boolean;
  /** The samples as measured, without the filter (several Claude Code accounts). */
  raw?: boolean;
  /** The reading is no longer live: its point is the last reading, not now, and has no forecast. */
  stale?: boolean;
}

/** Remaining quota over one window: recorded steps, even pace, and the forecast to the reset. */
export function QuotaChart({
  harness,
  model,
  observedAt,
  color,
  weekly,
  past = false,
  wide = false,
  raw = false,
  stale = false,
}: Props) {
  const W = wide ? WIDE_W : NARROW_W;
  const { startMs, endMs } = model;
  const x = (t: number) =>
    PAD.left + ((Math.min(Math.max(t, startMs), endMs) - startMs) / (endMs - startMs)) * (W - PAD.left - PAD.right);
  const y = (remaining: number) =>
    PAD.top + ((100 - Math.min(Math.max(remaining, 0), 100)) / 100) * (H - PAD.top - PAD.bottom);

  // Re-read whenever the archive changes (new readings, loaded or rebuilt history).
  const archiveVersion = useSyncExternalStore(subscribe, getVersion);
  const samples = useMemo(
    () => readSeries(harness, model.window.windowMinutes, startMs, raw),
    [harness, model.window.windowMinutes, startMs, observedAt, archiveVersion, raw],
  );

  const points = samples
    .filter((sample) => sample.t >= startMs && sample.t <= observedAt)
    .map((sample) => ({ t: sample.t, remaining: 100 - sample.used }));
  if (points.length === 0) points.push({ t: observedAt, remaining: model.remaining });
  const lastPoint = points[points.length - 1];
  if (lastPoint.t < observedAt) points.push({ t: observedAt, remaining: lastPoint.remaining });

  // Step path: hold each value until the next reading.
  let recorded = `M ${x(points[0].t)} ${y(points[0].remaining)}`;
  for (let i = 1; i < points.length; i++) {
    recorded += ` H ${x(points[i].t)} V ${y(points[i].remaining)}`;
  }

  const pace = (t: number) => 100 * (1 - (t - startMs) / (endMs - startMs));
  const fill =
    `${recorded} L ${x(observedAt)} ${y(pace(observedAt))} ` +
    `L ${x(points[0].t)} ${y(pace(points[0].t))} Z`;

  const projection = past || stale ? null : forecast(model);
  const nowX = x(observedAt);
  const nowY = y(model.remaining);
  const emptyAt = projection?.emptyAtMs ?? null;
  // Left of the point the curve may still run near 0 %: the label goes right of it, into the
  // locked area, when the quota empties within a label's width of now and there is room.
  const EMPTY_LABEL = 90;
  const emptyLeft =
    emptyAt === null || x(emptyAt) - nowX >= EMPTY_LABEL || x(emptyAt) + EMPTY_LABEL > W - PAD.right;
  const hatchId = `hatch-${harness}-${model.window.windowMinutes}`;
  const labelId = `label-${harness}-${model.window.windowMinutes}`;
  const aheadId = `ahead-${harness}-${model.window.windowMinutes}`;
  const behindId = `behind-${harness}-${model.window.windowMinutes}`;
  // Each side of the steady-pace line keeps its own colour: green while above it, red below.
  const paceStart = `${x(startMs)},${y(100)}`;
  const paceEnd = `${x(endMs)},${y(0)}`;
  const onPlot = `url(#${labelId})`;
  // The "now" label stays inside the chart near either edge instead of being cut off.
  const nowAnchor = nowX > W - PAD.right - 36 ? "end" : nowX < PAD.left + 36 ? "start" : "middle";
  // Near the reset the recorded curve reaches the label: it moves under the forecast line,
  // unless that line is already close to the bottom.
  const resetY =
    projection && nowX > W * 0.7 && projection.remainingAtReset > 15
      ? y(projection.remainingAtReset) + 16
      : y(projection?.remainingAtReset ?? 0) - 8;

  return (
    <svg className="qchart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={t().chart.history}>
      <defs>
        <pattern id={hatchId} width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <line x1="0" y1="0" x2="0" y2="7" stroke="var(--danger)" strokeOpacity="0.45" strokeWidth="2" />
        </pattern>
        <LabelBackground id={labelId} />
        <clipPath id={aheadId}>
          <polygon points={`${paceStart} ${paceEnd} ${x(endMs)},${y(100)}`} />
        </clipPath>
        <clipPath id={behindId}>
          <polygon points={`${paceStart} ${paceEnd} ${x(startMs)},${y(0)}`} />
        </clipPath>
      </defs>

      <ChartGrid width={W} />

      {emptyAt !== null && (
        <g>
          <rect
            x={x(emptyAt)}
            y={PAD.top}
            width={Math.max(0, x(endMs) - x(emptyAt))}
            height={H - PAD.top - PAD.bottom}
            fill={`url(#${hatchId})`}
          />
          <text x={(x(emptyAt) + x(endMs)) / 2} y={PAD.top + 40} textAnchor="middle" className="qlock">
            {t().chart.locked}
          </text>
          <text x={(x(emptyAt) + x(endMs)) / 2} y={PAD.top + 54} textAnchor="middle" className="qlock">
            {formatDuration((endMs - emptyAt) / 60_000)}
          </text>
        </g>
      )}

      {/* Theme colours: the light theme needs a stronger tint to show on white. */}
      <path d={fill} clipPath={`url(#${aheadId})`} style={{ fill: "var(--quota-ahead-fill)" }} />
      <path d={fill} clipPath={`url(#${behindId})`} style={{ fill: "var(--quota-behind-fill)" }} />
      <line
        x1={x(startMs)}
        y1={y(100)}
        x2={x(endMs)}
        y2={y(0)}
        stroke="var(--muted)"
        strokeDasharray="3 4"
      />
      <text x={W * 0.52} y={y(pace(startMs + (endMs - startMs) * 0.62)) + 16} className="qaxis" filter={onPlot}>
        {t().chart.evenPace}
      </text>

      {projection && (
        <g>
          <line
            x1={nowX}
            y1={nowY}
            x2={emptyAt !== null ? x(emptyAt) : x(endMs)}
            y2={emptyAt !== null ? y(0) : y(projection.remainingAtReset)}
            stroke={emptyAt !== null ? "var(--danger)" : color}
            strokeDasharray="5 4"
          />
          {emptyAt === null ? (
            <text x={x(endMs) - 4} y={resetY} textAnchor="end" className="qnote" fill={color} filter={onPlot}>
              {t().chart.atReset(projection.remainingAtReset.toFixed(0))}
            </text>
          ) : (
            <text
              x={emptyLeft ? x(emptyAt) - 6 : x(emptyAt) + 6}
              y={y(0) - 8}
              textAnchor={emptyLeft ? "end" : "start"}
              className="qnote"
              fill="var(--danger)"
              filter={onPlot}
            >
              {t().chart.emptyOn(formatDay(emptyAt))}
            </text>
          )}
        </g>
      )}

      <path d={recorded} fill="none" stroke={color} strokeWidth="2" />
      {!past && (
        <>
          <line x1={nowX} x2={nowX} y1={PAD.top} y2={H - PAD.bottom} stroke={color} strokeOpacity="0.5" />
          <text x={nowX} y={PAD.top - 8} textAnchor={nowAnchor} className="qnote" fill={color}>
            {stale ? t().chart.lastReading : t().chart.now}
          </text>
        </>
      )}
      <circle cx={nowX} cy={nowY} r="4" fill={color} />

      <text x={PAD.left} y={H - 8} className="qaxis">
        {formatAxis(startMs, weekly)}
      </text>
      <text x={W - PAD.right} y={H - 8} textAnchor="end" className="qaxis">
        {formatAxis(endMs, weekly)}
      </text>
    </svg>
  );
}

/**
 * An opaque box in the card colour, sized to the text it is applied to: labels stay readable
 * where curves cross them. A stroke halo did the same but overlapped the neighbouring glyphs.
 */
function LabelBackground({ id }: { id: string }) {
  return (
    <filter id={id} x="-0.04" y="-0.12" width="1.08" height="1.24">
      <feFlood style={{ floodColor: "var(--bg)" }} />
      <feMerge>
        <feMergeNode />
        <feMergeNode in="SourceGraphic" />
      </feMerge>
    </filter>
  );
}

function ChartGrid({ width: W }: { width: number }) {
  const y = (value: number) => PAD.top + ((100 - value) / 100) * (H - PAD.top - PAD.bottom);
  return (
    <>
      {[0, 25, 50, 75, 100].map((value) => (
        <g key={value}>
          <line x1={PAD.left} x2={W - PAD.right} y1={y(value)} y2={y(value)} stroke="var(--grid)" />
          <text x={PAD.left - 6} y={y(value) + 4} textAnchor="end" className="qaxis">
            {percent(value)}
          </text>
        </g>
      ))}
    </>
  );
}

/** The frame of a chart with nothing to draw yet, so an idle card keeps the look of the others. */
export function IdleChart({ note }: { note: string }) {
  const W = NARROW_W;
  return (
    <svg className="qchart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={note}>
      <ChartGrid width={W} />
      <text x={(PAD.left + W - PAD.right) / 2} y={(PAD.top + H - PAD.bottom) / 2} textAnchor="middle" className="qidle">
        {note}
      </text>
    </svg>
  );
}
