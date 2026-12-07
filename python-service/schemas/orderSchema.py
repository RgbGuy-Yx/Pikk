from typing import Any, Dict, List, Literal, Optional
from pydantic import BaseModel, Field

IntentType = Literal[
    "place_order",
    "confirm_order",
    "cancel_order",
    "product_query",
    "order_status",
    "faq",
    "greeting",
]


class OrderItem(BaseModel):
    item: str = Field(..., description="The name of the item being ordered")
    qty: float = Field(..., gt=0, description="The quantity of the item (must be > 0)")
    unit: Optional[str] = Field(
        default="piece",
        description="The unit of measurement (e.g., kg, litre, piece, packet, gm)",
    )


class MemoryMessage(BaseModel):
    role: Literal["user", "assistant"]
    content: str


class RecentOrderSummary(BaseModel):
    id: int
    status: str
    total_amount: float
    created_at: Optional[str] = None
    items: List[Dict[str, Any]] = Field(default_factory=list)


class MemoryContext(BaseModel):
    """Short-term turns, long-term preferences, draft cart, and recent orders injected by Node.js."""

    recent_messages: List[MemoryMessage] = Field(default_factory=list)
    preferences: Dict[str, str] = Field(default_factory=dict)
    delivery_address: Optional[str] = None
    draft_cart: List[OrderItem] = Field(default_factory=list)
    recent_orders: List[RecentOrderSummary] = Field(default_factory=list)


class MemoryUpdates(BaseModel):
    """Newly discovered long-term customer facts to persist back to Neon."""

    delivery_address: Optional[str] = Field(
        default=None,
        description="New delivery address explicitly shared by the customer, else null",
    )
    preferences: Dict[str, str] = Field(
        default_factory=dict,
        description="New lasting shopping preferences (e.g., brand or delivery note), else {}",
    )


class IntentRequest(BaseModel):
    text: str = Field(default="", description="Incoming customer message text")
    phone: str = Field(default="unknown", description="Customer phone number")
    memory: Optional[MemoryContext] = Field(
        default=None,
        description="Optional short-term and long-term customer memory context from Node.js",
    )


class AgentOutput(BaseModel):
    """Structured output contract produced by the LangChain agent pipeline."""

    reply: str = Field(..., description="Natural language response from the bot")
    intent: IntentType = Field(
        default="greeting",
        description="One of: place_order, product_query, order_status, faq, greeting",
    )
    items: List[OrderItem] = Field(
        default_factory=list,
        description="Items extracted for place_order intent; empty list otherwise",
    )
    query: str = Field(
        default="",
        description="Product name or question topic if relevant, else empty string",
    )
    memory_updates: MemoryUpdates = Field(
        default_factory=MemoryUpdates,
        description="New delivery address or shopping preferences discovered in this turn",
    )


class ChatResponse(AgentOutput):
    """Full API response returned to Node.js, including translation and guardrail metadata."""

    original_text: Optional[str] = Field(None, description="Original user input before translation")
    normalized_text: Optional[str] = Field(None, description="English text after Sarvam translation")
    guardrail_passed: bool = Field(
        default=True,
        description="Whether all input/grounding guardrails passed without intervention",
    )
    guardrail_flags: List[str] = Field(
        default_factory=list,
        description="Diagnostic flags raised by guardrails (e.g., ungrounded_price, unknown_item)",
    )
