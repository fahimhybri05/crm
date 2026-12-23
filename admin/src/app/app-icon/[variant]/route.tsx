import { notFound } from 'next/navigation';
import { markImage } from '../mark';

const VARIANTS: Readonly<Record<string, { size: number; inset: number; rounded: boolean }>> = {
  '192': { size: 192, inset: 0, rounded: true },
  '512': { size: 512, inset: 0, rounded: true },
  // A maskable icon is cropped to a circle or squircle; the mark stays in the middle 80%.
  maskable: { size: 512, inset: 51, rounded: false },
};

export const dynamic = 'force-static';
export const dynamicParams = false;
export const generateStaticParams = () => Object.keys(VARIANTS).map((variant) => ({ variant }));

export async function GET(_request: Request, { params }: { params: Promise<{ variant: string }> }) {
  const { variant } = await params;
  const icon = Object.hasOwn(VARIANTS, variant) ? VARIANTS[variant] : undefined;
  if (!icon) notFound();
  return markImage(icon.size, icon.inset, icon.rounded);
}
