import type { ReactNode } from 'react';

/**
 * The small text format pages use: blank lines between paragraphs, "## " for a heading and "- "
 * for list items. Rendered as elements, never as HTML, so page text cannot run scripts.
 */
export function RichText({ body }: { body: string }) {
  const nodes: ReactNode[] = [];
  body.split(/\n{2,}/).forEach((chunk, index) => {
    const lines = chunk.split('\n').map((line) => line.trimEnd());
    if (lines.every((line) => line.startsWith('- '))) {
      nodes.push(
        <ul key={index} className="list-disc space-y-1 pl-6">
          {lines.map((line, item) => (
            <li key={item}>{line.slice(2)}</li>
          ))}
        </ul>,
      );
      return;
    }
    const [first, ...rest] = lines;
    if (first?.startsWith('## ')) {
      nodes.push(
        <h3 key={`${index}h`} className="pt-4 font-display text-xl font-bold">
          {first.slice(3)}
        </h3>,
      );
      if (rest.length > 0) {
        const list = rest.every((line) => line.startsWith('- '));
        nodes.push(
          list ? (
            <ul key={index} className="list-disc space-y-1 pl-6">
              {rest.map((line, item) => (
                <li key={item}>{line.slice(2)}</li>
              ))}
            </ul>
          ) : (
            <p key={index}>{rest.join(' ')}</p>
          ),
        );
      }
      return;
    }
    nodes.push(<p key={index}>{lines.join(' ')}</p>);
  });
  return <div className="space-y-4 text-lg leading-relaxed text-ink/90">{nodes}</div>;
}
