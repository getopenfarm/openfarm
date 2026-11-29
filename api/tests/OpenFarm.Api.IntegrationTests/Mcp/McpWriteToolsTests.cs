using System.Net.Http.Json;
using System.Text.Json;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using ModelContextProtocol.Client;
using ModelContextProtocol.Protocol;
using OpenFarm.Api.Endpoints.Maintenance;
using OpenFarm.Api.Endpoints.PrintJobs;
using OpenFarm.Api.IntegrationTests.Production;
using OpenFarm.Api.Mcp;
using OpenFarm.Domain.Printers;
using OpenFarm.Domain.Production;
using OpenFarm.Infrastructure.Persistence;

namespace OpenFarm.Api.IntegrationTests.Mcp;

public sealed class McpWriteToolsTests(McpTestFactory factory) : ProductionTestContext(factory), IClassFixture<McpTestFactory>
{
    private async Task<McpClient> ConnectAsync(HttpClient browser, params string[] permissions) =>
        await McpTestClient.ConnectAsync(Factory, (await McpTestClient.TokenAsync(browser, permissions)).Credential);

    private static JsonElement ErrorOf(CallToolResult result)
    {
        result.IsError.Should().BeTrue();
        return JsonDocument.Parse(((TextContentBlock)result.Content.Single()).Text).RootElement.GetProperty("error");
    }

    [Fact]
    public async Task RemovedQueueToolsAreUnavailable_ButCancelRemainsAvailable()
    {
        var browser = await ClientAsync();
        var run = await RunAsync(browser, (await PartAsync()).Id);
        var before = (await JobsAsync(run.Id)).Single();
        await using var client = await ConnectAsync(browser, "print-jobs:view", "print-jobs:reorder", "print-jobs:pin",
            "print-jobs:requeue", "print-jobs:remote-control", "print-jobs:cancel");
        var tools = await client.ListToolsAsync();
        tools.Select(t => t.Name).Should().BeEquivalentTo("openfarm_get_farm_overview", "openfarm_list_print_jobs", "openfarm_get_print_job", "openfarm_cancel_print_job");
        foreach (var name in new[] { "reorder_print_job", "pin_print_job", "requeue_print_job", "pause_print_job" })
        {
            foreach (var toolName in new[] { name, "openfarm_" + name })
            {
                McpTools.Find(toolName).Should().BeNull();
                var call = async () => await client.CallToolAsync(toolName, new Dictionary<string, object?> { ["jobId"] = before.Id });
                await call.Should().ThrowAsync<Exception>();
            }
        }
        var unchanged = (await JobsAsync(run.Id)).Single();
        unchanged.Status.Should().Be(before.Status);
        unchanged.AssignmentMode.Should().Be(before.AssignmentMode);
        unchanged.PinnedPrinterId.Should().Be(before.PinnedPrinterId);
        unchanged.QueuePosition.Should().Be(before.QueuePosition);
        unchanged.RequeuedAsJobId.Should().BeNull();
        var cancelled = await client.CallToolAsync("openfarm_cancel_print_job",
            new Dictionary<string, object?> { ["jobId"] = before.Id, ["expectedPhase"] = "Queued" });
        cancelled.IsError.Should().NotBe(true);
        (await JobsAsync(run.Id)).Single().Status.Should().Be(PrintJobStatus.Cancelled);
    }

    [Fact]
    public async Task CancelRefusesAJobThatWasSentToAPrinterAfterItWasRead()
    {
        var browser = await ClientAsync();
        var run = await RunAsync(browser, (await PartAsync()).Id);
        var jobId = (await JobsAsync(run.Id)).Single().Id;
        var printer = await PrinterAsync(manual: true);
        await using var client = await ConnectAsync(browser, "print-jobs:view", "print-jobs:cancel");

        var read = await client.CallToolAsync("openfarm_get_print_job", new Dictionary<string, object?> { ["jobId"] = jobId });
        read.IsError.Should().NotBe(true, string.Join("", read.Content.OfType<TextContentBlock>().Select(c => c.Text)));
        read.StructuredContent!.Value.GetProperty("phase").GetString().Should().Be("Queued");
        await AssignAsync(jobId, printer.Id, started: false);

        var error = ErrorOf(await client.CallToolAsync("openfarm_cancel_print_job",
            new Dictionary<string, object?> { ["jobId"] = jobId, ["expectedPhase"] = "queued" }));
        error.GetProperty("code").GetString().Should().Be("CONFLICT");
        error.GetProperty("currentPhase").GetString().Should().Be("Starting");
        (await JobsAsync(run.Id)).Single().Should().Match<PrintJob>(j => j.Status == PrintJobStatus.Queued && j.CancelRequestedAtUtc == null);

        var cancelled = await client.CallToolAsync("openfarm_cancel_print_job",
            new Dictionary<string, object?> { ["jobId"] = jobId, ["expectedPhase"] = "Starting" });
        cancelled.IsError.Should().NotBe(true);
        cancelled.StructuredContent!.Value.GetProperty("confirmed").GetBoolean().Should().BeTrue();
        ErrorOf(await client.CallToolAsync("openfarm_cancel_print_job",
            new Dictionary<string, object?> { ["jobId"] = jobId, ["expectedPhase"] = "Done" })).GetProperty("code").GetString().Should().Be("INVALID_INPUT");
    }

    [Fact]
    public async Task InvalidWriteInputComesBackAsInvalidInput()
    {
        var browser = await ClientAsync();
        await using var client = await ConnectAsync(browser, "maintenance:complete");

        var error = ErrorOf(await client.CallToolAsync("openfarm_complete_maintenance", new Dictionary<string, object?> { ["enrollmentIds"] = Array.Empty<Guid>() }));

        error.GetProperty("code").GetString().Should().Be("INVALID_INPUT");
        error.GetProperty("issues").GetArrayLength().Should().BeGreaterThan(0);
    }

    [Fact]
    public void WritesDeclareTheirEffects_AndPrinterActionsRequireReviewedConfirmation()
    {
        var writes = McpTools.All.Where(t => t.Tool.ProtocolTool.Annotations?.ReadOnlyHint != true).ToList();
        writes.Select(t => t.Name).Should().BeEquivalentTo("openfarm_mark_printers_ready", "openfarm_cancel_print_job", "openfarm_queue_production", "openfarm_create_library_folder", "openfarm_rename_library_folder",
            "openfarm_move_library_items", "openfarm_update_parts", "openfarm_save_assembly", "openfarm_save_fee_profile", "openfarm_save_cost_item", "openfarm_save_maintenance_task", "openfarm_assign_maintenance",
            "openfarm_complete_maintenance", "openfarm_register_spools");
        writes.Should().OnlyContain(t => t.Tool.ProtocolTool.Annotations!.DestructiveHint != null && t.Tool.ProtocolTool.Annotations.ReadOnlyHint == false);
        foreach (var name in new[] { "openfarm_cancel_print_job" })
        {
            var tool = McpTools.Find(name)!.Tool.ProtocolTool;
            tool.Description.Should().Contain("present").And.Contain("reviewed confirmation");
            tool.Annotations!.OpenWorldHint.Should().BeTrue();
        }
        McpTools.Find("openfarm_mark_printers_ready")!.Tool.ProtocolTool.Description.Should().Contain("the user says");
        McpTools.Find("openfarm_queue_production")!.Tool.ProtocolTool.Description.Should().Contain("after the user approved");
        McpInstructions.Text.Should().Contain("obtain reviewed confirmation").And.Contain("expectedPhase").And.Contain("openfarm_plan_production");
    }

    [Fact]
    public async Task MarkReady_ClearsOnlyThePlateTheUserSaw()
    {
        var browser = await ClientAsync();
        var seen = await AwaitingClearAsync();
        var changed = await AwaitingClearAsync();
        var idle = await PrinterAsync();
        await using var client = await ConnectAsync(browser, "printers:list", "printers:mark-ready");
        var read = (await client.CallToolAsync("openfarm_list_printers", new Dictionary<string, object?> { ["status"] = "AwaitingClear" })).StructuredContent!.Value;
        var since = read.GetProperty("printers").EnumerateArray().Single(p => p.GetProperty("printerId").GetGuid() == seen.Id).GetProperty("awaitingClearSinceUtc").GetDateTimeOffset();

        var result = await client.CallToolAsync("openfarm_mark_printers_ready", new Dictionary<string, object?>
        {
            ["printers"] = new object[]
            {
                new { printerId = seen.Id, awaitingClearSinceUtc = since },
                new { printerId = changed.Id, awaitingClearSinceUtc = since.AddMinutes(-5) },
                new { printerId = idle.Id, awaitingClearSinceUtc = since },
            },
        });

        result.IsError.Should().NotBe(true, string.Join("", result.Content.OfType<TextContentBlock>().Select(c => c.Text)));
        result.StructuredContent!.Value.GetProperty("printers").EnumerateArray().Select(r => r.GetProperty("outcome").GetString())
            .Should().Equal("Ready", "ChangedSinceRead", "NotAwaitingClear");
        (await PrinterStatusAsync(seen.Id)).Should().Be(PrinterStatus.Idle);
        (await PrinterStatusAsync(changed.Id)).Should().Be(PrinterStatus.AwaitingClear);
        using var scope = Factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<OpenFarmDbContext>();
        (await db.ActivityLogEntries.AsNoTracking().SingleAsync(a => a.EntityId == seen.Id.ToString() && a.EventType == "PrinterMarkedReady"))
            .Details!.Via!.Kind.Should().Be("Token");
    }

    [Fact]
    public async Task QueueProduction_QueuesThePlanOnce_AndRefusesAnAlteredToken()
    {
        var browser = await ClientAsync();
        var part = await PartAsync();
        await using var client = await ConnectAsync(browser, "production-runs:create");

        var plan = await client.CallToolAsync("openfarm_plan_production", new Dictionary<string, object?>
        {
            ["lines"] = new object[] { new { kind = "Part", id = part.Id, quantity = 3 } },
        });
        plan.IsError.Should().NotBe(true, string.Join("", plan.Content.OfType<TextContentBlock>().Select(c => c.Text)));
        var preview = plan.StructuredContent!.Value;
        preview.GetProperty("lines")[0].GetProperty("plates").GetInt32().Should().Be(3);
        var token = preview.GetProperty("planToken").GetString()!;
        await DemandCountAsync(part.Id).ContinueWith(t => t.Result.Should().Be(0));

        var first = await client.CallToolAsync("openfarm_queue_production", new Dictionary<string, object?> { ["planToken"] = token });
        var again = await client.CallToolAsync("openfarm_queue_production", new Dictionary<string, object?> { ["planToken"] = token });

        first.StructuredContent!.Value.GetProperty("lines")[0].GetProperty("outcome").GetString().Should().Be("Queued");
        again.StructuredContent!.Value.GetProperty("lines")[0].GetProperty("outcome").GetString().Should().Be("Queued");
        (await DemandCountAsync(part.Id)).Should().Be(1);
        ErrorOf(await client.CallToolAsync("openfarm_queue_production", new Dictionary<string, object?> { ["planToken"] = token[..^4] + "AAAA" }))
            .GetProperty("code").GetString().Should().Be("INVALID_INPUT");
    }

    [Fact]
    public async Task QueueProduction_CanMakeANamedRunOfSeveralLines()
    {
        var browser = await ClientAsync();
        var (a, b) = (await PartAsync(), await PartAsync());
        await using var client = await ConnectAsync(browser, "production-runs:create");

        var plan = (await client.CallToolAsync("openfarm_plan_production", new Dictionary<string, object?>
        {
            ["lines"] = new object[] { new { kind = "Part", id = a.Id, quantity = 2 }, new { kind = "part", id = b.Id, quantity = 1, basis = "plates" } },
            ["destination"] = "newRun",
            ["runName"] = "Market stall",
        })).StructuredContent!.Value;
        var queued = (await client.CallToolAsync("openfarm_queue_production", new Dictionary<string, object?> { ["planToken"] = plan.GetProperty("planToken").GetString() }))
            .StructuredContent!.Value;

        queued.GetProperty("run").GetString().Should().Be("Market stall");
        var run = await DetailAsync(browser, queued.GetProperty("productionRunId").GetGuid());
        run.Lines.Should().HaveCount(2);
    }

    [Fact]
    public async Task LibraryFeeMaintenanceAndSpoolWrites_LogLikeRest()
    {
        var browser = await ClientAsync();
        var part = await PartAsync();
        var printer = await PrinterAsync();
        await using var client = await ConnectAsync(browser, "library:manage", "parts:list", "parts:edit", "settings:fees:update",
            "maintenance:manage", "spools:register");

        var folder = (await client.CallToolAsync("openfarm_create_library_folder", new Dictionary<string, object?> { ["library"] = "parts", ["path"] = "Storage/Bins" })).StructuredContent!.Value;
        var again = (await client.CallToolAsync("openfarm_create_library_folder", new Dictionary<string, object?> { ["library"] = "parts", ["path"] = "storage/bins" })).StructuredContent!.Value;
        again.GetProperty("folderId").GetGuid().Should().Be(folder.GetProperty("folderId").GetGuid());
        folder.GetProperty("path").GetString().Should().Be("Storage/Bins");
        (await client.CallToolAsync("openfarm_move_library_items", new Dictionary<string, object?>
        { ["library"] = "parts", ["itemIds"] = new[] { part.Id }, ["toFolderId"] = folder.GetProperty("folderId").GetGuid() })).IsError.Should().NotBe(true);
        var tagged = await client.CallToolAsync("openfarm_update_parts", new Dictionary<string, object?>
        { ["updates"] = new object[] { new { partId = part.Id, addTags = BinsTag } } });
        tagged.IsError.Should().NotBe(true, string.Join("", tagged.Content.OfType<TextContentBlock>().Select(c => c.Text)));

        var fees = await client.CallToolAsync("openfarm_save_fee_profile", new Dictionary<string, object?>
        { ["name"] = $"Shop {Guid.NewGuid():N}", ["fees"] = new object[] { new { name = "Commission", type = "percent", amount = 18 }, new { name = "Order", type = "Fixed", amount = 0.5 } } });
        fees.StructuredContent!.Value.GetProperty("percentFees").GetDecimal().Should().Be(18);

        var task = (await client.CallToolAsync("openfarm_save_maintenance_task", new Dictionary<string, object?> { ["name"] = "Lubricate rods", ["everyPrintHours"] = 200 }))
            .StructuredContent!.Value.GetProperty("id").GetGuid();
        var assigned = (await client.CallToolAsync("openfarm_assign_maintenance", new Dictionary<string, object?> { ["taskId"] = task, ["printerIds"] = new[] { printer.Id } }))
            .StructuredContent!.Value;
        assigned.GetProperty("enrolled").GetArrayLength().Should().Be(1);

        Guid variantId;
        using (var scope = Factory.Services.CreateScope())
            variantId = await scope.ServiceProvider.GetRequiredService<OpenFarmDbContext>().FilamentVariants.Select(v => v.Id).FirstAsync();
        var spools = await client.CallToolAsync("openfarm_register_spools", new Dictionary<string, object?>
        { ["lines"] = new object[] { new { filamentVariantId = variantId, quantity = 2, spoolWeightGrams = 1000, price = 22 } }, ["supplier"] = "Shop" });
        spools.StructuredContent!.Value.GetProperty("count").GetInt32().Should().Be(2);

        using var check = Factory.Services.CreateScope();
        var events = await check.ServiceProvider.GetRequiredService<OpenFarmDbContext>().ActivityLogEntries.AsNoTracking()
            .Where(a => a.Details!.Via!.Kind == "Token").Select(a => a.EventType).ToListAsync();
        events.Should().Contain(["LibraryFolderCreated", "LibraryItemsMoved", "PartEdited", "FeeProfileCreated", "MaintenanceTaskCreated",
            "MaintenanceEnrolled", "SpoolRegistered"]);
    }

    [Fact]
    public async Task MaintenanceTasksHaveOneInterval_AndPrintersStartFromTheirOwnUsage()
    {
        var browser = await ClientAsync();
        var (a, b) = (await PrinterAsync(), await PrinterAsync());
        await using var client = await ConnectAsync(browser, "maintenance:manage");
        ValueTask<CallToolResult> Call(string tool, Dictionary<string, object?> args) => client.CallToolAsync(tool, args);
        async Task<IReadOnlyList<MaintenanceEnrollmentResponse>> EnrollmentsAsync(Guid taskId) =>
            (await browser.GetFromJsonAsync<MaintenanceEnrollmentsResponse>($"/api/v1/maintenance/enrollments?taskId={taskId}"))!.Items;

        var two = ErrorOf(await Call("openfarm_save_maintenance_task", new() { ["name"] = "Both", ["everyDays"] = 30, ["everyPrints"] = 50 }));
        two.GetProperty("code").GetString().Should().Be("INVALID_INPUT");
        two.GetProperty("issues")[0].GetProperty("message").GetString().Should().Be("Set exactly one interval.");
        ErrorOf(await Call("openfarm_save_maintenance_task", new() { ["name"] = "None" })).GetProperty("code").GetString().Should().Be("INVALID_INPUT");

        // Days: the cycle began that many days ago. A printer without usage still follows lastDoneAtUtc (default now).
        var days = (await Call("openfarm_save_maintenance_task", new() { ["name"] = $"Lens {Guid.NewGuid():N}", ["everyDays"] = 30 })).StructuredContent!.Value.GetProperty("id").GetGuid();
        (await Call("openfarm_assign_maintenance", new()
        { ["taskId"] = days, ["printerIds"] = new[] { a.Id, b.Id }, ["usage"] = new object[] { new { printerId = a.Id, usage = 12 } } })).IsError.Should().NotBe(true);
        var byDays = await EnrollmentsAsync(days);
        byDays.Single(e => e.PrinterId == a.Id).CycleStartedAtUtc.Should().BeCloseTo(DateTimeOffset.UtcNow.AddDays(-12), TimeSpan.FromMinutes(2));
        byDays.Single(e => e.PrinterId == b.Id).CycleStartedAtUtc.Should().BeCloseTo(DateTimeOffset.UtcNow, TimeSpan.FromMinutes(2));

        // Hours: each printer carries its own, and its due state follows.
        var hours = (await Call("openfarm_save_maintenance_task", new() { ["name"] = $"Rods {Guid.NewGuid():N}", ["everyPrintHours"] = 100 })).StructuredContent!.Value.GetProperty("id").GetGuid();
        (await Call("openfarm_assign_maintenance", new()
        {
            ["taskId"] = hours,
            ["printerIds"] = new[] { a.Id, b.Id },
            ["usage"] = new object[] { new { printerId = a.Id, usage = 85 }, new { printerId = b.Id, usage = 40 } },
        })).IsError.Should().NotBe(true);
        var byHours = await EnrollmentsAsync(hours);
        byHours.Single(e => e.PrinterId == a.Id).Should().Match<MaintenanceEnrollmentResponse>(e => e.CarryHours == 85 && e.State == "DueSoon");
        byHours.Single(e => e.PrinterId == b.Id).Should().Match<MaintenanceEnrollmentResponse>(e => e.CarryHours == 40 && e.State == "Ok");

        // Already assigned: only the printer with usage starts again.
        var again = (await Call("openfarm_assign_maintenance", new()
        { ["taskId"] = hours, ["printerIds"] = new[] { a.Id, b.Id }, ["usage"] = new object[] { new { printerId = a.Id, usage = 10 } } })).StructuredContent!.Value;
        again.GetProperty("enrolled").GetArrayLength().Should().Be(0);
        again.GetProperty("rebaselined").GetArrayLength().Should().Be(1);
        var restarted = await EnrollmentsAsync(hours);
        restarted.Single(e => e.PrinterId == a.Id).CarryHours.Should().Be(10);
        restarted.Single(e => e.PrinterId == b.Id).CarryHours.Should().Be(40);

        foreach (var usage in new[]
        {
            new object[] { new { printerId = Guid.NewGuid(), usage = 1 } },                    // not in printerIds
            [new { printerId = a.Id, usage = 1 }, new { printerId = a.Id, usage = 2 }],         // listed twice
            [new { printerId = a.Id, usage = -1 }],                                             // negative
        })
        {
            ErrorOf(await Call("openfarm_assign_maintenance", new() { ["taskId"] = hours, ["printerIds"] = new[] { a.Id }, ["usage"] = usage }))
                .GetProperty("code").GetString().Should().Be("INVALID_INPUT");
        }

        ErrorOf(await Call("openfarm_assign_maintenance", new() { ["taskId"] = days, ["printerIds"] = new[] { a.Id }, ["usage"] = new object[] { new { printerId = a.Id, usage = 1.5 } } }))
            .GetProperty("code").GetString().Should().Be("INVALID_INPUT");
    }

    [Fact]
    public async Task SaveAssemblyThenQuoteIt_WithATriedRule()
    {
        var browser = await ClientAsync();
        var part = await PartAsync();
        await using var client = await ConnectAsync(browser, "assemblies:create", "assemblies:edit", "assemblies:view", "settings:fees:read");

        var saved = await client.CallToolAsync("openfarm_save_assembly", new Dictionary<string, object?>
        {
            ["name"] = $"Kit {Guid.NewGuid():N}",
            ["lines"] = new object[] { new { kind = "part", id = part.Id, quantity = 2 } },
            ["pricingMode"] = "Price",
            ["pricingValue"] = 12,
        });
        saved.IsError.Should().NotBe(true, string.Join("", saved.Content.OfType<TextContentBlock>().Select(c => c.Text)));
        var assemblyId = saved.StructuredContent!.Value.GetProperty("assemblyId").GetGuid();

        var quote = (await client.CallToolAsync("openfarm_quote_assembly", new Dictionary<string, object?>
        { ["assemblyId"] = assemblyId, ["pricingMode"] = "markup", ["pricingValue"] = 100 })).StructuredContent!.Value;

        quote.GetProperty("pricing").GetString().Should().Be("Markup 100%");
        quote.GetProperty("profiles").GetArrayLength().Should().BeGreaterThan(0);
        quote.GetProperty("costs").EnumerateArray().Select(c => c.GetProperty("name").GetString()).Should().Contain("Filament");
    }

    [Fact]
    public async Task SaveCostItem_PricesByPackage_MergesEdits_AndFeedsAssemblyLines()
    {
        var browser = await ClientAsync();
        await using var client = await ConnectAsync(browser, "non-printed-components:view", "non-printed-components:create", "non-printed-components:edit",
            "assemblies:create", "assemblies:edit");
        var name = $"M3x8 screw {Guid.NewGuid():N}";

        var created = await client.CallToolAsync("openfarm_save_cost_item", new Dictionary<string, object?>
        { ["name"] = name, ["packagePrice"] = 12.5m, ["packageQuantity"] = 500, ["packageLabel"] = "Box of 500" });
        created.IsError.Should().NotBe(true, string.Join("", created.Content.OfType<TextContentBlock>().Select(c => c.Text)));
        var item = created.StructuredContent!.Value;
        var id = item.GetProperty("costItemId").GetGuid();
        item.GetProperty("unitPrice").GetDecimal().Should().Be(0.025m);
        item.GetProperty("pricingMode").GetString().Should().Be("Package");

        var found = (await client.CallToolAsync("openfarm_list_cost_items", new Dictionary<string, object?> { ["query"] = $"m3x8 {name[^32..]}" }))
            .StructuredContent!.Value.GetProperty("items");
        found.EnumerateArray().Select(i => i.GetProperty("costItemId").GetGuid()).Should().Equal(id);

        var edited = (await client.CallToolAsync("openfarm_save_cost_item", new Dictionary<string, object?> { ["costItemId"] = id, ["unitPrice"] = 0.03m }))
            .StructuredContent!.Value;
        edited.GetProperty("name").GetString().Should().Be(name);
        edited.GetProperty("pricingMode").GetString().Should().Be("Direct");
        edited.TryGetProperty("packagePrice", out _).Should().BeFalse();

        ErrorOf(await client.CallToolAsync("openfarm_save_cost_item", new Dictionary<string, object?> { ["costItemId"] = id, ["unitPrice"] = 1, ["packagePrice"] = 2 }))
            .GetProperty("code").GetString().Should().Be("INVALID_INPUT");

        var part = await PartAsync();
        var assembly = await client.CallToolAsync("openfarm_save_assembly", new Dictionary<string, object?>
        {
            ["name"] = $"Kit {Guid.NewGuid():N}",
            ["lines"] = new object[] { new { kind = "part", id = part.Id, quantity = 1 }, new { kind = "CostItem", id, quantity = 4 } },
        });
        assembly.IsError.Should().NotBe(true, string.Join("", assembly.Content.OfType<TextContentBlock>().Select(c => c.Text)));
        assembly.StructuredContent!.Value.GetProperty("lines").EnumerateArray().Should().Contain(l => l.GetProperty("id").GetGuid() == id);

        ErrorOf(await client.CallToolAsync("openfarm_save_cost_item", new Dictionary<string, object?> { ["costItemId"] = id, ["unit"] = "Gram" }))
            .GetProperty("code").GetString().Should().Be("INVALID_INPUT");

        using var check = Factory.Services.CreateScope();
        var events = await check.ServiceProvider.GetRequiredService<OpenFarmDbContext>().ActivityLogEntries.AsNoTracking()
            .Where(a => a.Details!.Via!.Kind == "Token" && a.EntityId == id.ToString()).Select(a => a.EventType).ToListAsync();
        events.Should().Contain(["NonPrintedComponentCreated", "NonPrintedComponentEdited"]);
    }

    private static readonly string[] BinsTag = ["bins"];

    private async Task<Printer> AwaitingClearAsync()
    {
        var printer = await PrinterAsync(state: "RUNNING");
        using var scope = Factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<OpenFarmDbContext>();
        (await db.Printers.SingleAsync(p => p.Id == printer.Id)).ObserveStatus("FINISH");
        await db.SaveChangesAsync();
        (await PrinterStatusAsync(printer.Id)).Should().Be(PrinterStatus.AwaitingClear);
        return printer;
    }

    private async Task<int> DemandCountAsync(Guid partId)
    {
        using var scope = Factory.Services.CreateScope();
        return await scope.ServiceProvider.GetRequiredService<OpenFarmDbContext>().ProductionDemands.CountAsync(d => d.TargetId == partId);
    }
}
