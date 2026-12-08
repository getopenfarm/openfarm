namespace OpenFarm.Domain.FilamentTracking;

/// <summary>Compares catalog and wire colors without depending on casing or the optional hash prefix.</summary>
public static class FilamentColorHex
{
    public static bool Matches(string? left, string? right)
    {
        var a = Normalize(left);
        var b = Normalize(right);
        return a is not null && b is not null && string.Equals(a, b, StringComparison.OrdinalIgnoreCase);
    }

    public static string? Normalize(string? value)
    {
        var digits = value?.Trim().TrimStart('#');
        if (digits is null || digits.Length is not (6 or 8) || !digits.All(Uri.IsHexDigit)) return null;
        // Printer telemetry can include an alpha byte; physical color matching uses RGB.
        return "#" + digits[..6].ToLowerInvariant();
    }
}
