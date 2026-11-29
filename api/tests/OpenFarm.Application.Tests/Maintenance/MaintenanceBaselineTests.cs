using FluentAssertions;
using OpenFarm.Application.Maintenance;
using OpenFarm.Domain.Maintenance;

namespace OpenFarm.Application.Tests.Maintenance;

public class MaintenanceBaselineTests
{
    private static readonly DateTimeOffset Now = new(2026, 11, 29, 10, 0, 0, TimeSpan.Zero);

    private static MaintenanceTask Task(decimal? hours = null, int? days = null, int? prints = null) =>
        MaintenanceTask.Create("Lubricate rods", null, hours, days, prints);

    [Fact]
    public void Days_StartTheCycleThatManyDaysAgo_AndZeroStartsNow()
    {
        MaintenanceBaseline.FromUsage(Task(days: 30), 12, Now).Should().Be(new MaintenanceBaseline(Now.AddDays(-12), 0, 0));
        MaintenanceBaseline.FromUsage(Task(days: 30), 0, Now).Should().Be(new MaintenanceBaseline(null, 0, 0));
    }

    [Fact]
    public void Hours_AreCarriedFromNow_AndMayBeFractional()
    {
        MaintenanceBaseline.FromUsage(Task(hours: 100), 85.5m, Now).Should().Be(new MaintenanceBaseline(null, 85.5m, 0));
    }

    [Fact]
    public void Prints_AreCarriedFromNow()
    {
        MaintenanceBaseline.FromUsage(Task(prints: 50), 20, Now).Should().Be(new MaintenanceBaseline(null, 0, 20));
    }

    [Theory]
    [InlineData(null, 30, null, -1)]
    [InlineData(100, null, null, -0.5)]
    [InlineData(null, 30, null, 1.5)]
    [InlineData(null, null, 50, 2.5)]
    public void NegativeUsage_AndPartialDaysOrPrints_AreRefused(int? hours, int? days, int? prints, double usage)
    {
        var act = () => MaintenanceBaseline.FromUsage(Task(hours, days, prints), (decimal)usage, Now);

        act.Should().Throw<MaintenanceException>();
    }
}
