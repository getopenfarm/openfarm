import { useEffect, useId, useState } from 'react';
import { Swatch } from '@/components/swatch/Swatch';
import { normalizeCustomColor } from '@/lib/color';
import { Button } from './button';
import { Field, FieldError, FieldLabel, FieldLegend, FieldSet } from './field';
import { InputGroup, InputGroupAddon, InputGroupInput } from './input-group';

export interface ColorPickerPreset {
  name: string;
  hex: string;
}

interface ColorPickerProps {
  value: string;
  onChange: (value: string, preset?: ColorPickerPreset) => void;
  presets?: ColorPickerPreset[];
  onValidityChange?: (valid: boolean) => void;
}

/** Hex entry and a native color swatch edit one opaque RGB value. */
export function ColorPicker({
  value,
  onChange,
  presets = [],
  onValidityChange,
}: ColorPickerProps) {
  const id = useId();
  const [text, setText] = useState(value);
  const normalized = normalizeCustomColor(text);
  const invalid = normalized === null;

  useEffect(() => {
    setText(value);
    onValidityChange?.(normalizeCustomColor(value) !== null);
  }, [value, onValidityChange]);

  function selectColor(hex: string, preset?: ColorPickerPreset) {
    const next = normalizeCustomColor(hex);
    if (!next) return;
    setText(next);
    onValidityChange?.(true);
    onChange(next, preset);
  }

  return (
    <>
      <Field data-invalid={invalid || undefined}>
        <FieldLabel htmlFor={id}>Color</FieldLabel>
        <InputGroup>
          <InputGroupInput
            id={id}
            aria-label="Hex color"
            value={text}
            placeholder="#808080"
            spellCheck={false}
            autoCapitalize="off"
            autoComplete="off"
            className="font-mono"
            aria-invalid={invalid || undefined}
            aria-describedby={invalid ? `${id}-error` : undefined}
            onChange={(event) => {
              const next = event.target.value;
              setText(next);
              const hex = normalizeCustomColor(next);
              onValidityChange?.(hex !== null);
              if (hex) onChange(hex);
            }}
            onBlur={() => {
              if (normalized) setText(normalized);
            }}
            onKeyDown={(event) => {
              if (event.key !== 'Enter') return;
              event.preventDefault();
              event.stopPropagation();
              if (normalized) setText(normalized);
            }}
          />
          <InputGroupAddon
            align="inline-end"
            className="py-0"
            onClick={(event) => event.stopPropagation()}
          >
            <input
              type="color"
              aria-label="Choose color"
              title="Choose color"
              className="color-input-swatch"
              value={value}
              onChange={(event) => selectColor(event.target.value)}
            />
          </InputGroupAddon>
        </InputGroup>
        {invalid && (
          <FieldError id={`${id}-error`}>
            Use an opaque color such as #808080 or #808080FF.
          </FieldError>
        )}
      </Field>
      {presets.length > 0 && (
        <FieldSet className="col-span-full gap-3">
          <FieldLegend variant="label">Quick colors</FieldLegend>
          <div className="flex flex-wrap gap-2">
            {presets.map((preset) => (
              <Button
                key={preset.hex}
                type="button"
                variant="outline"
                size="icon"
                aria-label={preset.name}
                title={preset.name}
                aria-pressed={value.toLowerCase() === preset.hex.toLowerCase()}
                className="rounded-full p-0 aria-pressed:ring-2 aria-pressed:ring-ring aria-pressed:ring-offset-2 aria-pressed:ring-offset-background"
                onClick={() => selectColor(preset.hex, preset)}
              >
                <Swatch
                  colorHex={preset.hex}
                  className="size-full rounded-full"
                />
              </Button>
            ))}
          </div>
        </FieldSet>
      )}
    </>
  );
}
