using System.Net;
using System.Net.Http.Json;
using FluentAssertions;
using Microsoft.Extensions.DependencyInjection;
using OpenFarm.Api.Endpoints.PrintJobs;
using OpenFarm.Application.Production;
using OpenFarm.Domain.Production;
using OpenFarm.Infrastructure.Production;

namespace OpenFarm.Api.IntegrationTests.Production;

public class QueueOrderingAndPinningTests(ProductionTestFactory factory) : ProductionTestContext(factory), IClassFixture<ProductionTestFactory>
{
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task CancelQueuedJob_RemovesItFromQueue_AndPreservesHistory(bool backfill)
    {
        var client = await ClientAsync();
        var part = await PartAsync();
        var run = await RunAsync(client, part.Id, backfill ? null : 2);
        if (backfill)
        {
            // Unlimited runs create jobs lazily; seed one waiting for dispatch/retry.
            using var scope = Factory.Services.CreateScope();
            var repository = scope.ServiceProvider.GetRequiredService<IPrintJobRepository>();
            var job = PrintJob.Create("Test part", run.Lines[0].Requirements[0].Id,
                1024, 1, AssignmentMode.Unassigned, null, part.RevisionHash, part.RevisionNumber, []);
            await repository.AddAsync(job, default);
            await repository.SaveChangesAsync(default);
        }
        var jobs = await JobsAsync(run.Id);
        var id = jobs[0].Id;
        var view = backfill ? "backfill" : "queue";
        var before = await client.GetFromJsonAsync<ListQueueJobsResponse>($"/api/v1/print-jobs?view={view}&pageSize=1000");
        before!.Items.Should().Contain(j => j.JobId == id);

        await PostAsync(client, $"/api/v1/print-jobs/{id}/cancel");

        var after = await client.GetFromJsonAsync<ListQueueJobsResponse>($"/api/v1/print-jobs?view={view}&pageSize=1000");
        after!.Items.Should().NotContain(j => j.JobId == id);
        after.TotalCount.Should().Be(before.TotalCount - 1);
        (await client.GetFromJsonAsync<PrintJobResponse>($"/api/v1/print-jobs/{id}"))!.Status.Should().Be("Cancelled");
        (await JobsAsync(run.Id)).Should().Contain(j => j.Id == id && j.Status == PrintJobStatus.Cancelled);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task QueueFiltersBeforePagination_AndCountsAllStatuses(bool backfill)
    {
        var client = await ClientAsync();
        var part = await PartAsync();
        var run = await RunAsync(client, part.Id, backfill ? null : 6);
        using (var scope = Factory.Services.CreateScope())
        {
            var repository = scope.ServiceProvider.GetRequiredService<IPrintJobRepository>();
            var jobs = (await repository.ListByProductionRunIdAsync(run.Id, default)).ToList();
            if (backfill)
            {
                for (var i = 0; i < 6; i++)
                {
                    var job = PrintJob.Create("Test part", run.Lines[0].Requirements[0].Id,
                        1024 * (i + 1), 1, AssignmentMode.Unassigned, null, part.RevisionHash, part.RevisionNumber, []);
                    await repository.AddAsync(job, default);
                    jobs.Add(job);
                }
            }
            jobs[1].MarkStarted();
            jobs[2].MarkStarted(); jobs[2].MarkPaused();
            jobs[3].MarkStarted(); jobs[3].MarkCompleted();
            jobs[4].MarkStarted(); jobs[4].MarkFailed("Test failure");
            jobs[5].MarkCancelled();
            await repository.SaveChangesAsync(default);
        }
        var view = backfill ? "backfill" : "queue";
        var url = $"/api/v1/print-jobs?view={view}&search={Uri.EscapeDataString(part.Name.ToUpperInvariant())}&pageSize=1";
        var inProgress = await client.GetFromJsonAsync<ListQueueJobsResponse>($"{url}&status=InProgress&page=2");
        inProgress!.TotalCount.Should().Be(2);
        inProgress.Items.Should().ContainSingle(j => j.Status == "Paused");
        inProgress.StatusCounts.Should().HaveCount(6);
        inProgress.StatusCounts.Values.Should().OnlyContain(count => count == 1);
        foreach (var status in Enum.GetNames<PrintJobStatus>())
        {
            var filtered = await client.GetFromJsonAsync<ListQueueJobsResponse>($"{url}&status={status}");
            filtered!.TotalCount.Should().Be(1);
            filtered.Items.Should().ContainSingle(j => j.Status == status);
        }
        var legacy = await client.GetFromJsonAsync<ListQueueJobsResponse>(url);
        legacy!.TotalCount.Should().Be(5);
        var noMatch = await client.GetFromJsonAsync<ListQueueJobsResponse>($"/api/v1/print-jobs?view={view}&status=InProgress&search=never-matches-%25");
        noMatch!.TotalCount.Should().Be(0);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task QueuePagesWaitingByPriorityAndCompletedByEndTime(bool backfill)
    {
        var client = await ClientAsync();
        var part = await PartAsync();
        var run = await RunAsync(client, part.Id, backfill ? null : 5);
        List<PrintJob> jobs;
        using (var scope = Factory.Services.CreateScope())
        {
            var repository = scope.ServiceProvider.GetRequiredService<IPrintJobRepository>();
            jobs = (await repository.ListByProductionRunIdAsync(run.Id, default)).ToList();
            if (backfill)
            {
                for (var position = 1; position <= 5; position++)
                {
                    var job = PrintJob.Create(part.Name, run.Lines[0].Requirements[0].Id, position,
                        1, AssignmentMode.Unassigned, null, part.RevisionHash, part.RevisionNumber, []);
                    await repository.AddAsync(job, default);
                    jobs.Add(job);
                }
            }
            var end = DateTimeOffset.UtcNow.AddMinutes(1);
            jobs[0].MarkStarted(); jobs[0].MarkCompleted(end.AddMinutes(1));
            jobs[2].MarkStarted(); jobs[2].MarkCompleted(end.AddMinutes(2));
            jobs[4].MarkStarted(); jobs[4].MarkCompleted(end);
            await repository.SaveChangesAsync(default);
        }

        var view = backfill ? "backfill" : "queue";
        var path = $"/api/v1/print-jobs?view={view}&includeMatching=false&search={Uri.EscapeDataString(part.Name)}";
        var waiting = await client.GetFromJsonAsync<ListQueueJobsResponse>($"{path}&status=Queued");
        waiting!.Items.Select(item => item.JobId).Should().Equal(jobs[1].Id, jobs[3].Id);

        var newest = await client.GetFromJsonAsync<ListQueueJobsResponse>($"{path}&status=Completed&pageSize=1");
        newest!.TotalCount.Should().Be(3);
        newest.Items.Select(item => item.JobId).Should().Equal(jobs[2].Id);
        var next = await client.GetFromJsonAsync<ListQueueJobsResponse>($"{path}&status=Completed&pageSize=1&page=2");
        next!.Items.Select(item => item.JobId).Should().Equal(jobs[0].Id);
    }

    [Theory]
    [InlineData("unknown")]
    [InlineData("1")]
    [InlineData("")]
    public async Task QueueRejectsInvalidStatus(string status)
    {
        var client = await ClientAsync();
        var response = await client.GetAsync($"/api/v1/print-jobs?status={status}");
        response.StatusCode.Should().Be(HttpStatusCode.BadRequest);
    }

    [Fact]
    public async Task QueueCanSkipPrinterMatchingAndStillDiagnoseTheJob()
    {
        var client = await ClientAsync();
        var part = await PartAsync();
        var printer = await PrinterAsync(state: "FINISH");
        var run = await RunAsync(client, part.Id, pinned: printer.Id);
        var job = (await JobsAsync(run.Id)).Single();
        var path = $"/api/v1/print-jobs?view=queue&status=Queued&search={Uri.EscapeDataString(part.Name)}";

        var matchingPage = await client.GetFromJsonAsync<ListQueueJobsResponse>(path);
        var page = await client.GetFromJsonAsync<ListQueueJobsResponse>($"{path}&includeMatching=false");
        var matchingRow = matchingPage!.Items.Should().ContainSingle().Subject;
        var row = page!.Items.Should().ContainSingle().Subject;
        matchingRow.IsBlocked.Should().BeTrue();
        matchingRow.BlockingReason.Should().Contain(printer.Name).And.Contain("Printer availability");
        row.Should().BeEquivalentTo(matchingRow, options => options
            .Excluding(item => item.IsBlocked).Excluding(item => item.BlockingReason));
        row.IsBlocked.Should().BeFalse();
        row.BlockingReason.Should().BeNull();
        page.TotalCount.Should().Be(matchingPage.TotalCount);
        page.StatusCounts.Should().BeEquivalentTo(matchingPage.StatusCounts);

        var diagnostics = await client.GetFromJsonAsync<JobMatchingDiagnostics>($"/api/v1/print-jobs/{job.Id}/matching-diagnostics");
        diagnostics!.Outcome.Should().Be("Blocked");
        diagnostics.Summary.Should().Be(matchingRow.BlockingReason);
    }

    [Fact]
    public async Task Reorder_ChangesMatcherOrder_AndPinnedUnclearedPrinterStaysBlocked()
    {
        var client = await ClientAsync();
        var part = await PartAsync();
        var run = await RunAsync(client, part.Id, 2);
        var jobs = await JobsAsync(run.Id);
        var response = await client.PostAsJsonAsync($"/api/v1/print-jobs/{jobs[1].Id}/reorder", new { afterJobId = (Guid?)null });
        response.EnsureSuccessStatusCode();
        using (var scope = Factory.Services.CreateScope())
        {
            var candidates = await scope.ServiceProvider.GetRequiredService<ProductionDispatchQueryService>().GetUnassignedCandidatesAsync(default);
            candidates[0].JobId.Should().Be(jobs[1].Id);
        }
        var printer = await PrinterAsync(state: "FINISH");
        response = await client.PostAsJsonAsync($"/api/v1/print-jobs/{jobs[1].Id}/pin", new { printerId = printer.Id });
        response.EnsureSuccessStatusCode();
        var queue = await client.GetFromJsonAsync<ListQueueJobsResponse>("/api/v1/print-jobs?view=queue&pageSize=1000");
        queue!.Items.Should().Contain(j => j.JobId == jobs[1].Id && j.IsBlocked);
        await AssignAsync(jobs[0].Id, printer.Id);
        response = await client.PostAsJsonAsync($"/api/v1/print-jobs/{jobs[0].Id}/reorder", new { afterJobId = (Guid?)null });
        response.StatusCode.Should().Be(HttpStatusCode.Conflict);
        response = await client.PostAsJsonAsync($"/api/v1/print-jobs/{jobs[0].Id}/pin", new { printerId = printer.Id });
        response.StatusCode.Should().Be(HttpStatusCode.Conflict);
        response = await client.PostAsJsonAsync($"/api/v1/print-jobs/{jobs[0].Id}/unpin", new { });
        response.StatusCode.Should().Be(HttpStatusCode.Conflict);
    }
}
