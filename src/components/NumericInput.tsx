import React, { useEffect, useState } from 'react';

interface NumericInputProps {
  value: number;
  min?: number;
  max?: number;
  step?: number | 'any';
  disabled?: boolean;
  onCommit: (next: number) => void;
  className?: string;
}

export const NumericInput: React.FC<NumericInputProps> = ({
  value,
  min,
  max,
  step = 'any',
  disabled = false,
  onCommit,
  className = '',
}) => {
  const [draft, setDraft] = useState(String(value));
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) {
      setDraft(String(value));
    }
  }, [value, focused]);

  const clampVal = (num: number) => {
    let clamped = num;
    if (min !== undefined) clamped = Math.max(min, clamped);
    if (max !== undefined) clamped = Math.min(max, clamped);
    return clamped;
  };

  return (
    <input
      type="number"
      min={min}
      max={max}
      step={step}
      disabled={disabled}
      value={focused ? draft : value}
      onClick={(e) => e.stopPropagation()}
      onFocus={() => {
        setFocused(true);
        setDraft(String(value));
      }}
      onChange={(e) => {
        const raw = e.target.value;
        setDraft(raw);
        if (raw.trim() === '' || raw === '-' || raw === '.') return;
        const parsed = Number(raw);
        if (Number.isFinite(parsed) && (min === undefined || parsed >= min)) {
          onCommit(clampVal(parsed));
        }
      }}
      onBlur={() => {
        setFocused(false);
        const trimmed = draft.trim();
        const parsed = Number(trimmed);
        if (trimmed === '' || !Number.isFinite(parsed)) {
          setDraft(String(value));
          return;
        }
        const finalVal = clampVal(parsed);
        setDraft(String(finalVal));
        if (finalVal !== value) {
          onCommit(finalVal);
        }
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.currentTarget.blur();
        }
      }}
      className={className}
    />
  );
};
