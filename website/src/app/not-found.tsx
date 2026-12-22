import Link from 'next/link';

export default function NotFound() {
  return (
    <div className="mx-auto max-w-6xl px-5 py-24">
      <h1 className="font-display text-4xl font-extrabold tracking-tight">This page is not here</h1>
      <p className="mt-3 text-lg text-muted">It may have moved, or it is not published yet.</p>
      <Link href="/" className="btn mt-8">
        Go to the home page
      </Link>
    </div>
  );
}
