import { useState } from 'react';
import { Ban, MapPin } from 'lucide-react';
import { Card } from '@/components/ui/Primitives';
import type { BatchLocation, Rack } from '@/types/pharmacy';
import { cn } from '@/utils/formatters';

interface VisualRackMapProps {
  racks: Rack[];
  locations: BatchLocation[];
  highlightedSections: Set<string>;
  selectedSectionCode: string | null;
  onSelectSection: (code: string) => void;
}

export function VisualRackMap({
  racks,
  locations,
  highlightedSections,
  selectedSectionCode,
  onSelectSection,
}: VisualRackMapProps) {
  const highlightedSection = selectedSectionCode ?? [...highlightedSections][0];
  const [rackOverride, setRackOverride] = useState<{ section?: string; rackCode: string } | null>(null);
  const highlightedRack = racks.find((rack) => highlightedSection?.startsWith(`${rack.code}-`));
  const mobileRackCode = rackOverride && rackOverride.section === highlightedSection ? rackOverride.rackCode : highlightedRack?.code;

  const sectionUnits = new Map<string, number>();
  for (const loc of locations) {
    if (loc.quantityBaseUnits > 0) {
      sectionUnits.set(
        loc.sectionCode,
        (sectionUnits.get(loc.sectionCode) ?? 0) + loc.quantityBaseUnits,
      );
    }
  }

  const renderRackCard = (rack: Rack) => (
    <Card key={rack.code} className="p-3.5 space-y-3">
      <div className="flex items-center gap-2.5">
        <div className="w-8 h-8 rounded-lg bg-[#0F766E] text-white font-bold text-sm flex items-center justify-center shrink-0">
          {rack.code}
        </div>
        <div className="min-w-0">
          <div className="text-sm font-bold text-[#172B36] truncate">{rack.name}</div>
          {rack.description && (
            <div className="text-[11px] text-[#64748B] truncate">{rack.description}</div>
          )}
        </div>
      </div>

      <div className="space-y-1.5 overflow-x-auto">
        {Array.from({ length: rack.shelves }, (_, sIdx) => {
          const shelf = sIdx + 1;
          return (
            <div key={shelf} className="flex items-center gap-1.5">
              <span className="w-6 text-[11px] font-bold text-[#64748B] shrink-0">
                S{shelf}
              </span>
              <div className="flex-1 grid gap-1.5" style={{ gridTemplateColumns: `repeat(${rack.sectionsPerShelf}, minmax(3.5rem, 1fr))` }}>
                {Array.from({ length: rack.sectionsPerShelf }, (_, secIdx) => {
                  const sec = secIdx + 1;
                  const code = `${rack.code}-${shelf.toString().padStart(2, '0')}-${sec
                    .toString()
                    .padStart(2, '0')}`;
                  const units = sectionUnits.get(code) ?? 0;
                  const isHighlighted = highlightedSections.has(code);
                  const isSelected = selectedSectionCode === code;
                  const isQuarantine = code === 'C-02-01';

                  return (
                    <button
                      key={code}
                      type="button"
                      onClick={() => onSelectSection(code)}
                      className={cn(
                        'min-h-[54px] px-1.5 py-1.5 rounded-lg border text-center flex flex-col items-center justify-center transition-all cursor-pointer',
                        isHighlighted
                          ? 'bg-[#CCFBF1] border-[#0F766E] border-2 text-[#0F766E] shadow-xs'
                          : isSelected
                            ? 'bg-[#F0F9FF] border-[#0369A1] border-2 text-[#0369A1]'
                            : isQuarantine
                              ? 'bg-[#FEF2F2] border-[#DC2626]/40 text-[#DC2626]'
                              : 'bg-[#F8FAFC] border-[#E2E8F0] hover:border-[#0F766E]/40 text-[#172B36]',
                      )}
                    >
                      <div className="flex items-center gap-0.5 text-[11px] font-bold leading-tight whitespace-nowrap">
                        {isHighlighted && <MapPin className="w-3 h-3 shrink-0" />}
                        {!isHighlighted && isQuarantine && <Ban className="w-3 h-3 shrink-0" />}
                        <span>{code}</span>
                      </div>
                      <span
                        className={cn(
                          'text-[10px] mt-0.5 font-semibold',
                          isHighlighted ? 'text-[#0F766E]' : 'text-[#64748B]',
                        )}
                      >
                        {isHighlighted ? `HERE • ${units}u` : units > 0 ? `${units} u` : 'Empty'}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </Card>
  );

  const mobileRack = racks.find((r) => r.code === mobileRackCode) ?? racks[0];

  return (
    <div>
      {/* Mobile Rack Selector */}
      <div className="md:hidden space-y-3">
        <div className="flex gap-2 overflow-x-auto pb-1">
          {racks.map((rack) => {
            const hasMatch = [...highlightedSections].some((c) =>
              c.startsWith(`${rack.code}-`),
            );
            const active = rack.code === mobileRack?.code;
            return (
              <button
                key={rack.code}
                type="button"
                onClick={() => setRackOverride({ section: highlightedSection, rackCode: rack.code })}
                className={cn(
                  'px-3 py-2 rounded-lg border text-xs font-bold inline-flex items-center gap-1.5 shrink-0 cursor-pointer',
                  active
                    ? 'bg-[#CCFBF1] border-[#0F766E] text-[#0F766E]'
                    : 'bg-white border-[#E2E8F0] text-[#172B36]',
                )}
              >
                <span>Rack {rack.code}</span>
                {hasMatch && <MapPin className="w-3.5 h-3.5 text-[#0F766E]" />}
              </button>
            );
          })}
        </div>
        {mobileRack && renderRackCard(mobileRack)}
      </div>

      {/* Tablet & Desktop Multi-Rack Grid */}
      <div
        className={cn(
          'hidden md:grid gap-3.5',
          racks.length === 1
            ? 'grid-cols-1'
            : racks.length === 2
              ? 'md:grid-cols-2'
              : 'md:grid-cols-2 xl:grid-cols-3',
        )}
      >
        {racks.map(renderRackCard)}
      </div>
    </div>
  );
}
