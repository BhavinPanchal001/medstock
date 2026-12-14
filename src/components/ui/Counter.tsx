import { useState } from 'react';
export function Picker({
  label,
  items,
  id,
  choose,
}: {
  label: string;
  items: { id: string; name: string; detail: string }[];
  id: string;
  choose: (id: string) => void;
}) {
  const [query, setQuery] = useState<string | null>(null);
  const selected = items.find((i) => i.id === id);
  const matches = items.filter((i) =>
    (i.name + ' ' + i.detail).toLowerCase().includes((query ?? '').trim().toLowerCase()),
  );
  function pick(value: string) {
    choose(value);
    setQuery(null);
  }
  return (
    <div
      className="relative min-w-0 flex-1"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setQuery(null);
      }}
    >
      <input
        type="search"
        className="counter-input w-full"
        placeholder={label}
        aria-label={label}
        value={query ?? selected?.name ?? ''}
        onFocus={(e) => {
          setQuery('');
          e.target.select();
        }}
        onClick={() => {
          if (query === null) setQuery('');
        }}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') setQuery(null);
          if (e.key === 'Enter' && matches.length) {
            e.preventDefault();
            pick(matches[0].id);
            e.currentTarget.blur();
          }
        }}
      />
      {query !== null && (
        <div className="absolute z-40 mt-1 max-h-48 w-full overflow-auto rounded-lg border border-slate-200 bg-white shadow-lg">
          {matches.slice(0, 60).map((i) => (
            <button
              key={i.id}
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pick(i.id)}
              className="block w-full px-3 py-2 text-left text-sm hover:bg-teal-50 focus:bg-teal-50"
            >
              {i.name}
              <small className="block text-slate-500">{i.detail}</small>
            </button>
          ))}
          {!matches.length && <p className="p-2 text-sm">No matches</p>}
        </div>
      )}
    </div>
  );
}
