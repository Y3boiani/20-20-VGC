/** Small drawn Poké Balls for the theme switch: Premier Ball for day, Dusk Ball for night. */
export function BallIcon({ ball, size = 22 }: { ball: 'premier' | 'dusk'; size?: number }) {
  const premier = ball === 'premier';
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden className="shrink-0">
      <defs>
        <clipPath id={`top-${ball}`}><rect x="0" y="0" width="24" height="12" /></clipPath>
      </defs>
      <circle cx="12" cy="12" r="10.5" fill={premier ? '#ffffff' : '#1c1c1c'} />
      <g clipPath={`url(#top-${ball})`}>
        <circle cx="12" cy="12" r="10.5" fill={premier ? '#ffffff' : '#245c3a'} />
        {!premier && <>
          <path d="M4 8.5 L8 5 L9.5 9 Z" fill="#ff8f4a" />
          <path d="M20 8.5 L16 5 L14.5 9 Z" fill="#ff8f4a" />
          <path d="M9 2.2 L12 6 L15 2.2" fill="none" stroke="#141414" strokeWidth="1.6" />
        </>}
      </g>
      <rect x="1.5" y="11" width="21" height="2" fill={premier ? '#d8262e' : '#111111'} />
      <circle cx="12" cy="12" r="3.6" fill="#ffffff" stroke={premier ? '#d8262e' : '#111111'} strokeWidth="1.6" />
      <circle cx="12" cy="12" r="10.5" fill="none" stroke={premier ? '#c9ccd6' : '#0a0a0a'} strokeWidth="1" />
    </svg>
  );
}
