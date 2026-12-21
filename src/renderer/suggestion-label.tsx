import type { ReactNode } from 'react';

export function suggestionLabel(label: string, query: string): ReactNode {
  if (!query) return label;
  const start = label.toLowerCase().indexOf(query.toLowerCase());
  if (start < 0) return label;
  const end = start + query.length;
  return <>{label.slice(0, start)}<strong>{label.slice(start, end)}</strong>{label.slice(end)}</>;
}
