from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from pydantic import BaseModel

from app.ai.types import ModelToolDefinition
from app.core.permissions import PermissionCode
from app.erp.client import ErpApiClient
from app.tools.schemas import (
    AnalyzeInventoryCoverageArgs,
    GetAfterSaleArgs,
    GetInventoryArgs,
    GetProductArgs,
    GetSalesOrderArgs,
    GetWarehouseArgs,
    ListAfterSalesArgs,
    ListKnowledgeBasesArgs,
    ListPurchaseOrdersArgs,
    ListSalesOrdersArgs,
    SalesReportArgs,
    SearchKnowledgeArgs,
    SearchProductsArgs,
    TopSalesCustomersArgs,
)

_SAFE_FIELDS = frozenset(
    {
        "id",
        "items",
        "total",
        "page",
        "page_size",
        "has_more",
        "sort_by",
        "sort_order",
        "customer_id",
        "customer_name",
        "order_count",
        "currency_scope",
        "report",
        "sales_amount",
        "total_sales_amount",
        "gross_sales_amount",
        "refund_amount",
        "net_sales_amount",
        "average_order_value",
        "completed_order_count",
        "cancelled_order_count",
        "draft_order_count",
        "after_sale_order_count",
        "after_sale_sales_order_count",
        "return_rate",
        "date",
        "day",
        "order_no",
        "external_order_no",
        "warehouse_id",
        "warehouse_name",
        "status",
        "source",
        "currency_code",
        "sku_count",
        "total_quantity",
        "total_amount",
        "created_at",
        "updated_at",
        "submitted_at",
        "confirmed_at",
        "cancelled_at",
        "cancel_reason",
        "sku_id",
        "sku_code",
        "sku_name",
        "product_id",
        "product_name",
        "spec_values",
        "quantity",
        "unit_price",
        "line_amount",
        "reserved_quantity",
        "outbound_quantity",
        "shipped_quantity",
        "current_quantity",
        "current_reserved_quantity",
        "current_available_quantity",
        "remark",
        "name",
        "code",
        "category_id",
        "category_name",
        "brand_id",
        "brand_name",
        "description",
        "skus",
        "barcode",
        "available_quantity",
        "supplier_id",
        "supplier_name",
        "expected_arrival_date",
        "received_quantity",
        "returned_quantity",
        "returnable_quantity",
        "type",
        "is_default",
        "after_sale_no",
        "sales_order_id",
        "sales_order_no",
        "reason",
        "requested_refund_amount",
        "approved_refund_amount",
        "refund_status",
        "return_quantity",
        "approved_at",
        "rejected_at",
        "reject_reason",
        "completed_at",
        "original_quantity",
        "approved_return_quantity",
    }
)


def _safe_projection(value: Any) -> Any:
    if isinstance(value, list):
        return [_safe_projection(item) for item in value]
    if isinstance(value, dict):
        return {key: _safe_projection(item) for key, item in value.items() if key in _SAFE_FIELDS}
    return value


@dataclass(frozen=True, slots=True)
class ToolSpec:
    name: str
    description: str
    args_model: type[BaseModel]
    permission: str
    path: str
    detail_arg: str | None = None
    source: str = "ERP"
    additional_permissions: tuple[str, ...] = ()

    def definition(self) -> ModelToolDefinition:
        return {
            "type": "function",
            "function": {
                "name": self.name,
                "description": self.description,
                "parameters": self.args_model.model_json_schema(),
            },
        }

    async def execute(
        self,
        client: ErpApiClient,
        args: BaseModel,
        *,
        access_token: str,
        tenant_id: int,
        request_id: str,
    ) -> Any:
        values = args.model_dump(mode="json", exclude_none=True)
        path = self.path
        if self.detail_arg:
            identifier = values.pop(self.detail_arg, None)
            if identifier is not None:
                path = f"{path}/{identifier}"
        data = await client.get(
            path,
            params=values or None,
            access_token=access_token,
            tenant_id=tenant_id,
            request_id=request_id,
        )
        if self.name in {"get_sales_summary", "get_sales_trend", "get_top_sales_customers"}:
            reported_currency = data.get("currency_code") if isinstance(data, dict) else (data[0].get("currency_code") if isinstance(data, list) and data and isinstance(data[0], dict) else None)
            return {
                "currency_code": reported_currency or values.get("currency_code"),
                "currency_scope": "ERP 已验证单币种；无数据时币种可能为空",
                "report": _safe_projection(data),
            }
        if self.name == "list_after_sales" and isinstance(data, dict):
            items = data.get("items")
            total = data.get("total")
            page = data.get("page")
            page_size = data.get("page_size")
            if isinstance(items, list) and isinstance(total, int) and isinstance(page, int) and isinstance(page_size, int):
                data = data | {"has_more": page * page_size < total}
        return _safe_projection(data)


class ToolRegistry:
    def __init__(self, specs: list[ToolSpec]) -> None:
        self._specs = {spec.name: spec for spec in specs}

    def get(self, name: str) -> ToolSpec | None:
        return self._specs.get(name)

    @property
    def names(self) -> frozenset[str]:
        """返回可信只读工具名快照，供 Agent Registry 启动期校验。"""
        return frozenset(self._specs)

    def definitions(self, permissions: frozenset[str]) -> list[ModelToolDefinition]:
        return [
            spec.definition()
            for spec in self._specs.values()
            if spec.permission in permissions
            and all(item in permissions for item in spec.additional_permissions)
        ]


def build_tool_registry() -> ToolRegistry:
    """注册经过审查的 GET 工具；刻意不注册低库存阈值和任何写操作。"""
    return ToolRegistry(
        [
            ToolSpec(
                "get_sales_order",
                "按主键查询销售订单详情。",
                GetSalesOrderArgs,
                PermissionCode.ORDER_READ.value,
                "/api/v1/sales-orders",
                "order_id",
            ),
            ToolSpec(
                "list_sales_orders",
                "按订单号、SKU、商品、状态或时间查询销售订单。",
                ListSalesOrdersArgs,
                PermissionCode.ORDER_READ.value,
                "/api/v1/sales-orders",
            ),
            ToolSpec(
                "get_sales_summary", "按日期查询销售汇总；金额仅在单一币种内比较。",
                SalesReportArgs, PermissionCode.ANALYTICS_SALES_READ.value,
                "/api/v1/analytics/sales/summary",
            ),
            ToolSpec(
                "get_sales_trend", "查询销售趋势；金额不执行隐式汇率转换。",
                SalesReportArgs, PermissionCode.ANALYTICS_SALES_READ.value,
                "/api/v1/analytics/sales/trend",
            ),
            ToolSpec(
                "get_top_sales_customers", "查询客户累计销售金额排名，不等于最大单笔订单。",
                TopSalesCustomersArgs, PermissionCode.ANALYTICS_SALES_READ.value,
                "/api/v1/analytics/sales/top-customers",
            ),
            ToolSpec(
                "get_inventory",
                "查询指定 SKU 或库存记录的客观在库、预占和可用数量；不判断补货。",
                GetInventoryArgs,
                PermissionCode.INVENTORY_READ.value,
                "/api/v1/inventory",
                "inventory_id",
            ),
            ToolSpec(
                "get_product",
                "按主键查询商品和 SKU。",
                GetProductArgs,
                PermissionCode.PRODUCT_READ.value,
                "/api/v1/products",
                "product_id",
            ),
            ToolSpec(
                "search_products",
                "按商品关键词或 SKU 编码搜索商品。",
                SearchProductsArgs,
                PermissionCode.PRODUCT_READ.value,
                "/api/v1/products",
            ),
            ToolSpec(
                "list_purchase_orders",
                "查询采购订单列表。",
                ListPurchaseOrdersArgs,
                PermissionCode.PURCHASE_READ.value,
                "/api/v1/purchase-orders",
            ),
            ToolSpec(
                "get_warehouse",
                "按主键查询仓库；联系方式与详细地址不会提供给模型。",
                GetWarehouseArgs,
                PermissionCode.WAREHOUSE_READ.value,
                "/api/v1/warehouses",
                "warehouse_id",
            ),
            ToolSpec(
                "get_after_sale",
                "按主键查询售后单。",
                GetAfterSaleArgs,
                PermissionCode.AFTER_SALE_READ.value,
                "/api/v1/after-sales",
                "after_sale_id",
            ),
            ToolSpec(
                "list_after_sales",
                "按售后申请创建时间、状态和类型分页查询售后单；返回 total，分析全量须翻页；退款金额按币种核对，不得跨币种相加。",
                ListAfterSalesArgs,
                PermissionCode.AFTER_SALE_READ.value,
                "/api/v1/after-sales",
            ),
            ToolSpec(
                "list_knowledge_bases",
                "列出当前用户有权访问的知识库，用于在检索前确定明确范围；多个候选含义不清时应请用户选择。",
                ListKnowledgeBasesArgs,
                PermissionCode.KNOWLEDGE_READ.value,
                "/api/v1/knowledge-bases",
                source="KNOWLEDGE",
            ),
            ToolSpec(
                "search_knowledge",
                "在用户明确选择且当前有权访问的知识库中检索制度、流程和业务规则。引用答案时必须使用结果中的 citation_id。",
                SearchKnowledgeArgs,
                PermissionCode.KNOWLEDGE_READ.value,
                "/api/v1/search",
                source="KNOWLEDGE",
            ),
            ToolSpec(
                "analyze_inventory_coverage",
                "按明确日期区间计算指定 SKU 的可用库存覆盖天数。公式由服务端固定执行：可用库存 / 日均有效销量；不等同于补货建议。",
                AnalyzeInventoryCoverageArgs,
                PermissionCode.ANALYTICS_SALES_READ.value,
                "/api/v1/analytics/sales/sku",
                additional_permissions=(PermissionCode.INVENTORY_READ.value,),
            ),
        ]
    )
