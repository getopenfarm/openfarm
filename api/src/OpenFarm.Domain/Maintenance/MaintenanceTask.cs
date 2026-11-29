namespace OpenFarm.Domain.Maintenance;

/// <summary>
/// A maintenance definition shared by every printer enrolled in it. Due by exactly one interval: print hours, days or
/// prints.
/// </summary>
public sealed class MaintenanceTask
{
    public const int MaxNameLength = 120;
    public const int DefaultWarnAtPercent = 80;

    private MaintenanceTask(Guid id, string name, DateTimeOffset createdAtUtc)
    {
        Id = id;
        Name = name;
        CreatedAtUtc = createdAtUtc;
    }

    public Guid Id { get; }

    public string Name { get; private set; }

    public string? Notes { get; private set; }

    public decimal? EveryPrintHours { get; private set; }

    public int? EveryDays { get; private set; }

    public int? EveryPrints { get; private set; }

    /// <summary>Due soon from this share of the interval (1–99).</summary>
    public int WarnAtPercent { get; private set; }

    public DateTimeOffset CreatedAtUtc { get; }

    /// <summary>Exactly one of the three intervals is set.</summary>
    public static bool HasOneInterval(decimal? everyPrintHours, int? everyDays, int? everyPrints) =>
        (everyPrintHours is null ? 0 : 1) + (everyDays is null ? 0 : 1) + (everyPrints is null ? 0 : 1) == 1;

    public static MaintenanceTask Create(
        string name, string? notes, decimal? everyPrintHours, int? everyDays, int? everyPrints, int warnAtPercent = DefaultWarnAtPercent)
    {
        var task = new MaintenanceTask(Guid.NewGuid(), name, DateTimeOffset.UtcNow);
        task.Edit(name, notes, everyPrintHours, everyDays, everyPrints, warnAtPercent);
        return task;
    }

    public void Edit(string name, string? notes, decimal? everyPrintHours, int? everyDays, int? everyPrints, int warnAtPercent)
    {
        var trimmed = name?.Trim();
        if (string.IsNullOrEmpty(trimmed) || trimmed.Length > MaxNameLength)
        {
            throw new MaintenanceException($"Name is required and at most {MaxNameLength} characters.");
        }

        if (!HasOneInterval(everyPrintHours, everyDays, everyPrints))
        {
            throw new MaintenanceException("Set exactly one interval.");
        }

        if (everyPrintHours <= 0 || everyDays <= 0 || everyPrints <= 0)
        {
            throw new MaintenanceException("Intervals must be greater than 0.");
        }

        if (warnAtPercent is < 1 or > 99)
        {
            throw new MaintenanceException("Warn at must be 1–99 %.");
        }

        Name = trimmed;
        Notes = string.IsNullOrWhiteSpace(notes) ? null : notes.Trim();
        EveryPrintHours = everyPrintHours;
        EveryDays = everyDays;
        EveryPrints = everyPrints;
        WarnAtPercent = warnAtPercent;
    }
}
