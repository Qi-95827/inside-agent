import { Box } from '@mui/material';

/**
 * 架构图谱共享 SVG 视觉原语（Google Material 3 浅色高对比语义色板）。
 */

export const TONES = {
  blue: {
    accent: 'var(--wb-primary)',
    soft: 'var(--wb-primary-softer)',
    border: 'var(--wb-primary-border)',
    text: 'var(--wb-primary-deep)'
  },
  green: {
    accent: 'var(--wb-success-accent)',
    soft: 'var(--wb-success-bg)',
    border: 'var(--wb-success-border)',
    text: 'var(--wb-success-fg)'
  },
  amber: {
    accent: 'var(--wb-warning-deep)',
    soft: 'var(--wb-warning-bg)',
    border: 'var(--wb-warning-border)',
    text: 'var(--wb-warning-fg)'
  },
  purple: {
    accent: 'var(--wb-purple-accent)',
    soft: 'var(--wb-purple-bg)',
    border: 'var(--wb-purple-border)',
    text: 'var(--wb-purple-fg)'
  },
  red: {
    accent: 'var(--wb-error-accent)',
    soft: 'var(--wb-error-bg)',
    border: 'var(--wb-error-border)',
    text: 'var(--wb-error-deep)'
  }
};

export function DiagramDefs({ idPrefix }) {
  return (
    <defs>
      <pattern id={`${idPrefix}-grid`} width="20" height="20" patternUnits="userSpaceOnUse">
        <circle cx="2" cy="2" r="1" fill="var(--wb-grid-dot)" />
      </pattern>
      <filter id={`${idPrefix}-shadow`} x="-8%" y="-10%" width="116%" height="128%">
        <feDropShadow
          dx="0"
          dy="2"
          stdDeviation="3"
          floodColor="var(--wb-diagram-shadow)"
          floodOpacity="0.06"
        />
      </filter>
      <filter id={`${idPrefix}-glow`} x="-10%" y="-14%" width="120%" height="136%">
        <feDropShadow
          dx="0"
          dy="3"
          stdDeviation="5"
          floodColor="var(--wb-primary)"
          floodOpacity="0.18"
        />
      </filter>
      <marker
        id={`${idPrefix}-arrow`}
        viewBox="0 0 10 10"
        refX="8.5"
        refY="5"
        markerWidth="6.5"
        markerHeight="6.5"
        orient="auto-start-reverse"
      >
        <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="var(--wb-text-secondary)" />
      </marker>
      <marker
        id={`${idPrefix}-arrow-green`}
        viewBox="0 0 10 10"
        refX="8.5"
        refY="5"
        markerWidth="6.5"
        markerHeight="6.5"
        orient="auto-start-reverse"
      >
        <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="var(--wb-success-accent)" />
      </marker>
      <marker
        id={`${idPrefix}-arrow-red`}
        viewBox="0 0 10 10"
        refX="8.5"
        refY="5"
        markerWidth="6.5"
        markerHeight="6.5"
        orient="auto-start-reverse"
      >
        <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="var(--wb-error-accent)" />
      </marker>
      <marker
        id={`${idPrefix}-arrow-blue`}
        viewBox="0 0 10 10"
        refX="8.5"
        refY="5"
        markerWidth="6.5"
        markerHeight="6.5"
        orient="auto-start-reverse"
      >
        <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="var(--wb-primary)" />
      </marker>
    </defs>
  );
}

export function ZoneBox({
  x,
  y,
  width,
  height,
  label,
  color = 'var(--wb-text-disabled)',
  fill = 'color-mix(in srgb, var(--wb-surface) 55%, transparent)'
}) {
  return (
    <g>
      <rect
        x={x}
        y={y}
        width={width}
        height={height}
        rx="16"
        fill={fill}
        stroke={color}
        strokeWidth="1.25"
        strokeDasharray="5 4"
      />
      {label && (
        <text
          x={x + 14}
          y={y + 20}
          fontSize="11"
          fontWeight="600"
          fill="var(--wb-text-secondary)"
          letterSpacing="0.02em"
        >
          {label}
        </text>
      )}
    </g>
  );
}

export function FlowPath({
  idPrefix,
  d,
  variant = 'default',
  dashed = false,
  label,
  labelX,
  labelY
}) {
  const color =
    variant === 'green'
      ? 'var(--wb-success-accent)'
      : variant === 'red'
        ? 'var(--wb-error-accent)'
        : variant === 'blue'
          ? 'var(--wb-primary)'
          : 'var(--wb-text-secondary)';
  const marker =
    variant === 'green'
      ? `url(#${idPrefix}-arrow-green)`
      : variant === 'red'
        ? `url(#${idPrefix}-arrow-red)`
        : variant === 'blue'
          ? `url(#${idPrefix}-arrow-blue)`
          : `url(#${idPrefix}-arrow)`;
  const labelWidth = label ? Math.max(46, label.length * 7.2 + 16) : 48;
  return (
    <g>
      <path
        d={d}
        fill="none"
        stroke={color}
        strokeWidth="1.65"
        strokeDasharray={dashed ? '4 3' : undefined}
        markerEnd={marker}
      />
      {label && labelX != null && labelY != null && (
        <g transform={`translate(${labelX}, ${labelY})`}>
          <rect
            x={-labelWidth / 2}
            y={-10}
            width={labelWidth}
            height={18}
            rx={9}
            fill={
              variant === 'red'
                ? 'var(--wb-error-bg)'
                : variant === 'green'
                  ? 'var(--wb-success-bg)'
                  : 'var(--wb-surface)'
            }
            stroke={
              variant === 'red'
                ? 'var(--wb-error-border)'
                : variant === 'green'
                  ? 'var(--wb-success-border)'
                  : 'var(--wb-outline-strong)'
            }
            strokeWidth="1"
          />
          <text x="0" y="3" textAnchor="middle" fontSize="10" fontWeight="700" fill={color}>
            {label}
          </text>
        </g>
      )}
    </g>
  );
}

export function DiagramNode({
  idPrefix,
  id,
  x,
  y,
  width,
  height,
  title,
  subtitle,
  badge,
  tone = 'blue',
  drillable = false,
  selected,
  onSelect
}) {
  const palette = TONES[tone] ?? TONES.blue;
  const centerX = x + width / 2;
  const hasSubtitle = Boolean(subtitle);
  const titleY = hasSubtitle ? y + height / 2 - 4 : y + height / 2 + 4;

  return (
    <g
      role="button"
      tabIndex={0}
      aria-label={title}
      aria-pressed={selected}
      onClick={() => onSelect?.(id)}
      onKeyDown={event => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onSelect?.(id);
        }
      }}
      style={{ cursor: 'pointer', outline: 'none' }}
    >
      <rect
        x={x}
        y={y}
        width={width}
        height={height}
        rx="13"
        fill={selected ? palette.soft : 'var(--wb-surface)'}
        stroke={selected ? palette.accent : 'var(--wb-outline-strong)'}
        strokeWidth={selected ? 2 : 1.2}
        filter={selected ? `url(#${idPrefix}-glow)` : `url(#${idPrefix}-shadow)`}
      />
      <rect
        x={x + 12}
        y={y + 1.5}
        width={Math.max(24, width - 24)}
        height="3.2"
        rx="1.6"
        fill={palette.accent}
        opacity={selected ? 1 : 0.72}
      />
      {badge && (
        <g transform={`translate(${x + 10}, ${y + 12})`}>
          <rect
            x="0"
            y="0"
            width={Math.max(24, badge.length * 7 + 10)}
            height="16"
            rx="8"
            fill={palette.soft}
          />
          <text
            x={Math.max(24, badge.length * 7 + 10) / 2}
            y="11.5"
            textAnchor="middle"
            fontSize="9.5"
            fontWeight="700"
            fill={palette.text}
          >
            {badge}
          </text>
        </g>
      )}
      {drillable && (
        <g transform={`translate(${x + width - 24}, ${y + 11})`}>
          <rect x="0" y="0" width="16" height="16" rx="8" fill={palette.soft} />
          <text
            x="8"
            y="11.5"
            textAnchor="middle"
            fontSize="10"
            fontWeight="700"
            fill={palette.text}
          >
            ↗
          </text>
        </g>
      )}
      <text
        x={badge && width < 175 ? x + width / 2 + 8 : centerX}
        y={titleY}
        textAnchor="middle"
        fontSize="12.5"
        fontWeight="600"
        fill="var(--wb-text-strong)"
      >
        {title}
      </text>
      {hasSubtitle && (
        <text
          x={centerX}
          y={y + height / 2 + 15}
          textAnchor="middle"
          fontSize="10.5"
          fill="var(--wb-text-secondary)"
        >
          {subtitle}
        </text>
      )}
    </g>
  );
}

export function SvgFrame({ idPrefix, viewBox = '0 0 960 360', ariaLabel, children }) {
  return (
    <Box
      sx={{
        width: '100%',
        overflowX: 'auto',
        borderRadius: 3.5,
        border: '1px solid var(--wb-outline)',
        bgcolor: 'var(--wb-surface-subtle)'
      }}
    >
      <svg
        viewBox={viewBox}
        role="img"
        aria-label={ariaLabel}
        style={{
          display: 'block',
          width: '100%',
          minWidth: 740,
          height: 'auto',
          fontFamily: "'Inter', 'Noto Sans SC', -apple-system, BlinkMacSystemFont, sans-serif"
        }}
      >
        <DiagramDefs idPrefix={idPrefix} />
        <rect x="0" y="0" width="100%" height="100%" fill={`url(#${idPrefix}-grid)`} />
        {children}
      </svg>
    </Box>
  );
}
