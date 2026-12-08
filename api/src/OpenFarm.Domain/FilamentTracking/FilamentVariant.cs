namespace OpenFarm.Domain.FilamentTracking;

public sealed class FilamentVariant
{
    public const string ColorHexPattern = "^#?[0-9a-fA-F]{6}$";
    private FilamentVariant(Guid id, Guid filamentId, string colorName, string colorHex, DateTimeOffset createdAtUtc)
    {
        Id = id;
        FilamentId = filamentId;
        ColorName = colorName;
        ColorHex = colorHex;
        CreatedAtUtc = createdAtUtc;
    }

    public decimal? PricePerKg { get; private set; }

    public void SetPricePerKg(decimal? price)
    {
        if (price < 0) throw new ArgumentOutOfRangeException(nameof(price), "Price must be non-negative.");
        PricePerKg = price;
    }

    /// <summary>Grams on hand below which this colour shows as low; null falls back to the filament's default.</summary>
    public decimal? LowStockGrams { get; private set; }

    public void SetLowStockGrams(decimal? grams)
    {
        if (grams < 0) throw new ArgumentOutOfRangeException(nameof(grams), "Low stock threshold must be non-negative.");
        LowStockGrams = grams;
    }

    /// <summary>Days left below which this colour shows as low; null falls back to the filament's default.</summary>
    public int? LowStockDays { get; private set; }

    public void SetLowStockDays(int? days)
    {
        if (days is < 0 or > Filament.MaxLowStockDays)
            throw new ArgumentOutOfRangeException(nameof(days), $"Low stock days must be 0 to {Filament.MaxLowStockDays}.");
        LowStockDays = days;
    }

    public Guid Id { get; }

    public Guid FilamentId { get; }

    public string ColorName { get; }

    public string ColorHex { get; }

    public DateTimeOffset CreatedAtUtc { get; }

    internal static FilamentVariant Create(Guid filamentId, string colorName, string colorHex)
    {
        if (string.IsNullOrWhiteSpace(colorName))
        {
            throw new ArgumentException("Color name is required.", nameof(colorName));
        }

        if (colorHex is null || !System.Text.RegularExpressions.Regex.IsMatch(colorHex.Trim(), ColorHexPattern))
        {
            throw new ArgumentException("Color hex must contain six hexadecimal digits, for example #12ab34.", nameof(colorHex));
        }

        return new FilamentVariant(Guid.NewGuid(), filamentId, colorName.Trim(),
            "#" + colorHex.Trim().TrimStart('#').ToLowerInvariant(), DateTimeOffset.UtcNow);
    }
}
