using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace OpenFarm.Infrastructure.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class OneMaintenanceInterval : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // A task is now due by one interval. A combined one keeps Hours, else Days, else Prints; the others cannot be restored.
            migrationBuilder.Sql("""UPDATE "MaintenanceTasks" SET "EveryDays" = NULL, "EveryPrints" = NULL WHERE "EveryPrintHours" IS NOT NULL;""");
            migrationBuilder.Sql("""UPDATE "MaintenanceTasks" SET "EveryPrints" = NULL WHERE "EveryDays" IS NOT NULL;""");

            migrationBuilder.DropCheckConstraint(
                name: "CK_MaintenanceTasks_Intervals",
                table: "MaintenanceTasks");

            migrationBuilder.AddCheckConstraint(
                name: "CK_MaintenanceTasks_Intervals",
                table: "MaintenanceTasks",
                sql: "((\"EveryPrintHours\" IS NOT NULL)::int + (\"EveryDays\" IS NOT NULL)::int + (\"EveryPrints\" IS NOT NULL)::int) = 1 AND coalesce(\"EveryPrintHours\", 1) > 0 AND coalesce(\"EveryDays\", 1) > 0 AND coalesce(\"EveryPrints\", 1) > 0 AND \"WarnAtPercent\" BETWEEN 1 AND 99");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropCheckConstraint(
                name: "CK_MaintenanceTasks_Intervals",
                table: "MaintenanceTasks");

            migrationBuilder.AddCheckConstraint(
                name: "CK_MaintenanceTasks_Intervals",
                table: "MaintenanceTasks",
                sql: "(\"EveryPrintHours\" IS NOT NULL OR \"EveryDays\" IS NOT NULL OR \"EveryPrints\" IS NOT NULL) AND coalesce(\"EveryPrintHours\", 1) > 0 AND coalesce(\"EveryDays\", 1) > 0 AND coalesce(\"EveryPrints\", 1) > 0 AND \"WarnAtPercent\" BETWEEN 1 AND 99");
        }
    }
}
