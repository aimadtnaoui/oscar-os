import { MapPin } from "lucide-react";

// SVG geometry stays fixed across ticks. Only the seconds marker rotates.
const markers = Array.from({ length: 120 }, (_, i) => (
  <path
    key={i}
    transform={`rotate(${i * 3})`}
    d={i % 10 === 0 ? "M0 -179v16" : i % 2 === 0 ? "M0 -179v9" : "M0 -179v4"}
    strokeWidth={i % 10 === 0 ? 2.3 : 1}
    strokeOpacity={i % 10 === 0 ? 1 : i % 2 === 0 ? 0.73 : 0.4}
  />
));

export function Dial({ time, seconds }: { time: string; seconds: number }) {
  return (
    <div className="dial">
      <svg viewBox="-240 -240 480 480" fill="none" aria-hidden>
        <defs>
          <linearGradient id="brass" x2="1" y2=".65">
            <stop stopColor="#73521b" />
            <stop offset=".28" stopColor="#ffe6a1" />
            <stop offset=".52" stopColor="#bb8633" />
            <stop offset=".83" stopColor="#fce297" />
            <stop offset="1" stopColor="#886334" />
          </linearGradient>
          <radialGradient id="light">
            <stop stopColor="#ffdf83" />
            <stop offset=".18" stopColor="#ffb438" stopOpacity=".54" />
            <stop offset="1" stopColor="#ff9f00" stopOpacity="0" />
          </radialGradient>
          <path id="spark" d="M0 -11Q1 -1 8 0Q1 1 0 11Q-1 1 -8 0Q-1 -1 0 -11" />
        </defs>
        <g stroke="url(#brass)">
          <circle r="222" opacity=".35" strokeWidth=".7" />
          <circle r="210" opacity=".6" strokeDasharray="1 6" />
          <circle r="193" strokeWidth="1.2" />
          <circle r="187" opacity=".5" strokeWidth=".7" />
          <circle r="155" opacity=".4" strokeWidth=".6" />
        </g>
        <g stroke="#e5bd67">{markers}</g>
        <g fill="#f5d785">
          {[0, 90, 180, 270].map((angle) => (
            <use
              key={angle}
              href="#spark"
              transform={`rotate(${angle}) translate(0 -222)`}
            />
          ))}
          {[45, 135, 225, 315].map((angle) => (
            <circle
              key={angle}
              cy="-222"
              r="2"
              transform={`rotate(${angle})`}
            />
          ))}
          <use href="#spark" transform="translate(0 108) scale(.6)" />
        </g>
        <g transform={`rotate(${seconds * 6})`}>
          <circle cy="-193" r="27" fill="url(#light)" />
          <circle cy="-193" r="4.4" fill="#fff4c4" stroke="#ffcd59" />
        </g>
      </svg>
      <div className="dial-content">
        <svg
          className="compass"
          viewBox="-24 -24 48 48"
          fill="url(#brass)"
          aria-hidden
        >
          <path d="M0 -24 4 -4 19 0 4 4 0 24 -4 4 -19 0 -4 -4Z" />
          <path d="M-13 -13 0 -3 13 -13 3 0 13 13 0 3 -13 13 -3 0Z" />
          <circle r="13" fill="none" stroke="#d4af37" strokeWidth=".7" />
        </svg>
        <time dateTime={time} dir="ltr">
          {time}
        </time>
        <span>
          <MapPin aria-hidden />
          الدار البيضاء
        </span>
      </div>
    </div>
  );
}
