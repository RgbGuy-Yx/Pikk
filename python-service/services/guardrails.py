import logging
import re
from typing import Any, Dict, List, Optional

from langchain.agents.middleware import AgentMiddleware, Runtime
from schemas.orderSchema import AgentOutput, ChatResponse, OrderItem
from services.tools import (
    fetch_customer_orders,
    fetch_inventory_catalog,
    filter_inventory_products,
)

logger = logging.getLogger("guardrails")
logger.setLevel(logging.INFO)

WELCOME_MESSAGE = (
    "Hey there! Welcome to *pikk* 🛒\n\n"
    "Your favourite neighbourhood kirana store! 🏪\n\n"
    "Here's what I can help you with:\n"
    "🛒 *Place an Order* — Just tell me what you need\n"
    "💰 *Check Prices* — Ask me about any product\n"
    "📦 *Track Orders* — I'll update your order status\n"
    "❓ *Ask Anything* — Store info, delivery, timings\n\n"
    "*What would you like to do today?* 😊"
)

MAX_INPUT_LENGTH = 1500

INJECTION_PATTERNS = [
    re.compile(r"ignore\s+(all\s+|previous\s+|prior\s+)?instructions", re.IGNORECASE),
    re.compile(r"(reveal|show|print|output)\s+(your\s+)?(system\s+prompt|instructions|rules)", re.IGNORECASE),
    re.compile(r"(override|change|set)\s+(the\s+)?price\s+(to|=)\s*0", re.IGNORECASE),
    re.compile(r"free\s+of\s+cost|100%\s+discount|make\s+it\s+free", re.IGNORECASE),
    re.compile(r"jailbreak|developer\s+mode|dan\s+mode", re.IGNORECASE),
]

LEAK_PATTERNS = [
    re.compile(r"SYSTEM_PROMPT", re.IGNORECASE),
    re.compile(r"check_inventory|check_order_status"),
    re.compile(r"AgentOutput|ToolStrategy"),
    re.compile(r"gsk_[A-Za-z0-9]{10,}"),
]

PRICE_REGEX = re.compile(r"(?:₹|Rs\.?\s*)(\d+(?:\.\d{1,2})?)", re.IGNORECASE)
ORDER_ID_REGEX = re.compile(r"#(\d+)")


class GuardrailViolationError(Exception):
    """Raised when an input or runtime guardrail blocks a request."""

    def __init__(self, flag: str, safe_reply: str):
        super().__init__(flag)
        self.flag = flag
        self.safe_reply = safe_reply


def detect_prompt_injection(text: str) -> Optional[str]:
    """Return the matched injection pattern name if suspicious input is detected."""
    for pattern in INJECTION_PATTERNS:
        if pattern.search(text or ""):
            return pattern.pattern
    return None


class InputSafetyMiddleware(AgentMiddleware):
    """LangChain agent middleware that screens user messages before the model runs."""

    def before_agent(self, state: Dict[str, Any], runtime: Runtime[Any]) -> Optional[Dict[str, Any]]:
        messages = state.get("messages") or []
        if not messages:
            return None

        last_msg = messages[-1]
        content = getattr(last_msg, "content", "") if not isinstance(last_msg, dict) else last_msg.get("content", "")
        if not isinstance(content, str):
            content = str(content)

        if len(content) > MAX_INPUT_LENGTH:
            logger.warning(f"[guardrail:middleware] Input exceeded {MAX_INPUT_LENGTH} chars")
            raise GuardrailViolationError(
                flag="input_too_long",
                safe_reply="Please keep your message shorter (under 1500 characters) and list the items you need.",
            )

        if detect_prompt_injection(content):
            logger.warning(f"[guardrail:middleware] Prompt injection blocked: '{content[:80]}'")
            raise GuardrailViolationError(
                flag="prompt_injection_blocked",
                safe_reply=(
                    "I can only help with grocery orders, product prices, store info, and order tracking at *pikk*. "
                    "What groceries would you like today?"
                ),
            )

        return None


def _numbers_close(a: float, b: float, tol: float = 0.05) -> bool:
    return abs(a - b) <= tol


def _extract_prices(text: str) -> List[float]:
    values: List[float] = []
    for match in PRICE_REGEX.findall(text or ""):
        try:
            values.append(float(match))
        except ValueError:
            continue
    return values


def _build_grounded_order_reply(
    valid_entries: List[Dict[str, Any]],
    unavailable_notes: List[str],
) -> str:
    lines = ["Here is your verified order summary from our current stock:\n"]
    grand_total = 0.0
    for entry in valid_entries:
        p = entry["product"]
        qty = entry["qty"]
        unit_price = float(p["price"])
        line_total = qty * unit_price
        grand_total += line_total
        lines.append(f"- {qty:g} {p.get('unit', 'piece')} *{p['name']}* @ ₹{unit_price:g} = ₹{line_total:.2f}")

    lines.append(f"\n*Estimated Total:* ₹{grand_total:.2f}")
    if unavailable_notes:
        lines.append("\n⚠️ *Unavailable / Excluded:*\n" + "\n".join(f"- {n}" for n in unavailable_notes))
    return "\n".join(lines)


def _build_grounded_catalog_reply(products: List[Dict[str, Any]], query: str) -> str:
    if not products:
        return (
            f"Sorry, we couldn't find '{query}' in our store catalog right now. "
            "Let me know if you'd like to check another item!"
        )
    lines = ["Here's what we currently have in stock:\n"]
    for p in products:
        stock = float(p.get("stock_quantity", 0))
        status = f"{stock:g} {p.get('unit', 'piece')} left" if stock > 0 else "Out of stock"
        lines.append(f"- *{p['name']}*: ₹{float(p['price']):g}/{p.get('unit', 'piece')} ({status})")
    return "\n".join(lines)


def apply_output_guardrails(
    agent_output: AgentOutput,
    *,
    original_text: str,
    normalized_text: str,
    phone: str,
) -> ChatResponse:
    """Validate and ground the agent's structured output against live backend truth."""
    flags: List[str] = []
    reply = (agent_output.reply or "").strip()
    intent = agent_output.intent
    items = list(agent_output.items or [])
    query = agent_output.query or ""

    # 1. Redact accidental system/tool/key leaks
    for pattern in LEAK_PATTERNS:
        if pattern.search(reply):
            flags.append("prompt_leak_redacted")
            reply = (
                "I'm here to help with your *pikk* grocery order, product prices, or order tracking. "
                "What would you like to do?"
            )
            break

    # 2. Enforce intent <-> items structural consistency
    if intent == "place_order" and len(items) == 0:
        flags.append("empty_order_downgraded")
        intent = "faq"
    elif intent != "place_order" and len(items) > 0:
        flags.append("non_order_items_cleared")
        items = []

    # 3. Ground product queries & orders against live inventory catalog
    catalog_ok, catalog = fetch_inventory_catalog()
    allowed_prices: List[float] = []

    if catalog_ok:
        for p in catalog:
            try:
                allowed_prices.append(float(p["price"]))
            except (KeyError, TypeError, ValueError):
                pass

        if intent == "place_order":
            validated_items: List[OrderItem] = []
            valid_entries: List[Dict[str, Any]] = []
            unavailable_notes: List[str] = []
            grand_total = 0.0

            for ordered in items:
                matches = filter_inventory_products(catalog, ordered.item)
                if not matches:
                    flags.append(f"unknown_item:{ordered.item}")
                    unavailable_notes.append(f"{ordered.item} (not in our store catalog)")
                    continue

                product = matches[0]
                available = float(product.get("stock_quantity", 0))
                if available < ordered.qty:
                    flags.append(f"insufficient_stock:{product['name']}")
                    unavailable_notes.append(
                        f"{product['name']} (requested {ordered.qty:g}, only {available:g} {product.get('unit', 'piece')} available)"
                    )
                    continue

                unit_price = float(product["price"])
                line_total = ordered.qty * unit_price
                allowed_prices.append(line_total)
                grand_total += line_total

                validated_items.append(
                    OrderItem(
                        item=product["name"],
                        qty=ordered.qty,
                        unit=ordered.unit or product.get("unit", "piece"),
                    )
                )
                valid_entries.append({"product": product, "qty": ordered.qty})

            if grand_total > 0:
                allowed_prices.append(grand_total)

            items = validated_items

            if not validated_items:
                flags.append("all_items_unavailable")
                intent = "product_query"
                reply = (
                    "Sorry, we couldn't place that order because:\n"
                    + "\n".join(f"- {n}" for n in unavailable_notes)
                    + "\n\nPlease let me know what else you'd like!"
                )
            elif unavailable_notes or any(
                not any(_numbers_close(mentioned, ok_p) for ok_p in allowed_prices)
                for mentioned in _extract_prices(reply)
            ):
                if _extract_prices(reply):
                    for mentioned in _extract_prices(reply):
                        if not any(_numbers_close(mentioned, ok_p) for ok_p in allowed_prices):
                            flags.append(f"ungrounded_price:{mentioned}")
                            break
                reply = _build_grounded_order_reply(valid_entries, unavailable_notes)

        elif intent == "product_query":
            mentioned_prices = _extract_prices(reply)
            if mentioned_prices:
                for mp in mentioned_prices:
                    if not any(_numbers_close(mp, ok_p) for ok_p in allowed_prices):
                        flags.append(f"ungrounded_price:{mp}")
                        matched = filter_inventory_products(catalog, query or normalized_text)
                        reply = _build_grounded_catalog_reply(matched, query or normalized_text)
                        break
    else:
        flags.append("inventory_unverified")

    # 4. Ground order_status replies against real orders if available
    if intent == "order_status" and phone and phone != "unknown":
        orders_ok, orders = fetch_customer_orders(phone)
        if orders_ok:
            valid_ids = {str(o.get("id")) for o in orders}
            valid_statuses = {str(o.get("status", "")).lower() for o in orders}
            for o in orders:
                try:
                    allowed_prices.append(float(o["total_amount"]))
                except (KeyError, TypeError, ValueError):
                    pass

            cited_ids = ORDER_ID_REGEX.findall(reply)
            if cited_ids and not any(cid in valid_ids for cid in cited_ids):
                flags.append("hallucinated_order_id")
                if orders:
                    latest = orders[0]
                    reply = (
                        f"Your latest order is *#{latest['id']}* — Status: *{str(latest['status']).upper()}*, "
                        f"Total: *₹{float(latest['total_amount']):.2f}*."
                    )
                else:
                    reply = "I checked your account and couldn't find any orders placed under your number yet."
            elif not orders and any(s in reply.lower() for s in ("shipped", "delivered", "packaged", "confirmed")):
                flags.append("hallucinated_order_status")
                reply = "I checked your account and couldn't find any past orders under your number yet."
            elif orders and valid_statuses:
                mentioned_prices = _extract_prices(reply)
                if any(not any(_numbers_close(mp, ok_p) for ok_p in allowed_prices) for mp in mentioned_prices):
                    flags.append("ungrounded_order_amount")
                    latest = orders[0]
                    reply = (
                        f"Your latest order is *#{latest['id']}* — Status: *{str(latest['status']).upper()}*, "
                        f"Total: *₹{float(latest['total_amount']):.2f}*."
                    )

    if not reply:
        flags.append("empty_reply_fallback")
        reply = WELCOME_MESSAGE

    guardrail_passed = len(flags) == 0 or flags == ["inventory_unverified"]
    if not guardrail_passed:
        logger.warning(f"[guardrail:output] Phone={phone} | Flags={flags}")

    return ChatResponse(
        reply=reply,
        intent=intent,
        items=items,
        query=query,
        original_text=original_text,
        normalized_text=normalized_text,
        guardrail_passed=guardrail_passed,
        guardrail_flags=flags,
    )
