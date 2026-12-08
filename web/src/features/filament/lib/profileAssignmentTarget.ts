import type { FilamentProfileAssignmentInput } from '@/lib/api/generated/endpoints.schemas';

type Variant = { id?: string; colorName?: string; colorHex?: string };

export function isDefaultAssignment(
  assignment: FilamentProfileAssignmentInput,
) {
  return (
    !assignment.filamentVariantId &&
    !assignment.colorName &&
    !assignment.colorHex
  );
}

/** Saved IDs take precedence; unique names address variants still in the form draft. */
export function assignmentMatchesVariant(
  assignment: FilamentProfileAssignmentInput | undefined,
  variant?: Variant,
) {
  if (!assignment || !variant) return false;
  if (assignment.filamentVariantId)
    return assignment.filamentVariantId === variant.id;
  if (assignment.colorName) return assignment.colorName === variant.colorName;
  // Compatibility for older responses. New requests always carry an ID or name.
  return Boolean(
    assignment.colorHex &&
      assignment.colorHex.toLowerCase() === variant.colorHex?.toLowerCase(),
  );
}

export function variantAssignmentTarget(variant: Variant) {
  return {
    colorHex: variant.colorHex,
    ...(variant.id
      ? { filamentVariantId: variant.id }
      : { colorName: variant.colorName }),
  };
}

export function assignmentTargetKey(
  assignment: FilamentProfileAssignmentInput,
) {
  if (assignment.filamentVariantId) return `id:${assignment.filamentVariantId}`;
  if (assignment.colorName) return `name:${assignment.colorName}`;
  return assignment.colorHex
    ? `hex:${assignment.colorHex.toLowerCase()}`
    : 'default';
}
