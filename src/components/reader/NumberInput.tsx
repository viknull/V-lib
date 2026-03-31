'use client';

import React from 'react';

interface NumberInputProps {
  label: string;
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  disabled?: boolean;
  unit?: string;
}

export default function NumberInput({
  label,
  value,
  onChange,
  min = 0,
  max = 100,
  step = 1,
  disabled = false,
  unit,
}: NumberInputProps) {
  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const newValue = parseFloat(e.target.value);
    if (!isNaN(newValue)) {
      onChange(newValue);
    }
  };

  const handleDecrement = () => {
    if (value > min) {
      onChange(Math.max(min, value - step));
    }
  };

  const handleIncrement = () => {
    if (value < max) {
      onChange(Math.min(max, value + step));
    }
  };

  return (
    <div className={`config-item flex items-center justify-between py-3 px-4 ${disabled ? 'opacity-50' : ''}`}>
      <span className="text-sm font-medium">{label}</span>
      <div className="flex items-center gap-2">
        <button
          type="button"
          className="btn btn-square btn-xs"
          onClick={handleDecrement}
          disabled={disabled || value <= min}
        >
          −
        </button>
        <input
          type="number"
          className="input input-bordered w-20 text-center"
          value={value}
          onChange={handleInputChange}
          min={min}
          max={max}
          step={step}
          disabled={disabled}
        />
        {unit && <span className="text-xs text-base-content/70 w-6">{unit}</span>}
        <button
          type="button"
          className="btn btn-square btn-xs"
          onClick={handleIncrement}
          disabled={disabled || value >= max}
        >
          +
        </button>
      </div>
    </div>
  );
}
