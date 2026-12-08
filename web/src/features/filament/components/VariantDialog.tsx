import { RotateCcwIcon } from 'lucide-react';
import { type FormEvent, useEffect, useState } from 'react';
import { PermissionButton as Button } from '@/components/PermissionButton';
import { Swatch } from '@/components/swatch/Swatch';
import {
  Dialog,
  DialogDescription,
  DialogScrollableContent,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Field,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { MoneyInput } from '@/components/ui/money-input';
import { ProfilePickerCombobox } from '@/features/profiles/components/ProfilePickerCombobox';
import { useCurrency } from '@/features/settings/generalSettings';
import { UnitInput } from '@/features/spools/components/UnitInput';
import type { FilamentProfileAssignmentInput } from '@/lib/api/generated/endpoints.schemas';
import { formatCost, formatWeight } from '@/lib/formatUnits';
import { cn } from '@/lib/utils';
import { NAMED_COLOR_SWATCHES } from '../lib/colorSwatches';
import { normalizeCustomColor } from '../lib/customColor';
import {
  assignmentMatchesVariant,
  isDefaultAssignment,
  variantAssignmentTarget,
} from '../lib/profileAssignmentTarget';
import {
  type AssignmentRow,
  matchesRow,
  rowLabel,
  useAssignmentRows,
} from './useAssignmentRows';

export interface FilamentVariantDraft {
  /** Set once saved; a saved variant's name and color are fixed. */
  id?: string;
  colorName: string;
  colorHex: string;
  pricePerKg: number | null;
  lowStockGrams: number | null;
  lowStockDays: number | null;
}

export interface VariantDialogResult {
  variant: FilamentVariantDraft;
  /** Profile overrides identify this variant by saved ID or draft name. */
  overrides: FilamentProfileAssignmentInput[];
}

function emptyVariant(): FilamentVariantDraft {
  const [first] = NAMED_COLOR_SWATCHES;
  return {
    colorName: first.name,
    colorHex: first.hex,
    pricePerKg: null,
    lowStockGrams: null,
    lowStockDays: null,
  };
}

const rowKey = (
  row: Pick<AssignmentRow, 'brand' | 'modelCode' | 'nozzleDiameterMm'>,
) => `${row.brand}|${row.modelCode}|${row.nozzleDiameterMm}`;

interface VariantDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The variant to edit; omitted to add one. */
  variant?: FilamentVariantDraft;
  /** The filament's price per kg, used when the variant has no price of its own. */
  inheritedPrice: number | null;
  /** The filament's low-stock threshold, used when the variant has none of its own. */
  inheritedLowStock: number | null;
  /** The filament's days-left threshold, used when the variant has none of its own. */
  inheritedLowStockDays: number | null;
  materialType: string;
  /** Every assignment in the draft: defaults (no color) and all color overrides. */
  assignments: FilamentProfileAssignmentInput[];
  existingNames?: string[];
  onSave: (result: VariantDialogResult) => void;
}

export function VariantDialog({
  open,
  onOpenChange,
  variant,
  inheritedPrice,
  inheritedLowStock,
  inheritedLowStockDays,
  materialType,
  assignments,
  existingNames = [],
  onSave,
}: VariantDialogProps) {
  const currency = useCurrency();
  const [draft, setDraft] = useState<FilamentVariantDraft>(emptyVariant());
  const [hexText, setHexText] = useState(draft.colorHex);
  const [nameEdited, setNameEdited] = useState(false);
  // Row key -> profile id; a missing key inherits the row's default.
  const [overrides, setOverrides] = useState<Record<string, string>>({});
  const { fleet, rows } = useAssignmentRows(assignments);

  // Seed only when the dialog opens, so a background refetch can't reset in-progress edits.
  // biome-ignore lint/correctness/useExhaustiveDependencies: seed on open only
  useEffect(() => {
    if (!open) return;
    const existing = assignments.filter((a) =>
      assignmentMatchesVariant(a, variant),
    );
    setDraft(variant ?? emptyVariant());
    setHexText(variant?.colorHex ?? emptyVariant().colorHex);
    setNameEdited(Boolean(variant));
    setOverrides(
      Object.fromEntries(
        existing.map((a) => [rowKey(a), a.filamentProfileId ?? '']),
      ),
    );
  }, [open]);

  const isSaved = Boolean(draft.id);
  const normalizedHex = normalizeCustomColor(hexText);
  const colorInvalid = !isSaved && normalizedHex === null;
  const nameDuplicate =
    !isSaved && existingNames.includes(draft.colorName.trim());
  const priceInvalid = draft.pricePerKg != null && draft.pricePerKg < 0;
  const lowStockInvalid =
    draft.lowStockGrams != null && draft.lowStockGrams < 0;
  const lowStockDaysInvalid =
    draft.lowStockDays != null &&
    !(
      Number.isInteger(draft.lowStockDays) &&
      draft.lowStockDays >= 0 &&
      draft.lowStockDays <= 365
    );
  const canSave =
    draft.colorName.trim().length > 0 &&
    !nameDuplicate &&
    !colorInvalid &&
    !priceInvalid &&
    !lowStockInvalid &&
    !lowStockDaysInvalid;

  function setOverride(row: AssignmentRow, profileId: string | null) {
    setOverrides((prev) => {
      const next = { ...prev };
      if (profileId) next[rowKey(row)] = profileId;
      else delete next[rowKey(row)];
      return next;
    });
  }

  function handleSubmit(event: FormEvent) {
    // Also stops the submit from bubbling to an ancestor <form> in the React tree — this dialog
    // is rendered inside FilamentFormPage's own form, and React's portal event bubbling follows
    // the component tree, not the DOM tree, so an un-stopped submit here would also trigger the
    // outer form's onSubmit.
    event.preventDefault();
    event.stopPropagation();
    const colorHex = isSaved ? draft.colorHex : normalizedHex;
    if (!canSave || !colorHex) return;
    onSave({
      variant: {
        ...draft,
        colorName: draft.colorName.trim(),
        colorHex,
      },
      overrides: rows
        .filter((row) => overrides[rowKey(row)])
        .map((row) => ({
          brand: row.brand,
          modelCode: row.modelCode,
          nozzleDiameterMm: row.nozzleDiameterMm,
          filamentProfileId: overrides[rowKey(row)],
          ...variantAssignmentTarget({
            ...draft,
            colorName: draft.colorName.trim(),
            colorHex,
          }),
        })),
    });
  }

  const header = (
    <>
      <DialogTitle className="flex items-center gap-2">
        {variant && <Swatch colorHex={variant.colorHex} size="md" />}
        {variant ? `Edit ${variant.colorName}` : 'Add variant'}
      </DialogTitle>
      {!isSaved && (
        <DialogDescription>Color of this filament.</DialogDescription>
      )}
    </>
  );

  const footer = (
    <>
      <Button
        type="button"
        variant="outline"
        onClick={() => onOpenChange(false)}
      >
        Cancel
      </Button>
      <Button
        permission="filaments:create|filaments:assign-profiles"
        type="submit"
        form="variant-dialog-form"
        disabled={!canSave}
      >
        {variant ? 'Update variant' : 'Add variant'}
      </Button>
    </>
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogScrollableContent
        className="sm:max-w-lg"
        {...(isSaved ? { 'aria-describedby': undefined } : {})}
        header={header}
        footer={footer}
      >
        <form id="variant-dialog-form" onSubmit={handleSubmit} noValidate>
          <FieldGroup className="gap-6">
            {!isSaved && (
              <FieldGroup className="gap-4">
                <Field data-invalid={nameDuplicate || undefined}>
                  <FieldLabel htmlFor="variant-color-name">Name</FieldLabel>
                  <Input
                    id="variant-color-name"
                    value={draft.colorName}
                    aria-invalid={nameDuplicate || undefined}
                    aria-describedby={
                      nameDuplicate ? 'variant-name-error' : undefined
                    }
                    onChange={(event) => {
                      setNameEdited(true);
                      setDraft((prev) => ({
                        ...prev,
                        colorName: event.target.value,
                      }));
                    }}
                    placeholder="e.g. Black"
                  />
                  {nameDuplicate && (
                    <FieldError id="variant-name-error">
                      A variant with this name already exists.
                    </FieldError>
                  )}
                </Field>

                <FieldSet>
                  <FieldLegend variant="label">Color</FieldLegend>
                  <div className="flex flex-wrap gap-2">
                    {NAMED_COLOR_SWATCHES.map((option) => (
                      <button
                        key={option.hex}
                        type="button"
                        aria-label={option.name}
                        aria-pressed={draft.colorHex === option.hex}
                        onClick={() => {
                          setHexText(option.hex);
                          setDraft((prev) => ({
                            ...prev,
                            colorHex: option.hex,
                            // Name follows the swatch until the user types a custom one.
                            colorName: !nameEdited
                              ? option.name
                              : prev.colorName,
                          }));
                        }}
                        className={cn(
                          'flex rounded-[6px] p-0.5 ring-1 ring-transparent transition-all',
                          draft.colorHex === option.hex &&
                            'ring-2 ring-ring ring-offset-1 ring-offset-background',
                        )}
                      >
                        <Swatch colorHex={option.hex} size="lg" />
                      </button>
                    ))}
                  </div>
                </FieldSet>
                <div className="flex flex-wrap items-start gap-3">
                  <Field className="w-auto">
                    <FieldLabel htmlFor="variant-custom-color">
                      Custom color
                    </FieldLabel>
                    <Input
                      id="variant-custom-color"
                      type="color"
                      className="h-9 w-14 cursor-pointer p-1"
                      value={draft.colorHex}
                      aria-describedby="variant-color-description"
                      onChange={(event) => {
                        const hex = normalizeCustomColor(event.target.value);
                        if (!hex) return;
                        setHexText(hex);
                        setDraft((prev) => ({ ...prev, colorHex: hex }));
                      }}
                    />
                  </Field>
                  <Field
                    className="w-40"
                    data-invalid={colorInvalid || undefined}
                  >
                    <FieldLabel htmlFor="variant-color-hex">
                      Hex color
                    </FieldLabel>
                    <Input
                      id="variant-color-hex"
                      value={hexText}
                      placeholder="#12ab34"
                      spellCheck={false}
                      autoCapitalize="off"
                      autoComplete="off"
                      aria-invalid={colorInvalid || undefined}
                      aria-describedby={
                        colorInvalid
                          ? 'variant-color-error variant-color-description'
                          : 'variant-color-description'
                      }
                      onChange={(event) => {
                        const value = event.target.value;
                        setHexText(value);
                        const hex = normalizeCustomColor(value);
                        if (hex)
                          setDraft((prev) => ({ ...prev, colorHex: hex }));
                      }}
                      onBlur={() => {
                        if (normalizedHex) setHexText(normalizedHex);
                      }}
                    />
                    {colorInvalid && (
                      <FieldError id="variant-color-error">
                        Enter six hexadecimal digits, for example #12ab34.
                      </FieldError>
                    )}
                  </Field>
                </div>
                <p
                  id="variant-color-description"
                  className="text-sm text-muted-foreground"
                >
                  Choose a color or paste its hex code. The swatch approximates
                  the filament appearance.
                </p>
              </FieldGroup>
            )}

            <FieldGroup className="gap-4">
              <Field data-invalid={priceInvalid || undefined}>
                <FieldLabel htmlFor="variant-price">Price per kg</FieldLabel>
                <MoneyInput
                  id="variant-price"
                  type="number"
                  min="0"
                  step="any"
                  aria-invalid={priceInvalid || undefined}
                  aria-describedby={
                    priceInvalid ? 'variant-price-error' : undefined
                  }
                  placeholder={
                    inheritedPrice == null
                      ? 'No default price'
                      : `Default: ${formatCost(inheritedPrice, currency)}`
                  }
                  value={draft.pricePerKg ?? ''}
                  onChange={(event) =>
                    setDraft((prev) => ({
                      ...prev,
                      pricePerKg:
                        event.target.value === ''
                          ? null
                          : Number(event.target.value),
                    }))
                  }
                />
                {priceInvalid && (
                  <FieldError id="variant-price-error">
                    Price must be non-negative
                  </FieldError>
                )}
              </Field>

              <Field data-invalid={lowStockInvalid || undefined}>
                <FieldLabel htmlFor="variant-low-stock">
                  Low stock below
                </FieldLabel>
                <UnitInput
                  id="variant-low-stock"
                  unit="g"
                  min="0"
                  aria-invalid={lowStockInvalid || undefined}
                  aria-describedby={
                    lowStockInvalid ? 'variant-low-stock-error' : undefined
                  }
                  placeholder={
                    inheritedLowStock == null
                      ? 'No default'
                      : `Default: ${formatWeight(inheritedLowStock)}`
                  }
                  value={draft.lowStockGrams ?? ''}
                  onChange={(event) =>
                    setDraft((prev) => ({
                      ...prev,
                      lowStockGrams:
                        event.target.value === ''
                          ? null
                          : Number(event.target.value),
                    }))
                  }
                />
                {lowStockInvalid && (
                  <FieldError id="variant-low-stock-error">
                    Must be 0 or more
                  </FieldError>
                )}
              </Field>

              <Field data-invalid={lowStockDaysInvalid || undefined}>
                <FieldLabel htmlFor="variant-low-stock-days">
                  Days left below
                </FieldLabel>
                <UnitInput
                  id="variant-low-stock-days"
                  unit="d"
                  min="0"
                  max="365"
                  step="1"
                  inputMode="numeric"
                  aria-invalid={lowStockDaysInvalid || undefined}
                  aria-describedby={
                    lowStockDaysInvalid
                      ? 'variant-low-stock-days-error'
                      : undefined
                  }
                  placeholder={
                    inheritedLowStockDays == null
                      ? 'No default'
                      : `Default: ${inheritedLowStockDays} d`
                  }
                  value={draft.lowStockDays ?? ''}
                  onChange={(event) =>
                    setDraft((prev) => ({
                      ...prev,
                      lowStockDays:
                        event.target.value === ''
                          ? null
                          : Number(event.target.value),
                    }))
                  }
                />
                {lowStockDaysInvalid && (
                  <FieldError id="variant-low-stock-days-error">
                    Whole days, 0 to 365
                  </FieldError>
                )}
              </Field>

              {fleet && rows.length === 0 && (
                <p className="text-sm text-muted-foreground">
                  No printer nozzles reported.
                </p>
              )}
              {rows.map((row) => {
                const label = rowLabel(row);
                const id = `variant-profile-${rowKey(row)}`;
                const hasDefault = assignments.some(
                  (a) => matchesRow(a, row) && isDefaultAssignment(a),
                );
                const value = overrides[rowKey(row)];
                return (
                  <Field key={rowKey(row)}>
                    <FieldLabel htmlFor={id}>{label} profile</FieldLabel>
                    <div className="flex items-center gap-2">
                      <div className="min-w-0 flex-1">
                        <ProfilePickerCombobox
                          kind="filament"
                          id={id}
                          value={value}
                          onChange={(profileId) => setOverride(row, profileId)}
                          materialType={materialType}
                          brand={row.brand}
                          modelCode={row.modelCode}
                          nozzleDiameterMm={row.nozzleDiameterMm}
                          placeholder={
                            hasDefault
                              ? 'Use default profile'
                              : 'No default assigned'
                          }
                        />
                      </div>
                      {value && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`Use default for ${label}`}
                          onClick={() => setOverride(row, null)}
                        >
                          <RotateCcwIcon />
                        </Button>
                      )}
                    </div>
                  </Field>
                );
              })}
            </FieldGroup>
          </FieldGroup>
        </form>
      </DialogScrollableContent>
    </Dialog>
  );
}
