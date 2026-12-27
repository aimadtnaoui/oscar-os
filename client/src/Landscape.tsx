// Interleaved contours taper into the horizon at different rates.
const contours = Array.from({ length: 54 }, (_, i) => {
  const t = i / 54;
  return (
    <path
      key={i}
      opacity={(1 - t) ** 2}
      d={`M-10 ${42 + 300 * t}
    C275 ${20 + 340 * t} 350 ${330 - 132 * t} 745 ${183 + 130 * t}
    S1195 ${-12 + 350 * t} 1450 ${116 - 95 * t}`}
    />
  );
});

export function Landscape() {
  return (
    <svg
      className="landscape"
      viewBox="0 0 1440 350"
      preserveAspectRatio="none"
      fill="none"
      aria-hidden
    >
      <defs>
        <linearGradient id="sand">
          <stop stopColor="#dca744" stopOpacity=".72" />
          <stop offset=".32" stopColor="#985a17" stopOpacity=".32" />
          <stop offset=".7" stopColor="#bd8436" stopOpacity=".56" />
          <stop offset="1" stopColor="#ffdd81" />
        </linearGradient>
      </defs>
      <g stroke="url(#sand)" strokeWidth=".75">
        {contours}
        <g transform="translate(1440 72) scale(-1 .8)" opacity=".7">
          {contours}
        </g>
      </g>
    </svg>
  );
}
