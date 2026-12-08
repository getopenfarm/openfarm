import { PlusIcon, XIcon } from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { HexColorPicker } from 'react-colorful';
import { Swatch } from '@/components/swatch/Swatch';
import { useIsMobile } from '@/hooks/use-mobile';
import { normalizeCustomColor } from '@/lib/color';
import { Button } from './button';
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from './field';
import { Input } from './input';
import {
  Popover,
  PopoverContent,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from './popover';

export interface ColorPickerPreset {
  name: string;
  hex: string;
}

interface ColorPickerProps {
  value: string;
  onChange: (value: string, preset?: ColorPickerPreset) => void;
  presets?: ColorPickerPreset[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onValidityChange?: (valid: boolean) => void;
  description?: string;
}

function ColorEditor({
  value,
  onChange,
  onClose,
  onValidityChange,
  description,
}: Pick<
  ColorPickerProps,
  'value' | 'onChange' | 'onValidityChange' | 'description'
> & { onClose: () => void }) {
  const id = useId();
  const [text, setText] = useState(value);
  const normalized = normalizeCustomColor(text);
  const invalid = normalized === null;

  useEffect(() => setText(value), [value]);
  // Closing the editor discards incomplete text, retaining the last valid color.
  useEffect(() => () => onValidityChange?.(true), [onValidityChange]);

  function changeColor(hex: string) {
    setText(hex);
    onValidityChange?.(true);
    onChange(hex);
  }

  return (
    <FieldGroup className="color-picker gap-3">
      <PopoverHeader className="flex-row items-center justify-between gap-2">
        <PopoverTitle>Custom color</PopoverTitle>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label="Close custom color editor"
          onClick={onClose}
        >
          <XIcon />
        </Button>
      </PopoverHeader>
      <HexColorPicker color={value} onChange={changeColor} />
      <Field data-invalid={invalid || undefined}>
        <FieldLabel htmlFor={id}>Hex color</FieldLabel>
        <div className="flex items-center gap-2">
          <Swatch colorHex={value} size="lg" />
          <Input
            id={id}
            value={text}
            placeholder="#12ab34"
            spellCheck={false}
            autoCapitalize="off"
            autoComplete="off"
            className="font-mono"
            aria-invalid={invalid || undefined}
            aria-describedby={`${id}-description${invalid ? ` ${id}-error` : ''}`}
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
        </div>
        {invalid && (
          <FieldError id={`${id}-error`}>
            Enter six hexadecimal digits, for example #12ab34.
          </FieldError>
        )}
        <FieldDescription id={`${id}-description`}>
          {description ?? 'Choose a color or paste its hex code.'}
        </FieldDescription>
      </Field>
    </FieldGroup>
  );
}

/** A controlled color field. A containing dialog should close this editor first on Escape. */
export function ColorPicker({
  value,
  onChange,
  presets = [],
  open,
  onOpenChange,
  onValidityChange,
  description,
}: ColorPickerProps) {
  const isMobile = useIsMobile();
  const id = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const openerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLFieldSetElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const wasOpen = useRef(false);
  const interactedOutside = useRef(false);
  const isCustom = !presets.some(
    (preset) => preset.hex.toLowerCase() === value.toLowerCase(),
  );

  const restoreFocus = useCallback(() => {
    (openerRef.current?.isConnected
      ? openerRef.current
      : triggerRef.current
    )?.focus();
  }, []);

  useEffect(() => {
    if (isMobile) {
      if (open) panelRef.current?.focus();
      else if (wasOpen.current) restoreFocus();
    }
    wasOpen.current = open;
  }, [open, isMobile, restoreFocus]);

  const editor = (
    <ColorEditor
      value={value}
      onChange={onChange}
      onClose={() => onOpenChange(false)}
      onValidityChange={onValidityChange}
      description={description}
    />
  );
  const customButton = (
    <Button
      ref={triggerRef}
      type="button"
      variant="outline"
      size="sm"
      aria-expanded={open}
      aria-controls={isMobile ? id : undefined}
      onClick={(event) => {
        openerRef.current = event.currentTarget;
        interactedOutside.current = false;
        if (isMobile) onOpenChange(!open);
      }}
    >
      <PlusIcon data-icon="inline-start" />
      Custom
    </Button>
  );

  return (
    <FieldSet className="gap-3">
      <FieldLegend variant="label">Color</FieldLegend>
      <Popover open={!isMobile && open} onOpenChange={onOpenChange}>
        <div className="flex flex-wrap items-center gap-2">
          {presets.map((preset) => (
            <Button
              key={preset.hex}
              type="button"
              variant="outline"
              size="icon"
              aria-label={preset.name}
              aria-pressed={value.toLowerCase() === preset.hex.toLowerCase()}
              className="aria-pressed:ring-2 aria-pressed:ring-ring aria-pressed:ring-offset-2 aria-pressed:ring-offset-background"
              onClick={() => {
                onValidityChange?.(true);
                onChange(preset.hex, preset);
                onOpenChange(false);
              }}
            >
              <Swatch colorHex={preset.hex} size="lg" />
            </Button>
          ))}
          {isCustom && (
            <Button
              type="button"
              variant="outline"
              size="icon"
              aria-label={`Edit custom color ${value}`}
              aria-pressed="true"
              aria-expanded={open}
              aria-controls={isMobile ? id : undefined}
              aria-haspopup={isMobile ? undefined : 'dialog'}
              className="ring-2 ring-ring ring-offset-2 ring-offset-background"
              onClick={(event) => {
                openerRef.current = event.currentTarget;
                interactedOutside.current = false;
                onOpenChange(true);
              }}
            >
              <Swatch colorHex={value} size="lg" />
            </Button>
          )}
          {isMobile ? (
            customButton
          ) : (
            <PopoverTrigger asChild>{customButton}</PopoverTrigger>
          )}
        </div>
        {!isMobile && (
          <PopoverContent
            ref={popoverRef}
            align="end"
            aria-label="Custom color editor"
            className="max-w-[calc(100vw-2rem)] max-h-[var(--radix-popover-content-available-height)] overflow-y-auto"
            onInteractOutside={() => {
              interactedOutside.current = true;
            }}
            onOpenAutoFocus={(event) => {
              event.preventDefault();
              popoverRef.current
                ?.querySelector<HTMLElement>('[role="slider"]')
                ?.focus();
            }}
            onCloseAutoFocus={(event) => {
              // Restore the custom swatch when it opened the editor; a vanished swatch falls back to Custom.
              if (
                !interactedOutside.current &&
                openerRef.current !== triggerRef.current
              ) {
                event.preventDefault();
                restoreFocus();
              }
            }}
          >
            {editor}
          </PopoverContent>
        )}
      </Popover>
      {isMobile && open && (
        <FieldSet
          id={id}
          ref={panelRef}
          aria-label="Custom color editor"
          tabIndex={-1}
          className="rounded-lg border p-3 outline-none focus-visible:ring-2 focus-visible:ring-ring"
          onKeyDown={(event) => {
            if (event.key !== 'Escape') return;
            event.preventDefault();
            event.stopPropagation();
            onOpenChange(false);
          }}
        >
          {editor}
        </FieldSet>
      )}
      <output
        className="text-xs font-mono text-muted-foreground"
        aria-label={`Selected color ${value}`}
        aria-live="off"
      >
        {value}
      </output>
    </FieldSet>
  );
}
