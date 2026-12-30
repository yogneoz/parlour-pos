import { code39Bars } from "@/lib/barcode";

/** Pure SVG Code 39 barcode. Works offline and prints sharp. */
export function BarcodeSvg({
  value,
  height = 34,
  showText = true,
  className,
}: {
  value: string;
  height?: number;
  showText?: boolean;
  className?: string;
}) {
  const { bars, width, text } = code39Bars(value);
  const pad = 4;
  const totalHeight = height + (showText ? 13 : 4);
  return (
    <svg
      className={className}
      viewBox={`0 0 ${width + pad * 2} ${totalHeight}`}
      role="img"
      aria-label={`Barcode ${text}`}
      style={{ width: "100%", height: "auto", display: "block" }}
    >
      <rect x="0" y="0" width={width + pad * 2} height={totalHeight} fill="#ffffff" />
      {bars.map((bar, idx) => (
        <rect
          key={idx}
          x={bar.x + pad}
          y={2}
          width={bar.width}
          height={height}
          fill="#000000"
        />
      ))}
      {showText ? (
        <text
          x={(width + pad * 2) / 2}
          y={height + 11}
          textAnchor="middle"
          fontSize="8"
          fontFamily="ui-monospace, monospace"
          fill="#000000"
        >
          {text}
        </text>
      ) : null}
    </svg>
  );
}
