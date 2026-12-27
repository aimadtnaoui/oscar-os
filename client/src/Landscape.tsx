const ticks = Array.from({ length: 91 }, (_, i) => (
  <path
    key={i}
    transform={`rotate(${i * 2 - 90})`}
    d={i % 15 === 0 ? "M0 -235v11" : "M0 -232v4"}
    strokeOpacity={i % 15 === 0 ? 0.95 : 0.38}
  />
));

export function Landscape() {
  return (
    <div className="landscape" aria-hidden>
      <svg viewBox="0 0 800 800" fill="none">
        <defs>
          <linearGradient id="brass" x2="0" y2="1">
            <stop stopColor="#f0cf85" />
            <stop offset=".55" stopColor="#e6bd74" stopOpacity=".62" />
            <stop offset="1" stopColor="#edc379" stopOpacity="0" />
          </linearGradient>
        </defs>
        <g transform="translate(426 384)" stroke="#d9b16b">
          <path
            stroke="url(#brass)"
            strokeWidth=".85"
            d="M-220 0a220 220 0 0 1 440 0"
          />
          <path
            stroke="url(#brass)"
            strokeDasharray="1 6"
            d="M-204 0a204 204 0 0 1 408 0"
          />
          <g className="ticks" strokeWidth=".86">
            {ticks}
          </g>
          <path d="M0 -312v226" strokeWidth=".8" opacity=".65" />
          <circle cy="-312" r="2" fill="#f8dc93" />
          <circle cy="-220" r="18" fill="#151410" strokeWidth=".75" />
          <path
            d="M0 -260 3 -223 24 -220 3 -217 0 -180 -3 -217 -24 -220 -3 -223Z"
            fill="#ffe2a2"
            stroke="none"
          />
          <path
            d="M-10 -230 0 -223 10 -230 3 -220 10 -210 0 -217 -10 -210 -3 -220Z"
            fill="#e6bf7e"
            stroke="none"
          />
          {[-60, -30, 30, 60].map((a) => (
            <circle
              key={a}
              transform={`rotate(${a})`}
              cy="-220"
              r="2.4"
              fill="#e2be79"
            />
          ))}
        </g>
      </svg>
    </div>
  );
}
