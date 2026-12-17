import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';

export type IllustrationName =
  | 'no-data'
  | 'no-filter-results'
  | 'all-clear'
  | 'error'
  | 'not-found'
  | 'no-chart-data'
  | 'upload';

export type IllustratedMessageSize = 'compact' | 'default' | 'large';

const SIZE_STYLES: Readonly<
  Record<
    IllustratedMessageSize,
    { container: string; graphic: string; title: string; description: string }
  >
> = {
  compact: {
    container: 'gap-2 px-4 py-6',
    graphic: 'h-20 w-[6.67rem]',
    title: 'text-sm font-semibold',
    description: 'text-xs',
  },
  default: {
    container: 'gap-2.5 px-6 py-10',
    graphic: 'h-28 w-[9.33rem]',
    title: 'text-base font-semibold',
    description: 'text-sm',
  },
  large: {
    container: 'gap-3 px-6 py-14',
    graphic: 'h-36 w-48',
    title: 'text-xl font-bold tracking-tight',
    description: 'text-sm',
  },
};

function IllustrationGraphic({ name, className }: { name: IllustrationName; className?: string }) {
  return (
    <svg
      viewBox="0 0 160 120"
      fill="none"
      aria-hidden="true"
      className={cn('shrink-0 select-none', className)}
    >
      {name === 'no-data' && (
        <>
          <ellipse cx="80" cy="70" rx="58" ry="38" fill="var(--selected)" opacity="0.65" />
          <circle cx="32" cy="40" r="3" fill="var(--service)" opacity="0.45" />
          <circle cx="132" cy="46" r="2.5" fill="var(--commission)" opacity="0.55" />
          <rect
            x="40"
            y="24"
            width="80"
            height="72"
            rx="10"
            fill="var(--surface)"
            stroke="var(--line)"
            strokeWidth="2"
          />
          <path
            d="M40 34C40 28.4772 44.4772 24 50 24H110C115.523 24 120 28.4772 120 34V40H40V34Z"
            fill="var(--surface-subtle)"
            stroke="var(--line)"
            strokeWidth="2"
          />
          <circle cx="51" cy="32" r="2" fill="var(--muted)" opacity="0.5" />
          <circle cx="59" cy="32" r="2" fill="var(--muted)" opacity="0.35" />
          <rect x="52" y="51" width="56" height="6" rx="3" fill="var(--ground)" />
          <rect x="52" y="65" width="42" height="6" rx="3" fill="var(--ground)" />
          <rect x="52" y="79" width="48" height="6" rx="3" fill="var(--ground)" />
          <circle
            cx="114"
            cy="84"
            r="14"
            fill="var(--selected)"
            stroke="var(--primary)"
            strokeWidth="2"
          />
          <path d="M108.5 84H119.5" stroke="var(--primary)" strokeWidth="2" strokeLinecap="round" />
        </>
      )}

      {name === 'no-filter-results' && (
        <>
          <ellipse cx="80" cy="70" rx="58" ry="38" fill="var(--selected)" opacity="0.65" />
          <rect
            x="38"
            y="26"
            width="72"
            height="66"
            rx="10"
            fill="var(--surface)"
            stroke="var(--line)"
            strokeWidth="2"
          />
          <rect x="50" y="40" width="46" height="6" rx="3" fill="var(--ground)" />
          <rect x="50" y="54" width="32" height="6" rx="3" fill="var(--ground)" />
          <rect x="50" y="68" width="38" height="6" rx="3" fill="var(--ground)" />
          <circle
            cx="104"
            cy="72"
            r="17"
            fill="var(--surface)"
            stroke="var(--service)"
            strokeWidth="2.5"
          />
          <circle cx="104" cy="72" r="11" fill="var(--selected)" opacity="0.7" />
          <path
            d="M116 84L128 96"
            stroke="var(--service)"
            strokeWidth="3.5"
            strokeLinecap="round"
          />
          <path
            d="M100 68L108 76M108 68L100 76"
            stroke="var(--commission)"
            strokeWidth="2"
            strokeLinecap="round"
          />
        </>
      )}

      {name === 'all-clear' && (
        <>
          <ellipse cx="80" cy="68" rx="56" ry="38" fill="var(--good-wash)" opacity="0.85" />
          <circle cx="34" cy="44" r="3" fill="var(--good)" opacity="0.45" />
          <circle cx="126" cy="40" r="2.5" fill="var(--good)" opacity="0.45" />
          <rect
            x="44"
            y="26"
            width="72"
            height="68"
            rx="14"
            fill="var(--surface)"
            stroke="var(--line)"
            strokeWidth="2"
          />
          <circle
            cx="80"
            cy="58"
            r="19"
            fill="var(--good-wash)"
            stroke="var(--good)"
            strokeWidth="2.5"
          />
          <path
            d="M71.5 58.5L77.5 64.5L89.5 51.5"
            stroke="var(--good)"
            strokeWidth="3"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <rect x="60" y="83" width="40" height="4" rx="2" fill="var(--ground)" />
        </>
      )}

      {name === 'error' && (
        <>
          <ellipse cx="80" cy="68" rx="56" ry="38" fill="var(--critical-wash)" opacity="0.85" />
          <rect
            x="38"
            y="30"
            width="84"
            height="62"
            rx="12"
            fill="var(--surface)"
            stroke="var(--line)"
            strokeWidth="2"
          />
          <path
            d="M80 42L96 70H64L80 42Z"
            fill="var(--critical-wash)"
            stroke="var(--critical)"
            strokeWidth="2.5"
            strokeLinejoin="round"
          />
          <path d="M80 52V60" stroke="var(--critical)" strokeWidth="2.5" strokeLinecap="round" />
          <circle cx="80" cy="65" r="1.5" fill="var(--critical)" />
          <rect x="56" y="78" width="48" height="4" rx="2" fill="var(--ground)" />
        </>
      )}

      {name === 'not-found' && (
        <>
          <ellipse cx="80" cy="68" rx="58" ry="38" fill="var(--selected)" opacity="0.65" />
          <rect
            x="44"
            y="24"
            width="72"
            height="72"
            rx="12"
            fill="var(--surface)"
            stroke="var(--line)"
            strokeWidth="2"
          />
          <circle
            cx="80"
            cy="56"
            r="18"
            fill="var(--selected)"
            stroke="var(--primary)"
            strokeWidth="2.2"
          />
          <path
            d="M74 51C74 47.6863 76.6863 45 80 45C83.3137 45 86 47.6863 86 51C86 53.6 84 55 81.5 56.5C80.3 57.2 80 58 80 59.5"
            stroke="var(--primary)"
            strokeWidth="2.5"
            strokeLinecap="round"
          />
          <circle cx="80" cy="64.5" r="1.75" fill="var(--commission)" />
          <rect x="58" y="82" width="44" height="4" rx="2" fill="var(--ground)" />
        </>
      )}

      {name === 'no-chart-data' && (
        <>
          <ellipse cx="80" cy="68" rx="58" ry="38" fill="var(--selected)" opacity="0.55" />
          <rect
            x="36"
            y="26"
            width="88"
            height="68"
            rx="10"
            fill="var(--surface)"
            stroke="var(--line)"
            strokeWidth="2"
          />
          <path d="M50 80H112" stroke="var(--line)" strokeWidth="2" strokeLinecap="round" />
          <path d="M50 40V80" stroke="var(--line)" strokeWidth="2" strokeLinecap="round" />
          <rect x="58" y="60" width="10" height="18" rx="3" fill="var(--ground)" />
          <rect x="74" y="50" width="10" height="28" rx="3" fill="var(--selected)" />
          <rect x="90" y="64" width="10" height="14" rx="3" fill="var(--ground)" />
          <path
            d="M54 54L79 44L104 52"
            stroke="var(--service)"
            strokeWidth="2"
            strokeDasharray="4 4"
            strokeLinecap="round"
          />
          <circle cx="79" cy="44" r="3" fill="var(--commission)" />
        </>
      )}

      {name === 'upload' && (
        <>
          <ellipse cx="80" cy="68" rx="58" ry="38" fill="var(--selected)" opacity="0.65" />
          <rect
            x="44"
            y="24"
            width="72"
            height="72"
            rx="10"
            fill="var(--surface)"
            stroke="var(--line)"
            strokeWidth="2"
          />
          <rect x="56" y="42" width="48" height="5" rx="2.5" fill="var(--ground)" />
          <rect x="56" y="54" width="36" height="5" rx="2.5" fill="var(--ground)" />
          <rect x="56" y="66" width="42" height="5" rx="2.5" fill="var(--ground)" />
          <circle
            cx="110"
            cy="78"
            r="16"
            fill="var(--selected)"
            stroke="var(--primary)"
            strokeWidth="2"
          />
          <path
            d="M110 84V72M110 72L105 77M110 72L115 77"
            stroke="var(--primary)"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      )}
    </svg>
  );
}

/** SAP Fiori-inspired illustrated empty, error, and fallback state component. */
export function IllustratedMessage({
  illustration = 'no-data',
  title,
  titleAs = 'p',
  description,
  descriptionRole,
  actions,
  children,
  size = 'default',
  className,
}: {
  illustration?: IllustrationName;
  title: ReactNode;
  titleAs?: 'h1' | 'h2' | 'p';
  description?: ReactNode;
  descriptionRole?: 'alert' | 'status';
  actions?: ReactNode;
  children?: ReactNode;
  size?: IllustratedMessageSize;
  className?: string;
}) {
  const styles = SIZE_STYLES[size];
  const Heading = titleAs;
  return (
    <div
      className={cn(
        'flex flex-col items-center justify-center text-center',
        styles.container,
        className,
      )}
    >
      <IllustrationGraphic name={illustration} className={styles.graphic} />
      <div className="grid justify-items-center gap-1">
        <Heading className={cn(titleAs === 'p' && styles.title, 'text-balance text-ink')}>
          {title}
        </Heading>
        {description && (
          <p
            role={descriptionRole}
            className={cn('max-w-sm text-balance text-muted', styles.description)}
          >
            {description}
          </p>
        )}
        {children && (
          <div className={cn('max-w-sm text-balance text-muted', styles.description)}>
            {children}
          </div>
        )}
      </div>
      {actions && (
        <div className="mt-2 flex flex-wrap items-center justify-center gap-2">{actions}</div>
      )}
    </div>
  );
}
