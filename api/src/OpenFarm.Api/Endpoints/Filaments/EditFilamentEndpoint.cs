using FastEndpoints;
using FluentValidation;
using OpenFarm.Api.Processors;
using OpenFarm.Api.Security;
using OpenFarm.Application.FilamentTracking;
using OpenFarm.Domain.FilamentTracking;
using EditFilamentHandler = OpenFarm.Application.Common.ICommandHandler<OpenFarm.Application.FilamentTracking.EditFilamentCommand, OpenFarm.Domain.FilamentTracking.Filament>;

namespace OpenFarm.Api.Endpoints.Filaments;

public sealed class EditFilamentRequest : IActivityLoggable
{
    private decimal? _pricePerKg;
    public decimal? PricePerKg
    {
        get => _pricePerKg;
        set { _pricePerKg = value; HasPricePerKg = true; }
    }

    [System.Text.Json.Serialization.JsonIgnore]
    public bool HasPricePerKg { get; private set; }

    private decimal? _lowStockGrams;

    /// <summary>Default low-stock threshold for colours that have been stocked. Omit to keep it; null clears it.</summary>
    public decimal? LowStockGrams
    {
        get => _lowStockGrams;
        set { _lowStockGrams = value; HasLowStockGrams = true; }
    }

    [System.Text.Json.Serialization.JsonIgnore]
    public bool HasLowStockGrams { get; private set; }

    private int? _lowStockDays;

    /// <summary>Default low-stock threshold in days left, 0–365. Omit to keep it; null clears it.</summary>
    public int? LowStockDays
    {
        get => _lowStockDays;
        set { _lowStockDays = value; HasLowStockDays = true; }
    }

    [System.Text.Json.Serialization.JsonIgnore]
    public bool HasLowStockDays { get; private set; }

    /// <summary>Each listed variant's price and thresholds are replaced. Omit its color name or hex to keep that value.</summary>
    public IReadOnlyList<FilamentVariantPriceInput> VariantPrices { get; set; } = [];

    public Guid Id { get; set; }

    public Guid VendorId { get; set; }

    public string Material { get; set; } = string.Empty;

    public string MaterialType { get; set; } = string.Empty;

    public IReadOnlyList<CreateFilamentVariantRequest> NewVariants { get; set; } = [];

    public IReadOnlyList<FilamentProfileAssignmentInput> ProfileAssignments { get; set; } = [];

    public string EntityType => "Filament";

    public string EventType => "FilamentEdited";
}

public sealed class EditFilamentRequestValidator : AbstractValidator<EditFilamentRequest>
{
    public EditFilamentRequestValidator()
    {
        RuleFor(x => x.VendorId).NotEmpty();
        RuleFor(x => x.Material).NotEmpty();
        RuleFor(x => x.PricePerKg).GreaterThanOrEqualTo(0);
        RuleFor(x => x.LowStockGrams).GreaterThanOrEqualTo(0);
        RuleFor(x => x.LowStockDays).InclusiveBetween(0, Filament.MaxLowStockDays).When(x => x.LowStockDays is not null);
        RuleFor(x => x.VariantPrices).NotNull();
        RuleFor(x => x.VariantPrices).Must(p => p.Select(v => v.VariantId).Distinct().Count() == p.Count)
            .When(x => x.VariantPrices is not null);
        RuleForEach(x => x.VariantPrices).ChildRules(price =>
        {
            price.RuleFor(p => p.VariantId).NotEmpty();
            price.RuleFor(p => p.ColorName).NotEmpty().When(p => p.ColorName is not null);
            price.RuleFor(p => p.ColorHex).Must(hex =>
                System.Text.RegularExpressions.Regex.IsMatch(hex!.Trim(), FilamentVariant.ColorHexPattern))
                .When(p => p.ColorHex is not null);
            price.RuleFor(p => p.PricePerKg).GreaterThanOrEqualTo(0);
            price.RuleFor(p => p.LowStockGrams).GreaterThanOrEqualTo(0);
            price.RuleFor(p => p.LowStockDays).InclusiveBetween(0, Filament.MaxLowStockDays).When(p => p.LowStockDays is not null);
        });
        RuleFor(x => x.MaterialType).NotEmpty();
        RuleFor(x => x.NewVariants).NotNull();
        RuleFor(x => x.ProfileAssignments).NotNull();
        RuleForEach(x => x.NewVariants).ChildRules(variant =>
        {
            variant.RuleFor(v => v.ColorName).NotEmpty();
            variant.RuleFor(v => v.ColorHex).NotEmpty().Must(value => value is not null &&
                System.Text.RegularExpressions.Regex.IsMatch(value.Trim(), FilamentVariant.ColorHexPattern))
                .WithMessage("Color hex must contain six hexadecimal digits, for example #12ab34.");
            variant.RuleFor(v => v.PricePerKg).GreaterThanOrEqualTo(0);
            variant.RuleFor(v => v.LowStockGrams).GreaterThanOrEqualTo(0);
            variant.RuleFor(v => v.LowStockDays).InclusiveBetween(0, Filament.MaxLowStockDays).When(v => v.LowStockDays is not null);
        });
    }
}

/// <summary>PUT /api/v1/filaments/{id} — updates vendor/material/type, adds colour variants and replaces profile assignments in one all-or-nothing save. Existing variants can be updated by ID.</summary>
[Permission("filaments:assign-profiles")]
public sealed class EditFilamentEndpoint(EditFilamentHandler handler, IVendorRepository vendorRepository)
    : Endpoint<EditFilamentRequest, FilamentResponse>
{
    public override void Configure()
    {
        Put("/api/v1/filaments/{id}");
        Policies("Permission");
    }

    public override async Task HandleAsync(EditFilamentRequest req, CancellationToken ct)
    {
        req.Id = Route<Guid>("id");
        var command = new EditFilamentCommand(
            req.Id,
            req.VendorId,
            req.Material,
            req.MaterialType,
            req.NewVariants.Select(v => new CreateFilamentVariantInput(v.ColorName, v.ColorHex, v.PricePerKg, v.LowStockGrams, v.LowStockDays)).ToList(),
            req.ProfileAssignments, req.PricePerKg, req.HasPricePerKg, req.VariantPrices, req.LowStockGrams, req.HasLowStockGrams,
            req.LowStockDays, req.HasLowStockDays);

        var filament = await handler.HandleAsync(command, ct);
        var vendor = await vendorRepository.GetByIdAsync(filament.VendorId, ct);

        Response = FilamentResponse.FromDomain(filament, vendor?.Name ?? string.Empty);
    }
}
