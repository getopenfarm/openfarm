using FluentAssertions;
using OpenFarm.Domain.FilamentTracking;

namespace OpenFarm.Domain.Tests.FilamentTracking;

public class FilamentTests
{
    [Fact]
    public void AddVariant_NormalizesCustomHexAndAllowsDifferentNamesWithTheSameColor()
    {
        var filament = Filament.Create(Guid.NewGuid(), "PLA", "PLA");
        var first = filament.AddVariant(" Jade ", " A1B2C3 ");
        var second = filament.AddVariant("Silk Jade", "#a1b2c3");

        first.ColorName.Should().Be("Jade");
        first.ColorHex.Should().Be("#a1b2c3");
        second.ColorHex.Should().Be(first.ColorHex);
        second.Id.Should().NotBe(first.Id);
        var duplicate = () => filament.AddVariant(" Jade ", "#ffffff");
        duplicate.Should().Throw<DuplicateFilamentVariantColorException>();
    }

    [Theory]
    [InlineData("")]
    [InlineData("#123")]
    [InlineData("#12345678")]
    [InlineData("#gggggg")]
    [InlineData("red")]
    public void AddVariant_RejectsInvalidCustomColors(string hex)
    {
        var filament = Filament.Create(Guid.NewGuid(), "PLA", "PLA");
        var act = () => filament.AddVariant("Custom", hex);
        act.Should().Throw<ArgumentException>();
        filament.Variants.Should().BeEmpty();
    }

    [Fact]
    public void UpdateDetails_ReplacesVendorMaterialAndType()
    {
        var filament = Filament.Create(Guid.NewGuid(), "PLA Basic", "PLA");
        var vendorId = Guid.NewGuid();

        filament.UpdateDetails(vendorId, "PETG HF", "PETG");

        filament.VendorId.Should().Be(vendorId);
        filament.Material.Should().Be("PETG HF");
        filament.MaterialType.Should().Be("PETG");
    }

    [Theory]
    [InlineData(" ", "PLA")]
    [InlineData("PLA Basic", "")]
    public void UpdateDetails_RejectsBlankMaterialOrType(string material, string materialType)
    {
        var filament = Filament.Create(Guid.NewGuid(), "PLA Basic", "PLA");

        var act = () => filament.UpdateDetails(Guid.NewGuid(), material, materialType);

        act.Should().Throw<ArgumentException>();
        filament.Material.Should().Be("PLA Basic");
    }
}
