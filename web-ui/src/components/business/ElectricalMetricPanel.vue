<template>
  <div class="metric-panel">
    <span class="metric-label">{{ label }}</span>
    <div class="chart-frame" :class="{ 'with-axes': showAxes }">
      <div v-if="showAxes" class="axis-y" aria-hidden="true">
        <span v-for="(label, index) in axisData.yLabels" :key="`${index}-${label}`">{{ label }}</span>
      </div>
      <div class="sparkline" :style="{ color }">
        <svg v-if="points.length" viewBox="0 0 300 72" preserveAspectRatio="none" role="img" :aria-label="trendLabel">
          <title>{{ trendLabel }}</title>
          <line class="grid-line" x1="0" y1="18" x2="300" y2="18" />
          <line class="grid-line" x1="0" y1="54" x2="300" y2="54" />
          <template v-if="showAxes">
            <line class="axis-line" x1="0" y1="4" x2="0" y2="68" />
            <line class="axis-line" x1="0" y1="68" x2="300" y2="68" />
          </template>
          <path class="trend-area" :d="paths.area" />
          <path class="trend-line" :d="paths.line" />
          <circle class="trend-end" :cx="paths.endX" :cy="paths.endY" r="3" />
        </svg>
        <span v-else class="trend-empty">{{ emptyText }}</span>
      </div>
      <div v-if="showAxes" class="axis-x" aria-hidden="true">
        <span v-for="(label, index) in axisData.xLabels" :key="`${index}-${label}`">{{ label }}</span>
      </div>
    </div>
    <div class="metric-reading" :class="{ missing: value === undefined }">
      <strong>{{ formattedValue }}</strong>
      <span v-if="value !== undefined && unit">{{ unit }}</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { i18n } from '@/i18n'
import type { ChartPoint } from '@/utils/chartTheme'
import { buildSparklinePaths } from '@/utils/electricalTrend'

const props = defineProps<{
  label: string
  value?: number
  unit?: string
  points: ChartPoint[]
  color: string
  emptyText: string
  trendLabel: string
  showAxes?: boolean
}>()

const paths = computed(() => buildSparklinePaths(props.points))
function formatAxisValue(value: number): string {
  if (!Number.isFinite(value)) return '—'
  if (value === 0) return '0'
  const absolute = Math.abs(value)
  if (absolute >= 1e6 || absolute < 1e-3) return value.toExponential(2)
  return String(Number(value.toPrecision(3)))
}
function formatAxisTime(time: number): string {
  const date = new Date(time)
  if (Number.isNaN(date.getTime())) return '—'
  return new Intl.DateTimeFormat(i18n.global.locale.value === 'zh' ? 'zh-CN' : 'en-US', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false
  }).format(date)
}
const axisData = computed(() => {
  const valid = props.points.filter((point) => Number.isFinite(point.time) && Number.isFinite(point.value))
  if (!valid.length) return { yLabels: [] as string[], xLabels: [] as string[] }
  const values = valid.map((point) => point.value)
  const min = Math.min(...values)
  const max = Math.max(...values)
  const middleIndex = Math.floor((valid.length - 1) / 2)
  return {
    yLabels: [formatAxisValue(max), formatAxisValue((min + max) / 2), formatAxisValue(min)],
    xLabels: [formatAxisTime(valid[0].time), formatAxisTime(valid[middleIndex].time), formatAxisTime(valid[valid.length - 1].time)]
  }
})
const formattedValue = computed(() => {
  const value = props.value
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—'
  if (value === 0) return '0'
  const absolute = Math.abs(value)
  if (absolute >= 1e6 || absolute < 1e-3) return value.toExponential(3)
  return String(Number(value.toPrecision(6)))
})
</script>

<style scoped>
.metric-panel {
  display: grid;
  gap: 4px;
  min-width: 0;
}

.metric-label {
  color: var(--text-3);
  font-size: var(--fs-caption);
}

.sparkline {
  align-items: center;
  background: var(--surface-2);
  border-radius: var(--radius-sm);
  display: flex;
  height: 58px;
  justify-content: center;
  overflow: hidden;
}

.chart-frame {
  min-width: 0;
}

.chart-frame.with-axes {
  column-gap: 8px;
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  grid-template-rows: auto auto;
  row-gap: 4px;
}

.with-axes .sparkline {
  grid-column: 2;
  grid-row: 1;
}

.axis-y {
  color: var(--text-3);
  display: flex;
  flex-direction: column;
  font-size: var(--fs-caption);
  font-variant-numeric: tabular-nums;
  grid-column: 1;
  grid-row: 1;
  justify-content: space-between;
  line-height: 1;
  padding: 1px 0;
  text-align: right;
  white-space: nowrap;
}

.axis-x {
  color: var(--text-3);
  display: flex;
  font-size: var(--fs-caption);
  font-variant-numeric: tabular-nums;
  grid-column: 2;
  grid-row: 2;
  justify-content: space-between;
  line-height: 1;
  white-space: nowrap;
}

.sparkline svg {
  display: block;
  height: 58px;
  overflow: visible;
  width: 100%;
}

.grid-line {
  stroke: var(--border);
  stroke-width: 1;
  vector-effect: non-scaling-stroke;
}

.axis-line {
  stroke: var(--text-3);
  stroke-width: 1;
  vector-effect: non-scaling-stroke;
}

.trend-area {
  fill: currentColor;
  opacity: .08;
}

.trend-line {
  fill: none;
  stroke: currentColor;
  stroke-linecap: round;
  stroke-linejoin: round;
  stroke-width: 1.8;
  vector-effect: non-scaling-stroke;
}

.trend-end {
  fill: currentColor;
  stroke: var(--surface-2);
  stroke-width: 1.5;
  vector-effect: non-scaling-stroke;
}

.trend-empty {
  color: var(--text-3);
  font-size: var(--fs-caption);
}

.metric-reading {
  align-items: baseline;
  color: var(--text-1);
  display: flex;
  flex-wrap: wrap;
  font-variant-numeric: tabular-nums;
  gap: 5px;
  min-height: 28px;
}

.metric-reading strong {
  font-size: var(--fs-title-lg);
  font-weight: var(--fw-semibold);
  line-height: 1.35;
  overflow-wrap: anywhere;
}

.metric-reading span {
  color: var(--text-3);
  font-size: var(--fs-caption);
}

.metric-reading.missing strong {
  color: var(--text-3);
}
</style>
