export function Sparkline({
  data,
  isUp,
  width = 86,
  height = 26,
}: {
  data: number[];
  isUp: boolean;
  width?: number;
  height?: number;
}) {
  if (!data || data.length < 2) {
    return <div style={{ width, height }} className="opacity-30" />;
  }

  const min = Math.min(...data);
  const max = Math.max(...data);
  const range = max - min || 1;
  const padY = 2;

  const points = data
    .map((val, idx) => {
      const x = (idx / (data.length - 1)) * width;
      const y = padY + ((max - val) / range) * (height - padY * 2);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  const stroke = isUp ? 'var(--color-up)' : 'var(--color-down)';
  const fillPath = `M 0,${height} L ${points.replace(/ /g, ' L ')} L ${width},${height} Z`;

  return (
    <svg width={width} height={height} className="overflow-visible block">
      <path d={fillPath} fill={stroke} fillOpacity="0.1" />
      <polyline fill="none" stroke={stroke} strokeWidth="1.5" strokeLinejoin="round" points={points} />
    </svg>
  );
}
