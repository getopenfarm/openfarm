namespace OpenFarm.Application.FilamentTracking;

public sealed record CreateFilamentVariantInput(
    string ColorName, string ColorHex, decimal? PricePerKg = null, decimal? LowStockGrams = null, int? LowStockDays = null);

public sealed record CreateFilamentCommand(
    Guid VendorId,
    string Material,
    string MaterialType,
    IReadOnlyList<CreateFilamentVariantInput> Variants,
    IReadOnlyList<FilamentProfileAssignmentInput>? ProfileAssignments = null, decimal? PricePerKg = null, decimal? LowStockGrams = null,
    int? LowStockDays = null);

/// <summary>Defaults omit variant selectors. Overrides use a saved variant ID or a unique name for a new
/// variant in the same request. Legacy hex selectors are accepted only when unambiguous.</summary>
public sealed record FilamentProfileAssignmentInput(string Brand, string ModelCode, decimal NozzleDiameterMm, Guid FilamentProfileId,
    string? ColorHex = null, Guid? FilamentVariantId = null, string? ColorName = null)
{
    public static FilamentProfileAssignmentInput FromDomain(OpenFarm.Domain.FilamentTracking.Filament filament,
        OpenFarm.Domain.FilamentTracking.FilamentProfileAssignment assignment)
    {
        var variant = filament.Variants.FirstOrDefault(v => v.Id == assignment.FilamentVariantId);
        return new(assignment.Brand, assignment.ModelCode, assignment.NozzleDiameterMm, assignment.FilamentProfileId,
            variant?.ColorHex, assignment.FilamentVariantId, variant?.ColorName);
    }
}
