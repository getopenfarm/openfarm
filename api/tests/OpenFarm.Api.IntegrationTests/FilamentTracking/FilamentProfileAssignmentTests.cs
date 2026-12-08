using System.Net;
using System.Net.Http.Json;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using OpenFarm.Api.Endpoints.Filaments;
using OpenFarm.Api.Endpoints.Vendors;
using OpenFarm.Api.IntegrationTests.Production;
using OpenFarm.Application.FilamentTracking;
using OpenFarm.Application.Parts;
using OpenFarm.Application.Production;
using OpenFarm.Domain.Printers;
using OpenFarm.Domain.Profiles;
using OpenFarm.Domain.Parts;
using OpenFarm.Infrastructure.Persistence;

namespace OpenFarm.Api.IntegrationTests.FilamentTracking;

public class FilamentProfileAssignmentTests(ProductionTestFactory factory) : ProductionTestContext(factory), IClassFixture<ProductionTestFactory>
{
    [Fact]
    public async Task SameColorVariantsKeepSeparateProfilesAcrossCreateReadAndEdit()
    {
        var client = await ClientAsync();
        Guid firstProfileId, secondProfileId;
        using (var scope = Factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<OpenFarmDbContext>();
            var first = FilamentProfile.Create("Jade PLA", ProfileSourceFormat.OrcaSlicer, null,
                """{"filament_type":["PLA"],"nozzle_diameter":["0.4"]}""");
            var second = FilamentProfile.Create("Silk Jade PLA", ProfileSourceFormat.OrcaSlicer, null,
                """{"filament_type":["PLA"],"nozzle_diameter":["0.4"]}""");
            db.FilamentProfiles.AddRange(first, second);
            await db.SaveChangesAsync();
            firstProfileId = first.Id; secondProfileId = second.Id;
        }
        var vendor = (await (await client.PostAsJsonAsync("/api/v1/vendors", new CreateVendorRequest { Name = Guid.NewGuid().ToString() }))
            .Content.ReadFromJsonAsync<VendorResponse>())!;
        var created = await client.PostAsJsonAsync("/api/v1/filaments", new CreateFilamentRequest
        {
            VendorId = vendor.Id,
            Material = "PLA Basic",
            MaterialType = "PLA",
            Variants = [new() { ColorName = "Jade", ColorHex = " A1B2C3 " }, new() { ColorName = "Silk Jade", ColorHex = "#a1b2c3" }],
            ProfileAssignments = [new("Bambu", "P1S", 0.4m, firstProfileId, ColorName: "Jade"),
                new("Bambu", "P1S", 0.4m, secondProfileId, ColorName: "Silk Jade")],
        });
        created.StatusCode.Should().Be(HttpStatusCode.Created, await created.Content.ReadAsStringAsync());
        var filament = (await created.Content.ReadFromJsonAsync<FilamentResponse>())!;
        filament.Variants.Select(v => v.ColorHex).Should().OnlyContain(hex => hex == "#a1b2c3");
        var jade = filament.Variants.Single(v => v.ColorName == "Jade");
        var silk = filament.Variants.Single(v => v.ColorName == "Silk Jade");
        var route = $"/api/v1/filaments/{filament.Id}/profile-assignments";
        var read = (await client.GetFromJsonAsync<FilamentProfileAssignmentsResponse>(route))!;
        read.Assignments.Should().Contain(a => a.FilamentVariantId == jade.Id && a.FilamentProfileId == firstProfileId);
        read.Assignments.Should().Contain(a => a.FilamentVariantId == silk.Id && a.FilamentProfileId == secondProfileId);
        // A new same-color variant and existing ID references can be saved together.
        var saved = await client.PutAsJsonAsync($"/api/v1/filaments/{filament.Id}", new EditFilamentRequest
        {
            VendorId = vendor.Id,
            Material = filament.Material,
            MaterialType = filament.MaterialType,
            NewVariants = [new() { ColorName = "Matte Jade", ColorHex = "#A1B2C3" }],
            ProfileAssignments = [new("Bambu", "P1S", 0.4m, secondProfileId, FilamentVariantId: jade.Id),
                new("Bambu", "P1S", 0.4m, secondProfileId, FilamentVariantId: silk.Id),
                new("Bambu", "P1S", 0.4m, firstProfileId, ColorName: "Matte Jade")],
        });
        saved.StatusCode.Should().Be(HttpStatusCode.OK, await saved.Content.ReadAsStringAsync());
        var updated = (await saved.Content.ReadFromJsonAsync<FilamentResponse>())!;
        var matte = updated.Variants.Single(v => v.ColorName == "Matte Jade");
        var listed = (await client.GetFromJsonAsync<ListFilamentsResponse>("/api/v1/filaments"))!.Filaments.Single(f => f.Id == filament.Id);
        listed.ProfileAssignments.Should().HaveCount(3);
        listed.ProfileAssignments.Should().Contain(a => a.FilamentVariantId == matte.Id && a.FilamentProfileId == firstProfileId);
        using (var scope = Factory.Services.CreateScope())
        {
            var row = await scope.ServiceProvider.GetRequiredService<IFilamentRepository>().GetByIdAsync(filament.Id, default);
            row!.ResolveProfileId("Bambu", "P1S", 0.4m, jade.Id).Should().Be(secondProfileId);
            row.ResolveProfileId("Bambu", "P1S", 0.4m, silk.Id).Should().Be(secondProfileId);
            row.ResolveProfileId("Bambu", "P1S", 0.4m, matte.Id).Should().Be(firstProfileId);
        }
        var invalidCreate = await client.PostAsJsonAsync("/api/v1/filaments", new CreateFilamentRequest
        {
            VendorId = vendor.Id,
            Material = "Invalid custom color",
            MaterialType = "PLA",
            Variants = [new() { ColorName = "Invalid", ColorHex = "#gggggg" }],
        });
        invalidCreate.StatusCode.Should().Be(HttpStatusCode.BadRequest);
        var invalidEdit = await client.PutAsJsonAsync($"/api/v1/filaments/{filament.Id}", new EditFilamentRequest
        {
            VendorId = vendor.Id,
            Material = filament.Material,
            MaterialType = filament.MaterialType,
            NewVariants = [new() { ColorName = "Invalid", ColorHex = "#12345678" }],
            ProfileAssignments = listed.ProfileAssignments,
        });
        invalidEdit.StatusCode.Should().Be(HttpStatusCode.BadRequest);
        // An old client's ambiguous hex must be rejected without replacing the saved assignments.
        var rejected = await client.PutAsJsonAsync($"/api/v1/filaments/{filament.Id}", new EditFilamentRequest
        {
            VendorId = vendor.Id,
            Material = filament.Material,
            MaterialType = filament.MaterialType,
            ProfileAssignments = [new("Bambu", "P1S", 0.4m, firstProfileId, "#a1b2c3")],
        });
        rejected.StatusCode.Should().Be(HttpStatusCode.UnprocessableEntity);
        (await client.GetFromJsonAsync<FilamentProfileAssignmentsResponse>(route))!.Assignments.Should().HaveCount(3);
    }

    [Fact]
    public async Task FleetGroupsReportedHardwareAndRetainsOfflineNozzlesWithoutUsingProfiles()
    {
        var client = await ClientAsync();
        using (var scope = Factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<OpenFarmDbContext>();
            foreach (var diameter in new[] { 0.4m, 0.4m, 0.6m })
            {
                var printer = Printer.Create("P1S", "Bambu", "P1S", "127.0.0.1", Guid.NewGuid().ToString());
                printer.ObserveNozzle(diameter, DateTimeOffset.UtcNow);
                printer.MarkUnreachable();
                db.Printers.Add(printer);
            }
            var different = Printer.Create("X1C", "Bambu", "X1C", "127.0.0.1", Guid.NewGuid().ToString());
            different.ObserveNozzle(0.6m, DateTimeOffset.UtcNow);
            db.Printers.Add(different);
            db.Printers.Add(Printer.Create("Unknown nozzle", "Bambu", "A1", "127.0.0.1", Guid.NewGuid().ToString()));
            await db.SaveChangesAsync();
        }
        var fleet = await client.GetFromJsonAsync<FilamentAssignmentFleet>("/api/v1/filaments/profile-assignment-fleet");
        fleet!.Variants.Should().Contain(v => v.ModelCode == "P1S" && v.NozzleDiameterMm == 0.4m && v.PrinterCount == 2);
        fleet.Variants.Should().Contain(v => v.ModelCode == "P1S" && v.NozzleDiameterMm == 0.6m && v.PrinterCount == 1);
        fleet.Variants.Should().Contain(v => v.ModelCode == "X1C" && v.NozzleDiameterMm == 0.6m && v.PrinterCount == 1);
        fleet.PrintersAwaitingNozzle.Should().Contain("Unknown nozzle");
    }

    [Fact]
    public async Task IncompleteInventorySaves_AssignmentsReplaceAtomicallyAndRetainIdentity()
    {
        var client = await ClientAsync();
        Guid firstId, secondId;
        using (var scope = Factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<OpenFarmDbContext>();
            var first = FilamentProfile.Create("PLA 0.4", ProfileSourceFormat.OrcaSlicer, null,
                """{"filament_type":["PLA"],"nozzle_diameter":["0.4"]}""");
            var second = FilamentProfile.Create("Black PLA 0.4", ProfileSourceFormat.OrcaSlicer, null,
                """{"filament_type":["PLA"],"nozzle_diameter":["0.4"]}""");
            db.FilamentProfiles.AddRange(first, second);
            await db.SaveChangesAsync();
            firstId = first.Id; secondId = second.Id;
        }
        var vendorResponse = await client.PostAsJsonAsync("/api/v1/vendors", new CreateVendorRequest { Name = Guid.NewGuid().ToString() });
        var vendor = (await vendorResponse.Content.ReadFromJsonAsync<VendorResponse>())!;
        var created = await client.PostAsJsonAsync("/api/v1/filaments", new CreateFilamentRequest
        {
            VendorId = vendor.Id,
            Material = "PLA Basic",
            MaterialType = "PLA",
            Variants = [new() { ColorName = "Black", ColorHex = "#000000" }],
        });
        created.StatusCode.Should().Be(HttpStatusCode.Created);
        var filament = (await created.Content.ReadFromJsonAsync<FilamentResponse>())!;
        filament.ProfileAssignments.Should().BeEmpty();
        var route = $"/api/v1/filaments/{filament.Id}/profile-assignments";
        var editRoute = $"/api/v1/filaments/{filament.Id}";
        var saved = await client.PutAsJsonAsync(editRoute, new EditFilamentRequest
        {
            VendorId = filament.VendorId,
            Material = filament.Material,
            MaterialType = filament.MaterialType,
            ProfileAssignments = [new("Bambu", "P1S", 0.4m, firstId), new("Bambu", "P1S", 0.4m, secondId, "#000000")],
        });
        saved.StatusCode.Should().Be(HttpStatusCode.OK, await saved.Content.ReadAsStringAsync());
        Guid originalId;
        using (var scope = Factory.Services.CreateScope())
        {
            var row = await scope.ServiceProvider.GetRequiredService<IFilamentRepository>().GetByIdAsync(filament.Id, default);
            originalId = row!.ProfileAssignments.Single(a => a.FilamentVariantId is null).Id;
        }
        saved = await client.PutAsJsonAsync(editRoute, new EditFilamentRequest { VendorId = filament.VendorId, Material = filament.Material, MaterialType = filament.MaterialType, ProfileAssignments = [new("Bambu", "P1S", 0.4m, secondId)] });
        saved.StatusCode.Should().Be(HttpStatusCode.OK, await saved.Content.ReadAsStringAsync());
        using (var scope = Factory.Services.CreateScope())
        {
            var row = await scope.ServiceProvider.GetRequiredService<IFilamentRepository>().GetByIdAsync(filament.Id, default);
            row!.ProfileAssignments.Should().ContainSingle().Which.Id.Should().Be(originalId);
            row.ResolveProfileId("Bambu", "P1S", 0.4m, filament.Variants[0].Id).Should().Be(secondId);
        }
        var rejected = await client.PutAsJsonAsync(editRoute, new EditFilamentRequest
        { VendorId = filament.VendorId, Material = filament.Material, MaterialType = filament.MaterialType, ProfileAssignments = [new("Bambu", "P1S", 0.4m, firstId), new("Bambu", "P1S", 0.6m, secondId)] });
        rejected.StatusCode.Should().Be(HttpStatusCode.UnprocessableEntity);
        var retained = (await client.GetFromJsonAsync<FilamentProfileAssignmentsResponse>(route))!;
        retained.Assignments.Should().ContainSingle().Which.FilamentProfileId.Should().Be(secondId);
        retained.Issues.Should().BeEmpty();
        using (var scope = Factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<OpenFarmDbContext>();
            (await db.FilamentProfiles.SingleAsync(p => p.Id == secondId)).MarkStale();
            await db.SaveChangesAsync();
        }
        (await client.GetFromJsonAsync<FilamentProfileAssignmentsResponse>(route))!.Issues.Should().ContainSingle();
    }

    // Production only ever slices with the pinned slicer's own presets, so a preset of the other engine is not an
    // assignment the farm could use: it is refused when saved, with a stable code, and nothing is stored.
    [Fact]
    public async Task AssignmentOfAnotherEnginesPresetIsRejectedAndNothingIsSaved()
    {
        var client = await ClientAsync();
        Guid profileId;
        using (var scope = Factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<OpenFarmDbContext>();
            var imported = FilamentProfile.Create("Imported Bambu PLA", ProfileSourceFormat.BambuStudio, null,
                """{"filament_type":["PLA"],"nozzle_diameter":["0.4"]}""");
            db.FilamentProfiles.Add(imported);
            await db.SaveChangesAsync();
            profileId = imported.Id;
        }
        var vendor = (await (await client.PostAsJsonAsync("/api/v1/vendors", new CreateVendorRequest { Name = Guid.NewGuid().ToString() }))
            .Content.ReadFromJsonAsync<VendorResponse>())!;
        var created = await client.PostAsJsonAsync("/api/v1/filaments", new CreateFilamentRequest
        {
            VendorId = vendor.Id,
            Material = "PLA Basic",
            MaterialType = "PLA",
            Variants = [new() { ColorName = "Black", ColorHex = "#000000" }],
        });
        var filament = (await created.Content.ReadFromJsonAsync<FilamentResponse>())!;

        var save = await client.PutAsJsonAsync($"/api/v1/filaments/{filament.Id}", new EditFilamentRequest
        {
            VendorId = filament.VendorId,
            Material = filament.Material,
            MaterialType = filament.MaterialType,
            ProfileAssignments = [new("Bambu", "P1S", 0.4m, profileId)],
        });

        save.StatusCode.Should().Be(HttpStatusCode.UnprocessableEntity);
        var problem = await save.Content.ReadFromJsonAsync<System.Text.Json.JsonElement>();
        problem.GetProperty("code").GetString().Should().Be("UnsupportedOrigin");
        problem.GetProperty("detail").GetString().Should().Contain("its own profiles only");
        (await client.GetFromJsonAsync<FilamentProfileAssignmentsResponse>($"/api/v1/filaments/{filament.Id}/profile-assignments"))!
            .Assignments.Should().BeEmpty();
    }

    [Fact]
    public async Task PreslicedProductionRequiresTrackedAssignmentsAndFreshNozzleConfirmation()
    {
        var client = await ClientAsync();
        var part = await PartAsync();
        var printer = await PrinterAsync();
        var run = await RunAsync(client, part.Id, pinned: printer.Id);
        var job = (await JobsAsync(run.Id)).Single();
        (await client.GetAsync($"/api/v1/print-jobs/{job.Id}/file")).StatusCode.Should().Be(HttpStatusCode.OK);
        using (var scope = Factory.Services.CreateScope())
        {
            var content = await scope.ServiceProvider.GetRequiredService<IJobFileResolver>().ResolveAsync(part, job, printer.Id, 0.4m, default);
            content.Bytes.Should().NotBeEmpty();
            var db = scope.ServiceProvider.GetRequiredService<OpenFarmDbContext>();
            var filament = await db.Filaments.Include(f => f.ProfileAssignments).SingleAsync(f => f.ProfileAssignments.Any(a => a.Brand == "System"));
            filament.ReplaceProfileAssignments([]);
            await db.SaveChangesAsync();
        }
        using (var scope = Factory.Services.CreateScope())
        {
            var act = () => scope.ServiceProvider.GetRequiredService<IJobFileResolver>().ResolveAsync(part, job, printer.Id, 0.4m, default);
            await act.Should().ThrowAsync<SlicingProfileUnconfiguredException>().WithMessage("*Assign a profile*");
        }
        (await client.GetAsync($"/api/v1/print-jobs/{job.Id}/file")).StatusCode.Should().Be(HttpStatusCode.UnprocessableEntity);
        var queue = await client.GetFromJsonAsync<OpenFarm.Api.Endpoints.PrintJobs.ListQueueJobsResponse>("/api/v1/print-jobs");
        queue!.Items.Should().Contain(j => j.JobId == job.Id && j.IsBlocked && j.BlockingReason!.Contains("/filament/", StringComparison.Ordinal));
        using (var scope = Factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<OpenFarmDbContext>();
            (await db.Printers.SingleAsync(p => p.Id == printer.Id)).BeginConnection();
            await db.SaveChangesAsync();
        }
        using (var scope = Factory.Services.CreateScope())
        {
            var act = () => scope.ServiceProvider.GetRequiredService<IJobFileResolver>().ResolveAsync(part, job, printer.Id, 0.4m, default);
            await act.Should().ThrowAsync<SlicingProfileUnconfiguredException>().WithMessage("*current telemetry*");
        }
    }
}
