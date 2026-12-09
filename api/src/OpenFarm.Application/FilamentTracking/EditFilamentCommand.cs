using OpenFarm.Application.Common;
using OpenFarm.Application.Printers;
using OpenFarm.Application.Production;
using OpenFarm.Domain.FilamentTracking;

namespace OpenFarm.Application.FilamentTracking;

public sealed record EditFilamentCommand(
    Guid FilamentId,
    Guid VendorId,
    string Material,
    string MaterialType,
    IReadOnlyList<CreateFilamentVariantInput> NewVariants,
    IReadOnlyList<FilamentProfileAssignmentInput> ProfileAssignments,
    decimal? PricePerKg = null, bool UpdatePrice = false,
    IReadOnlyList<FilamentVariantPriceInput>? VariantPrices = null,
    decimal? LowStockGrams = null, bool UpdateLowStock = false,
    int? LowStockDays = null, bool UpdateLowStockDays = false);

/// <summary>Replaces a variant's price and thresholds. A supplied color name or hex replaces its current value.</summary>
public sealed record FilamentVariantPriceInput(Guid VariantId, decimal? PricePerKg, decimal? LowStockGrams = null,
    int? LowStockDays = null, string? ColorName = null, string? ColorHex = null);

/// <summary>
/// PUT /api/v1/filaments/{id} — updates vendor/material/type, adds colour variants and replaces profile
/// assignments in one save.
/// Assignments identify saved variants by ID and new variants by name, including the ones added here.
/// </summary>
public sealed class EditFilamentCommandHandler(IFilamentRepository filaments, IVendorRepository vendors,
    FilamentProfileAssignmentService assignments, IPrinterRepository printers, IProductionDispatcher dispatcher)
    : ICommandHandler<EditFilamentCommand, Filament>
{
    public async Task<Filament> HandleAsync(EditFilamentCommand command, CancellationToken cancellationToken)
    {
        var filament = await filaments.GetByIdAsync(command.FilamentId, cancellationToken)
            ?? throw new FilamentNotFoundException(command.FilamentId);
        var vendor = await vendors.GetByIdAsync(command.VendorId, cancellationToken)
            ?? throw new VendorNotFoundException(command.VendorId);

        var prices = command.VariantPrices ?? [];
        if (command.PricePerKg < 0 || prices.Any(p => p.PricePerKg < 0) || command.NewVariants.Any(v => v.PricePerKg < 0))
            throw new ArgumentOutOfRangeException(nameof(command), "Price must be non-negative.");
        if (command.LowStockGrams < 0 || prices.Any(p => p.LowStockGrams < 0) || command.NewVariants.Any(v => v.LowStockGrams < 0))
            throw new ArgumentOutOfRangeException(nameof(command), "Low stock threshold must be non-negative.");
        if (OutOfRange(command.LowStockDays) || prices.Any(p => OutOfRange(p.LowStockDays)) || command.NewVariants.Any(v => OutOfRange(v.LowStockDays)))
            throw new ArgumentOutOfRangeException(nameof(command), $"Low stock days must be 0 to {Filament.MaxLowStockDays}.");
        var variantsById = filament.Variants.ToDictionary(v => v.Id);
        var updates = prices.ToDictionary(p => p.VariantId);
        foreach (var id in updates.Keys)
            if (!variantsById.ContainsKey(id))
                throw new FilamentVariantNotFoundException(id);

        var names = new HashSet<string>(StringComparer.Ordinal);
        foreach (var variant in filament.Variants)
        {
            var name = updates.GetValueOrDefault(variant.Id)?.ColorName?.Trim() ?? variant.ColorName;
            if (!names.Add(name))
                throw new DuplicateFilamentVariantColorException(filament.Id, name);
        }

        if (command.UpdatePrice) filament.SetPricePerKg(command.PricePerKg);
        if (command.UpdateLowStock) filament.SetLowStockGrams(command.LowStockGrams);
        if (command.UpdateLowStockDays) filament.SetLowStockDays(command.LowStockDays);
        foreach (var price in prices)
        {
            var listed = variantsById[price.VariantId];
            listed.UpdateColor(price.ColorName, price.ColorHex);
            listed.SetPricePerKg(price.PricePerKg);
            listed.SetLowStockGrams(price.LowStockGrams);
            listed.SetLowStockDays(price.LowStockDays);
        }

        // Before ReplaceAsync: assignments are validated against the (possibly new) material type.
        filament.UpdateDetails(vendor.Id, command.Material, command.MaterialType);

        foreach (var variant in command.NewVariants)
        {
            var added = filament.AddVariant(variant.ColorName, variant.ColorHex);
            added.SetPricePerKg(variant.PricePerKg);
            added.SetLowStockGrams(variant.LowStockGrams);
            added.SetLowStockDays(variant.LowStockDays);
        }

        await assignments.ReplaceAsync(filament, command.ProfileAssignments, cancellationToken);
        await filaments.SaveChangesAsync(cancellationToken);
        foreach (var printer in await printers.ListAsync(cancellationToken)) dispatcher.RequestDispatchAttempt(printer.Id);
        return filament;
    }

    private static bool OutOfRange(int? days) => days is < 0 or > Filament.MaxLowStockDays;
}
