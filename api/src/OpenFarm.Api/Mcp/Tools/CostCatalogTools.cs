using System.ComponentModel;
using ModelContextProtocol.Protocol;
using ModelContextProtocol.Server;
using OpenFarm.Api.Endpoints.CostCatalog;
using OpenFarm.Application.Assemblies;
using OpenFarm.Application.Common;
using OpenFarm.Domain.Assemblies;

namespace OpenFarm.Api.Mcp.Tools;

/// <param name="CostItemId">Id for openfarm_save_cost_item, and for openfarm_save_assembly lines of kind CostItem.</param>
/// <param name="Category">Hardware, Packaging, Consumables, Labour, Shipping or Other.</param>
/// <param name="Unit">What UnitPrice is per: Piece, Metre, SquareMetre, Gram, Millilitre, Application or Hour.</param>
/// <param name="ItemType">Physical (can be a bill-of-materials line) or Service (priced per Application or Hour).</param>
/// <param name="UnitPrice">What one Unit costs, in the farm currency; with Package pricing, PackagePrice over PackageQuantity. Absent when unpriced.</param>
/// <param name="PricingMode">Direct (the unit price was entered) or Package (bought as a package).</param>
/// <param name="PackagePrice">Package only: what one package costs.</param>
/// <param name="PackageQuantity">Package only: Units in one package; for a sheet, its area in square metres.</param>
/// <param name="Sheet">Package of a SquareMetre sheet only: its length × width as entered.</param>
public sealed record McpCostItem(Guid CostItemId, string Name, string Category, string Unit, string ItemType, decimal? UnitPrice,
    string PricingMode, string? PackageLabel, decimal? PackagePrice, decimal? PackageQuantity, string? Sheet);

public sealed record McpCostItems(IReadOnlyList<McpCostItem> Items, int Page, int PageSize, int TotalCount, bool HasMore);

public static class CostCatalogTools
{
    private static readonly string CategoryArg = string.Join(", ", CatalogPricing.Categories);
    private static readonly string UnitArg = string.Join(", ", CatalogPricing.Units);

    public static readonly McpToolSpec[] All =
    [
        McpTools.Read("openfarm_list_cost_items", "List cost items",
            "The cost catalog: hardware, packaging, consumables, labour and shipping that assemblies use besides printed parts, with the price per unit. "
            + "Use it to find ids for openfarm_save_assembly lines of kind CostItem and for openfarm_save_cost_item. " + McpTools.PagingNote,
            async (RequestContext<CallToolRequestParams> request,
                [Description("Whitespace-separated terms; each must match the name. Omit to list every item")] string? query = null,
                [Description("Only this category: Hardware, Packaging, Consumables, Labour, Shipping or Other")] string? category = null,
                [Description(McpTools.PageArg)] int? page = null,
                [Description(McpTools.PageSizeArg)] int? pageSize = null,
                CancellationToken ct = default) =>
            {
                var (p, size) = (McpTools.Page(page), McpTools.PageSize(pageSize));
                var (items, total) = await request.Service<INonPrintedComponentRepository>().ListCatalogAsync(p, size, null,
                    category is null ? null : Category(category), ListSort.Parse("name", "asc", "name"), ct, query);
                return new McpCostItems([.. items.Select(Item)], p, size, total, p * size < total);
            },
            "non-printed-components:view"),
        McpTools.Write("openfarm_save_cost_item", "Save cost item",
            "Creates a cost catalog item when costItemId is omitted (name required), or changes one: omitted arguments keep their saved values. "
            + "Price it with unitPrice, or with packagePrice and packageQuantity (or, for SquareMetre, the sheet size); the price arguments of a call "
            + "replace the saved price together. A price change re-prices every assembly that uses the item. The unit cannot change while an assembly uses the item.",
            destructive: true, idempotent: false, openWorld: false,
            async (RequestContext<CallToolRequestParams> request,
                [Description("Item to change, from openfarm_list_cost_items; omit to create one")] Guid? costItemId = null,
                [Description("Name, such as M3x8 screw; required to create")] string? name = null,
                [Description("Hardware, Packaging, Consumables, Labour, Shipping or Other; default Hardware")] string? category = null,
                [Description("What the price is per: Piece, Metre, SquareMetre, Gram, Millilitre, or Application or Hour for a service; default Piece")] string? unit = null,
                [Description("Price of one unit, in the farm currency. Not with packagePrice")] decimal? unitPrice = null,
                [Description("Price of one package, in the farm currency, such as 12.50 for a box of 500 screws")] decimal? packagePrice = null,
                [Description("Units in one package, such as 500; whole for Piece")] decimal? packageQuantity = null,
                [Description("Package name, such as Box of 500")] string? packageLabel = null,
                [Description("SquareMetre package: sheet length, in dimensionUnit; not with packageQuantity")] decimal? sheetLength = null,
                [Description("SquareMetre package: sheet width, in dimensionUnit")] decimal? sheetWidth = null,
                [Description("mm, cm or m for the sheet size; default m")] string? dimensionUnit = null,
                CancellationToken ct = default) =>
            {
                var catalog = request.Service<CostCatalogService>();
                var current = costItemId is { } id
                    ? McpTools.Found(await catalog.GetAsync(id, ct), "Cost item", "Use openfarm_list_cost_items to find cost item ids.")
                    : null;
                var saved = current?.Pricing ?? new CatalogPricing();
                var itemUnit = unit is null ? saved.Unit : Choose(CatalogPricing.Units, unit, "unit", UnitArg);
                var itemCategory = category is null ? saved.Category : Category(category);
                var sheet = sheetLength is not null || sheetWidth is not null;
                var package = packagePrice is not null || packageQuantity is not null || packageLabel is not null || sheet;
                if (unitPrice is not null && package)
                    throw new ArgumentException("Pass unitPrice, or packagePrice with packageQuantity or a sheet size, not both.");
                if (sheet && packageQuantity is not null)
                    throw new ArgumentException("Pass packageQuantity or sheetLength and sheetWidth, not both.");
                var dimension = dimensionUnit?.ToLowerInvariant() ?? "m";
                var pricing = unitPrice is not null ? new CatalogPricing(DirectRate: unitPrice)
                    : package ? new CatalogPricing(PricingMode: "Package", PackageLabel: packageLabel, PackagePrice: packagePrice,
                        PackageQuantity: packageQuantity, Length: sheetLength, LengthUnit: dimension, Width: sheetWidth, WidthUnit: dimension)
                    : saved;
                pricing = pricing with { ItemType = CatalogPricing.ItemTypeOf(itemUnit), Category = itemCategory, Unit = itemUnit };

                var dto = new SaveCostItemRequest { Id = current?.Id ?? Guid.Empty, Name = name ?? current?.Name ?? "", Icon = current?.Icon, Pricing = pricing };
                NonPrintedComponent? item = null;
                await request.WriteAsync(dto, async () =>
                    CostItemResponse.FromDomain(item = await catalog.SaveAsync(current?.Id, dto.Name, dto.Icon, dto.Pricing, ct)), ct);
                return Item(item!);
            },
            "non-printed-components:create", "non-printed-components:edit"),
    ];

    private static string Category(string category) =>
        Choose(CatalogPricing.Categories, category.Equals("Labor", StringComparison.OrdinalIgnoreCase) ? "Labour" : category, "category", CategoryArg);

    private static string Choose(string[] options, string value, string arg, string allowed) =>
        options.FirstOrDefault(o => o.Equals(value.Replace(" ", "", StringComparison.Ordinal), StringComparison.OrdinalIgnoreCase))
            ?? throw new ArgumentException($"{arg} must be one of {allowed}.");

    private static McpCostItem Item(NonPrintedComponent item) => new(item.Id, item.Name, item.Category, item.Unit, item.ItemType, item.UnitCost,
        item.PricingMode, item.PackageLabel, item.PackagePrice, item.PackageQuantity,
        item.Length is { } length && item.Width is { } width
            ? FormattableString.Invariant($"{length:0.###} {item.LengthUnit} × {width:0.###} {item.WidthUnit}") : null);
}
