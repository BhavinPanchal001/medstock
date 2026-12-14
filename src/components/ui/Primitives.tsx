import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, MoreVertical, X } from 'lucide-react';
import { cn } from '@/utils/formatters';

type ButtonVariant = 'primary' | 'secondary' | 'outline' | 'danger' | 'ghost';

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: 'sm' | 'md' | 'lg';
}

export function Button({
  variant = 'primary',
  size = 'md',
  className,
  children,
  ...props
}: ButtonProps) {
  const variants: Record<ButtonVariant, string> = {
    primary: 'bg-[#0F766E] text-white hover:bg-[#0D655E] shadow-xs',
    secondary: 'bg-[#CCFBF1] text-[#0F766E] hover:bg-[#99F6E4]',
    outline: 'bg-white text-[#172B36] border border-[#E2E8F0] hover:bg-[#F8FAFC]',
    danger: 'bg-[#DC2626] text-white hover:bg-[#B91C1C]',
    ghost: 'bg-transparent text-[#64748B] hover:bg-[#F1F5F9] hover:text-[#172B36]',
  };
  const sizes = {
    sm: 'min-h-[40px] sm:min-h-0 sm:h-9 px-3 text-xs sm:text-xs rounded-lg',
    md: 'min-h-[44px] sm:min-h-0 sm:h-10 px-4 text-sm rounded-lg',
    lg: 'min-h-[48px] h-12 px-5 text-base rounded-xl',
  };
  return (
    <button
      className={cn(
        'inline-flex items-center justify-center gap-2 font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0F766E] disabled:opacity-50 disabled:pointer-events-none cursor-pointer',
        variants[variant],
        sizes[size],
        className,
      )}
      {...props}
    >
      {children}
    </button>
  );
}

export function Card({
  className,
  children,
  onClick,
}: {
  className?: string;
  children: React.ReactNode;
  onClick?: () => void;
}) {
  return (
    <div
      onClick={onClick}
      className={cn(
        'bg-white border border-[#E2E8F0] rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.04)]',
        onClick && 'cursor-pointer hover:border-[#0F766E]/40 transition-colors',
        className,
      )}
    >
      {children}
    </div>
  );
}

export const Input = React.forwardRef<
  HTMLInputElement,
  React.InputHTMLAttributes<HTMLInputElement> & { label?: string; error?: string }
>(({ label, error, className, ...props }, ref) => (
  <label className="block space-y-1.5">
    {label && <span className="block text-xs font-semibold text-[#64748B]">{label}</span>}
    <input
      ref={ref}
      className={cn(
        'w-full h-11 sm:h-10 px-3 rounded-lg border border-[#E2E8F0] bg-white text-base sm:text-sm text-[#172B36] placeholder:text-[#94A3B8] focus:outline-none focus:ring-2 focus:ring-[#0F766E]/30 focus:border-[#0F766E]',
        error && 'border-[#DC2626]',
        className,
      )}
      {...props}
    />
    {error && <span className="block text-xs text-[#DC2626]">{error}</span>}
  </label>
));
Input.displayName = 'Input';

export type StatusTone = 'success' | 'warning' | 'danger' | 'info' | 'neutral';

export function StatusBadge({
  label,
  icon: Icon,
  tone,
  compact = false,
}: {
  label: string;
  icon?: React.ComponentType<{ className?: string }>;
  tone: StatusTone;
  compact?: boolean;
}) {
  const styles: Record<StatusTone, string> = {
    success: 'bg-[#F0FDF4] text-[#15803D] border-[#15803D]/25',
    warning: 'bg-[#FFFBEB] text-[#D97706] border-[#D97706]/30',
    danger: 'bg-[#FEF2F2] text-[#DC2626] border-[#DC2626]/25',
    info: 'bg-[#F0F9FF] text-[#0369A1] border-[#0369A1]/25',
    neutral: 'bg-[#F8FAFC] text-[#64748B] border-[#E2E8F0]',
  };
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-md border font-semibold whitespace-nowrap',
        compact ? 'px-2 py-0.5 text-xs' : 'px-2.5 py-1 text-xs',
        styles[tone],
      )}
    >
      {Icon && <Icon className={compact ? 'w-3 h-3 shrink-0' : 'w-3.5 h-3.5 shrink-0'} />}
      <span>{label}</span>
    </span>
  );
}

export function KpiCard({
  title,
  value,
  subtitle,
  icon: Icon,
  tone = 'primary',
  onClick,
}: {
  title: string;
  value: string;
  subtitle: string;
  icon: React.ComponentType<{ className?: string }>;
  tone?: 'primary' | 'success' | 'info' | 'warning' | 'danger';
  onClick?: () => void;
}) {
  const iconBg = {
    primary: 'bg-[#CCFBF1] text-[#0F766E]',
    success: 'bg-[#F0FDF4] text-[#15803D]',
    info: 'bg-[#F0F9FF] text-[#0369A1]',
    warning: 'bg-[#FFFBEB] text-[#D97706]',
    danger: 'bg-[#FEF2F2] text-[#DC2626]',
  }[tone];

  return (
    <Card onClick={onClick} className="p-4 flex flex-col justify-between gap-3">
      <div className="flex items-center gap-2.5">
        <div className={cn('p-2 rounded-lg shrink-0', iconBg)}>
          <Icon className="w-4 h-4" />
        </div>
        <span className="text-xs font-semibold text-[#64748B] truncate flex-1">{title}</span>
      </div>
      <div>
        <div className="text-xl sm:text-2xl font-bold text-[#172B36] tracking-tight truncate">
          {value}
        </div>
        <div className="text-xs text-[#64748B] mt-0.5 truncate">{subtitle}</div>
      </div>
    </Card>
  );
}

export function SectionHeader({
  title,
  subtitle,
  action,
}: {
  title: string;
  subtitle?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h2 className="text-lg sm:text-xl font-bold text-[#172B36]">{title}</h2>
        {subtitle && <p className="text-xs sm:text-sm text-[#64748B]">{subtitle}</p>}
      </div>
      {action && <div className="flex flex-wrap items-center gap-2">{action}</div>}
    </div>
  );
}

export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
}: {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <Card className="p-8 text-center flex flex-col items-center gap-2">
      <div className="p-3 rounded-full bg-[#F8FAFC] text-[#64748B]">
        <Icon className="w-6 h-6" />
      </div>
      <h3 className="text-sm font-bold text-[#172B36]">{title}</h3>
      <p className="text-xs text-[#64748B] max-w-sm">{description}</p>
      {action && <div className="mt-2">{action}</div>}
    </Card>
  );
}

export function ModalDialog({
  open,
  onClose,
  title,
  children,
  maxWidth = 'max-w-lg',
  fullScreenMobile = false,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  maxWidth?: string;
  fullScreenMobile?: boolean;
}) {
  const titleId = React.useId();

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/45 p-0 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={cn(
          'bg-white border border-[#E2E8F0] shadow-xl w-full flex flex-col overflow-hidden pb-safe',
          fullScreenMobile
            ? 'h-[100dvh] sm:h-auto rounded-none sm:rounded-2xl sm:max-h-[90vh]'
            : 'rounded-t-2xl sm:rounded-2xl max-h-[92dvh] sm:max-h-[90vh]',
          maxWidth,
        )}
      >
        <div className="flex items-center justify-between px-4 sm:px-5 py-3 border-b border-[#E2E8F0] shrink-0">
          <h3 id={titleId} className="text-base font-bold text-[#172B36] truncate pr-2">
            {title}
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 flex items-center justify-center p-1.5 rounded-lg text-[#64748B] hover:bg-[#F1F5F9] cursor-pointer"
            aria-label="Close dialog"
          >
            <X className="w-5 h-5 sm:w-4 sm:h-4" />
          </button>
        </div>
        <div className="p-4 sm:p-5 overflow-y-auto flex-1">{children}</div>
      </div>
    </div>
  );
}

export interface RowActionItem {
  label: string;
  icon?: React.ComponentType<{ className?: string }>;
  onClick: () => void;
  tone?: 'default' | 'danger';
}

export function RowActionMenu({
  actions,
  ariaLabel = 'Row actions',
}: {
  actions: RowActionItem[];
  ariaLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handleClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, [open]);

  return (
    <div className="relative inline-block" ref={menuRef} onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        aria-label={ariaLabel}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="min-w-[44px] min-h-[44px] sm:min-w-[36px] sm:min-h-[36px] inline-flex items-center justify-center rounded-lg border border-[#E2E8F0] bg-white text-[#64748B] hover:bg-[#F8FAFC] hover:text-[#172B36] cursor-pointer"
      >
        <MoreVertical className="w-4 h-4" />
      </button>
      {open && (
        <div className="absolute right-0 mt-1 w-48 rounded-xl border border-[#E2E8F0] bg-white shadow-lg py-1 z-40">
          {actions.map((action) => {
            const Icon = action.icon;
            return (
              <button
                key={action.label}
                type="button"
                onClick={() => {
                  setOpen(false);
                  action.onClick();
                }}
                className={cn(
                  'w-full flex items-center gap-2.5 px-3.5 py-2.5 text-left text-sm font-medium hover:bg-[#F8FAFC] cursor-pointer',
                  action.tone === 'danger' ? 'text-[#DC2626]' : 'text-[#172B36]',
                )}
              >
                {Icon && <Icon className="w-4 h-4 shrink-0" />}
                <span className="truncate">{action.label}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export function SelectDropdown({
  options,
  value,
  defaultValue = '',
  onChange,
  name,
  required,
  disabled = false,
  placeholder = 'Select...',
  id,
  'aria-label': ariaLabel,
  className,
  menuClassName,
  wrapperClassName,
}: {
  options: ReadonlyArray<SelectOption>;
  value?: string;
  defaultValue?: string;
  onChange?: (value: string) => void;
  name?: string;
  required?: boolean;
  disabled?: boolean;
  placeholder?: string;
  id?: string;
  'aria-label'?: string;
  className?: string;
  menuClassName?: string;
  wrapperClassName?: string;
}) {
  const isControlled = value !== undefined;
  const [internalValue, setInternalValue] = useState(defaultValue);
  const currentValue = isControlled ? value : internalValue;
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [menuStyle, setMenuStyle] = useState<{
    top: number;
    left: number;
    minWidth: number;
    maxWidth: number;
  } | null>(null);

  const selectedOption = options.find((opt) => opt.value === currentValue);

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const viewportW = window.innerWidth;
    const viewportH = window.innerHeight;
    const minWidth = Math.max(rect.width, 180);
    const maxWidth = Math.min(Math.max(rect.width, 280), viewportW - 16);
    const estimatedHeight = Math.min(options.length * 38 + 14, 272);
    const spaceBelow = viewportH - rect.bottom - 8;
    const openAbove = spaceBelow < estimatedHeight && rect.top > spaceBelow;
    const top = openAbove
      ? Math.max(8, rect.top - Math.min(estimatedHeight, rect.top - 8) - 6)
      : Math.min(viewportH - 8, rect.bottom + 6);
    const left = Math.max(8, Math.min(rect.left, viewportW - minWidth - 8));
    setMenuStyle({ top, left, minWidth, maxWidth });
  }, [options.length]);

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) {
        return;
      }
      setOpen(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    const handleReposition = () => updatePosition();
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', handleReposition);
    window.addEventListener('scroll', handleReposition, true);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', handleReposition);
      window.removeEventListener('scroll', handleReposition, true);
    };
  }, [open, updatePosition]);

  const handleSelect = (nextValue: string) => {
    if (!isControlled) setInternalValue(nextValue);
    onChange?.(nextValue);
    setOpen(false);
  };

  return (
    <div className={cn('relative inline-block max-w-full', wrapperClassName)}>
      {name && (
        <input
          type="text"
          name={name}
          value={currentValue}
          required={required}
          onChange={() => {}}
          tabIndex={-1}
          aria-hidden="true"
          className="sr-only pointer-events-none absolute inset-0 opacity-0"
        />
      )}
      <button
        ref={triggerRef}
        id={id}
        type="button"
        disabled={disabled}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
        className={cn(
          'h-11 sm:h-10 w-full inline-flex items-center justify-between gap-2 rounded-lg border border-[#E2E8F0] bg-white px-3 text-base sm:text-sm font-medium text-[#172B36] shadow-xs transition-colors hover:bg-[#F8FAFC] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F766E]/25 focus-visible:border-[#0F766E] disabled:opacity-50 disabled:pointer-events-none cursor-pointer',
          className,
        )}
      >
        <span className={cn('truncate', !selectedOption && 'text-[#94A3B8]')}>
          {selectedOption ? selectedOption.label : placeholder}
        </span>
        <ChevronDown
          className={cn(
            'size-4 shrink-0 text-[#64748B] transition-transform duration-150',
            open && 'rotate-180',
          )}
        />
      </button>
      {open &&
        menuStyle &&
        createPortal(
          <div
            ref={menuRef}
            role="listbox"
            aria-label={ariaLabel}
            style={{
              position: 'fixed',
              top: menuStyle.top,
              left: menuStyle.left,
              minWidth: menuStyle.minWidth,
              maxWidth: menuStyle.maxWidth,
            }}
            className={cn(
              'z-[100] max-h-64 overflow-y-auto rounded-xl border border-[#E2E8F0] bg-white p-1.5 shadow-lg',
              menuClassName,
            )}
          >
            {options.map((opt) => {
              const selected = opt.value === currentValue;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  disabled={opt.disabled}
                  onClick={() => handleSelect(opt.value)}
                  className={cn(
                    'w-full flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-sm transition-colors cursor-pointer disabled:opacity-40 disabled:pointer-events-none',
                    selected
                      ? 'bg-[#F0FDFA] text-[#0F766E] font-semibold'
                      : 'text-[#172B36] hover:bg-[#F8FAFC]',
                  )}
                >
                  <span className="break-words">{opt.label}</span>
                  {selected && <Check className="size-4 shrink-0 text-[#0F766E]" />}
                </button>
              );
            })}
          </div>,
          document.body,
        )}
    </div>
  );
}
