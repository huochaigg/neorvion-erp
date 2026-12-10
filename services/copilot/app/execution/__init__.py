"""V16 执行交接：把 HTTP 预检确认的输入交给后台独立 Runtime。"""

from app.execution.context import PreparedExecutionContext, capture_prepared_context

__all__ = ["PreparedExecutionContext", "capture_prepared_context"]
