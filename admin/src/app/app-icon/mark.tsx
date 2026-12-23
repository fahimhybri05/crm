import { ImageResponse } from 'next/og';

/**
 * The product's mark (src/app/icon.svg) as a PNG: the service line runs through, the commission
 * line has a gap to close. `inset` keeps the mark inside the safe zone of a maskable icon;
 * `rounded` is off where the platform crops the icon itself.
 */
export function markImage(size: number, inset: number, rounded: boolean): ImageResponse {
  const mark = size - inset * 2;
  return new ImageResponse(
    <div
      style={{
        width: '100%',
        height: '100%',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: '#14233a',
        borderRadius: rounded ? size * 0.22 : 0,
      }}
    >
      <svg width={mark} height={mark} viewBox="0 0 32 32">
        <path d="M7 12h18" stroke="#6aabf1" strokeWidth="4" strokeLinecap="round" />
        <path d="M7 20h7M20 20h5" stroke="#f47230" strokeWidth="4" strokeLinecap="round" />
      </svg>
    </div>,
    { width: size, height: size },
  );
}
