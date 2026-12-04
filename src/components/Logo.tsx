/**
 * The 20/20 mark: spectacles whose lenses are capture balls (20/20 vision, two slots in doubles).
 * The frame takes the theme's ink colour, so it reads on both the day and the night theme.
 */
export function Logo({ size = 32, className = '' }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 4 64 56" className={className} aria-hidden>
      <path d="M5 34 A13 13 0 0 1 31 34 Z" fill="#e3350d" />
      <path d="M5 34 A13 13 0 0 0 31 34 Z" fill="#fff" />
      <path d="M33 34 A13 13 0 0 1 59 34 Z" fill="#e3350d" />
      <path d="M33 34 A13 13 0 0 0 59 34 Z" fill="#fff" />
      <g fill="none" stroke="var(--color-ink)" strokeWidth={4} strokeLinecap="round">
        <circle cx="18" cy="34" r="13" />
        <circle cx="46" cy="34" r="13" />
        <path d="M5 34 H31 M33 34 H59" />
        <path d="M28 24 Q32 19 36 24" />
      </g>
      <g fill="#fff" stroke="var(--color-ink)" strokeWidth={3}>
        <circle cx="18" cy="34" r="4.5" />
        <circle cx="46" cy="34" r="4.5" />
      </g>
    </svg>
  );
}
