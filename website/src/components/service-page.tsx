import type { ReactNode } from 'react';

/** The frame of a page the website serves itself, outside the CMS: a title band, then the body. */
export function ServicePage({
  title,
  intro,
  children,
}: {
  title: string;
  intro: string | null;
  children: ReactNode;
}) {
  return (
    <>
      <div className="border-b border-line bg-paper">
        <div className="mx-auto max-w-6xl px-5 py-12">
          <h1 className="font-display text-4xl font-extrabold tracking-tight md:text-5xl">
            {title}
          </h1>
          {intro && (
            <p className="mt-4 max-w-2xl whitespace-pre-line text-lg text-muted">{intro}</p>
          )}
        </div>
      </div>
      <section className="mx-auto max-w-2xl px-5 py-12">{children}</section>
    </>
  );
}
