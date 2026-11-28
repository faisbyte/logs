// The team log as text: exactly what an agent gets, with nothing in a summary turned into a link, image or HTML.

const words = (text: string) => text.split(/\s+/).filter(Boolean).length;

export function TeamLogText({ markdown }: { markdown: string }) {
  const n = words(markdown);
  // English text runs about 1.3 tokens a word; rounded, because it is only a guide.
  const tokens = Math.round((n * 1.3) / 100) * 100;
  return (
    <div>
      <p className="text-fg-subtle font-mono text-xs">{`${n.toLocaleString('en-US')} words, about ${tokens.toLocaleString('en-US')} tokens.`}</p>
      <pre className="border-line bg-bg-elev mt-2 overflow-x-auto rounded-lg border p-4 font-mono text-xs leading-relaxed whitespace-pre-wrap break-words">{markdown}</pre>
    </div>
  );
}
