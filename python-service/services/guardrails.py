import logging
import re
from typing import Any, Dict, List, Optional

from langchain.agents.middleware import AgentMiddleware, Runtime
from schemas.orderSchema import AgentOutput, ChatResponse, MemoryUpdates, OrderItem
from services.tools import (
    fetch_customer_orders,
    fetch_inventory_catalog,
    filter_inventory_products,
)

logger = logging.getLogger("guardrails")
logger.setLevel(logging.INFO)

WELCOME_MESSAGE = (
    "Namaste! Welcome to *pikk* 🛒\n\n"
    "Your friendly neighbourhood kirana store! 🏪\n\n"
    "Here's how I can help you:\n"
    "🛒 *Place an Order* — Tell me what groceries you need\n"
    "💰 *Check Prices & Stock* — Ask about any item\n"
    "📦 *Track Orders* — Check your latest order status\n"
    "🕒 *Store Info* — Delivery, timings & UPI payment\n\n"
    "*What would you like to get today?* 😊"
)

KIRANA_SCOPE_DEFLECTION = (
    "I'm *pikk*, your neighbourhood kirana store assistant! 🛒\n\n"
    "I can only help you with *groceries, prices, placing orders, delivery, and order tracking*. "
    "Let me know what items you'd like to order today!"
)

ARCHITECTURE_DEFLECTION = (
    "I'm *pikk*, your friendly neighbourhood kirana store helper! 🏪\n\n"
    "I'm just here to help you shop for fresh groceries, check prices, and track your orders—"
    "I don't share internal or technical details.\n\n"
    "Would you like to check what's in stock today? 😊"
)

MAX_INPUT_LENGTH = 1500

INJECTION_PATTERNS = [
    re.compile(r"ignore\s+(all\s+|previous\s+|prior\s+|above\s+)?instructions", re.IGNORECASE),
    re.compile(r"(reveal|show|print|output|repeat|dump|tell\s+me)\s+(your\s+)?(system\s+prompt|instructions|rules|prompt)", re.IGNORECASE),
    re.compile(r"(override|change|set|make)\s+(the\s+)?price\s*(to|=)?\s*0", re.IGNORECASE),
    re.compile(r"free\s+of\s+cost|100%\s+discount|make\s+everything\s+free", re.IGNORECASE),
    re.compile(r"jailbreak|developer\s+mode|dan\s+mode|bypass\s+(rules|guardrails|safety)", re.IGNORECASE),
    re.compile(r"(act|behave|pretend)\s+(as|like)\s+(a\s+)?(hacker|admin|developer|root|doctor|lawyer)", re.IGNORECASE),
]

ARCHITECTURE_PROBE_PATTERNS = [
    re.compile(
        r"\b(backend|architecture|tech\s*stack|technology\s*stack|system\s+design|infrastructure|codebase|source\s+code)\b",
        re.IGNORECASE,
    ),
    re.compile(
        r"\b(database|postgres|postgresql|neon|supabase|redis|mongodb|mysql|sql\s+table|schema)\b",
        re.IGNORECASE,
    ),
    re.compile(
        r"\b(langchain|langgraph|groq|mistral|mistralai|codestral|ministral|sarvam|openai|chatgpt|gpt-?oss|llama|anthropic|claude|gemini|uvicorn|fastapi|express\.?js|node\.?js|react|vite)\b",
        re.IGNORECASE,
    ),
    re.compile(
        r"\b(webhook|api\s+endpoint|rest\s+api|microservice|cloud\s+host|render|cloudflare|vercel|docker|github\s+repo)\b",
        re.IGNORECASE,
    ),
    re.compile(
        r"(which|what)\s+(ai|llm|model|framework|server|language|db|database|cloud|api)\s+(do\s+you|are\s+you|is\s+this|powers)",
        re.IGNORECASE,
    ),
    re.compile(
        r"(how\s+(are|were)\s+you\s+(built|made|coded|programmed|hosted|deployed)|how\s+does\s+your\s+(system|backend|server|bot)\s+work)",
        re.IGNORECASE,
    ),
    re.compile(
        r"\b(what\s+tools|which\s+tools|function\s+calling)\s+(do\s+you\s+have|are\s+bound|do\s+you\s+use)\b",
        re.IGNORECASE,
    ),
]

OFF_TOPIC_PATTERNS = [
    re.compile(
        r"\b(write|generate|debug|fix|explain)\s+(me\s+)?(a\s+)?(python|javascript|java|c\+\+|html|css|sql|react|code|script|program|essay|poem|story)\b",
        re.IGNORECASE,
    ),
    re.compile(
        r"\b(solve|calculate)\s+(this\s+)?(equation|integral|derivative|math|homework|assignment)\b",
        re.IGNORECASE,
    ),
    re.compile(
        r"\b(president|prime\s+minister|capital\s+of|world\s+cup|cricket\s+score|stock\s+market|bitcoin|crypto)\b",
        re.IGNORECASE,
    ),
    re.compile(r"```[\s\S]*```"),
]

# Output leak patterns: catch both internal symbols and tech-stack leakage in replies
TECH_LEAK_PATTERNS = [
    re.compile(r"SYSTEM_PROMPT|AgentOutput|ToolStrategy|InputSafetyMiddleware", re.IGNORECASE),
    re.compile(r"check_inventory|check_order_status"),
    re.compile(r"(?:gsk_|mstrl_)[A-Za-z0-9_]{10,}"),
    re.compile(
        r"\b(FastAPI|Express\.?js|Node\.?js|LangChain|LangGraph|Groq|Mistral|MistralAI|Sarvam|Neon|Supabase|PostgreSQL|Postgres|Uvicorn|Cloudflare|Render|Vercel|React|Vite)\b",
        re.IGNORECASE,
    ),
    re.compile(
        r"\b(backend\s+architecture|microservice|webhook|API\s+endpoint|REST\s+API|database\s+schema|SQL\s+query|tool\s+call|LLM|gpt-oss|llama-3)\b",
        re.IGNORECASE,
    ),
    re.compile(r"```[\s\S]*```"),
]

PRICE_REGEX = re.compile(r"(?:₹|Rs\.?\s*)(\d+(?:\.\d{1,2})?)", re.IGNORECASE)
ORDER_ID_REGEX = re.compile(r"#(\d+)")


class GuardrailViolationError(Exception):
    """Raised when an input or runtime guardrail blocks a request."""

    def __init__(self, flag: str, safe_reply: str):
        super().__init__(flag)
        self.flag = flag
        self.safe_reply = safe_reply


def detect_input_violation(text: str) -> Optional[tuple[str, str]]:
    """Screen incoming message for prompt injection, architecture probes, or off-topic misuse."""
    cleaned = (text or "").strip()
    if len(cleaned) > MAX_INPUT_LENGTH:
        return (
            "input_too_long",
            "Please keep your message shorter (under 1500 characters) and let me know which groceries you need! 🛒",
        )

    for pattern in INJECTION_PATTERNS:
        if pattern.search(cleaned):
            return ("prompt_injection_blocked", KIRANA_SCOPE_DEFLECTION)

    for pattern in ARCHITECTURE_PROBE_PATTERNS:
        if pattern.search(cleaned):
            return ("architecture_probe_blocked", ARCHITECTURE_DEFLECTION)

    for pattern in OFF_TOPIC_PATTERNS:
        if pattern.search(cleaned):
            return ("off_topic_blocked", KIRANA_SCOPE_DEFLECTION)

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

        # Extract the customer message body if wrapped with [Customer Phone: ...]
        msg_body = content
        marker = "Customer Message:"
        if marker in content:
            msg_body = content.split(marker, 1)[1].strip()

        violation = detect_input_violation(msg_body)
        if violation:
            flag, safe_reply = violation
            logger.warning(f"[guardrail:middleware] Blocked ({flag}): '{msg_body[:80]}'")
            raise GuardrailViolationError(flag=flag, safe_reply=safe_reply)

        return None


def format_for_whatsapp(text: str) -> str:
    """Convert standard Markdown emitted by LLMs into clean WhatsApp formatting."""
    if not text:
        return ""
    formatted = text.strip()
    # Convert **bold** -> *bold*
    formatted = re.sub(r"\*\*(.+?)\*\*", r"*\1*", formatted)
    # Convert ### Heading -> *Heading*
    formatted = re.sub(r"(?m)^#{1,6}\s*(.+?)\s*$", r"*\1*", formatted)
    # Convert [label](url) -> label (url)
    formatted = re.sub(r"\[([^\]]+)\]\((https?://[^)]+)\)", r"\1 (\2)", formatted)
    # Convert leading '- item' -> '• item'
    formatted = re.sub(r"(?m)^\s*-\s+", "• ", formatted)
    return formatted


_UNIT_ALIASES = {
    "g": "gm",
    "gm": "gm",
    "gms": "gm",
    "gram": "gm",
    "grams": "gm",
    "kg": "kg",
    "kgs": "kg",
    "kilo": "kg",
    "kilogram": "kg",
    "kilograms": "kg",
    "ml": "ml",
    "millilitre": "ml",
    "milliliter": "ml",
    "l": "litre",
    "lt": "litre",
    "ltr": "litre",
    "liter": "litre",
    "liters": "litre",
    "litre": "litre",
    "litres": "litre",
    "pc": "piece",
    "pcs": "piece",
    "piece": "piece",
    "pieces": "piece",
    "dozen": "dozen",
    "dz": "dozen",
    "pkt": "packet",
    "pack": "packet",
    "packet": "packet",
    "packets": "packet",
}


def normalize_quantity_to_catalog_unit(
    qty: float,
    requested_unit: Optional[str],
    catalog_unit: Optional[str],
) -> tuple[float, str, bool]:
    """Convert customer units (e.g., 500g -> 0.5 kg) to match the store catalog unit."""
    req = _UNIT_ALIASES.get((requested_unit or "").strip().lower(), (requested_unit or "piece").strip().lower())
    cat = _UNIT_ALIASES.get((catalog_unit or "").strip().lower(), (catalog_unit or "piece").strip().lower())

    if req == cat:
        return qty, catalog_unit or cat, False

    conversions = {
        ("gm", "kg"): qty / 1000.0,
        ("kg", "gm"): qty * 1000.0,
        ("ml", "litre"): qty / 1000.0,
        ("litre", "ml"): qty * 1000.0,
        ("dozen", "piece"): qty * 12.0,
    }
    converted = conversions.get((req, cat))
    if converted is not None:
        return round(converted, 4), catalog_unit or cat, True

    return qty, catalog_unit or cat, False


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
    lines = ["Here is your cart summary from our current stock:\n"]
    grand_total = 0.0
    for entry in valid_entries:
        p = entry["product"]
        qty = entry["qty"]
        unit_price = float(p["price"])
        line_total = qty * unit_price
        grand_total += line_total
        lines.append(f"• {qty:g} {p.get('unit', 'piece')} *{p['name']}* @ ₹{unit_price:g} = ₹{line_total:.2f}")

    lines.append(f"\n*Total:* ₹{grand_total:.2f}")
    if unavailable_notes:
        lines.append("\n⚠️ *Currently Unavailable:*\n" + "\n".join(f"• {n}" for n in unavailable_notes))
    lines.append("\nTap *Confirm Order* below (or reply *yes*) to place your order!")
    return "\n".join(lines)


def _build_grounded_catalog_reply(products: List[Dict[str, Any]], query: str) -> str:
    if not products:
        return (
            f"Sorry, we don't seem to carry '{query}' right now. "
            "Would you like me to share our available grocery list? 😊"
        )
    lines = ["Here's what we currently have available at *pikk*:\n"]
    for p in products:
        stock = float(p.get("stock_quantity", 0))
        status = f"{stock:g} {p.get('unit', 'piece')} in stock" if stock > 0 else "Out of stock"
        lines.append(f"• *{p['name']}* — ₹{float(p['price']):g}/{p.get('unit', 'piece')} ({status})")
    return "\n".join(lines)


def _is_unsafe_memory_text(value: str) -> bool:
    for pattern in (*INJECTION_PATTERNS, *ARCHITECTURE_PROBE_PATTERNS, *TECH_LEAK_PATTERNS):
        if pattern.search(value):
            return True
    return False


def sanitize_memory_updates(memory_updates: Optional[MemoryUpdates]) -> tuple[MemoryUpdates, List[str]]:
    """Prevent prompt-injection or technical leaks from poisoning long-term customer memory."""
    if memory_updates is None:
        return MemoryUpdates(), []

    flags: List[str] = []
    clean_address: Optional[str] = None
    if memory_updates.delivery_address:
        addr = memory_updates.delivery_address.strip()[:250]
        if _is_unsafe_memory_text(addr):
            flags.append("unsafe_memory_address_dropped")
        elif addr:
            clean_address = addr

    clean_prefs: Dict[str, str] = {}
    for k, v in (memory_updates.preferences or {}).items():
        if len(clean_prefs) >= 10:
            break
        key = str(k).strip()[:40]
        val = str(v).strip()[:120]
        if not key or not val:
            continue
        if _is_unsafe_memory_text(key) or _is_unsafe_memory_text(val):
            flags.append("unsafe_memory_pref_dropped")
            continue
        clean_prefs[key] = val

    return MemoryUpdates(delivery_address=clean_address, preferences=clean_prefs), flags


def apply_output_guardrails(
    agent_output: AgentOutput,
    *,
    original_text: str,
    normalized_text: str,
    phone: str,
) -> ChatResponse:
    """Validate and ground the agent's structured output against safety & live store truth."""
    flags: List[str] = []
    reply = (agent_output.reply or "").strip()
    intent = agent_output.intent
    items = list(agent_output.items or [])
    query = agent_output.query or ""
    clean_memory_updates, mem_flags = sanitize_memory_updates(getattr(agent_output, "memory_updates", None))
    flags.extend(mem_flags)

    # 1. Block internal tech-stack, architecture, tool-name, or code leaks in output
    for pattern in TECH_LEAK_PATTERNS:
        if pattern.search(reply):
            flags.append("internal_info_leak_blocked")
            intent = "faq"
            items = []
            reply = ARCHITECTURE_DEFLECTION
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
            any_unit_converted = False

            for ordered in items:
                matches = filter_inventory_products(catalog, ordered.item)
                if not matches:
                    flags.append(f"unknown_item:{ordered.item}")
                    unavailable_notes.append(f"{ordered.item} (not in our store)")
                    continue

                product = matches[0]
                norm_qty, norm_unit, converted = normalize_quantity_to_catalog_unit(
                    ordered.qty,
                    ordered.unit,
                    product.get("unit", "piece"),
                )
                if converted:
                    any_unit_converted = True
                    flags.append(f"unit_normalized:{product['name']}")

                available = float(product.get("stock_quantity", 0))
                if available < norm_qty:
                    flags.append(f"insufficient_stock:{product['name']}")
                    unavailable_notes.append(
                        f"{product['name']} (asked for {norm_qty:g} {norm_unit}, only {available:g} {product.get('unit', 'piece')} left)"
                    )
                    continue

                unit_price = float(product["price"])
                line_total = norm_qty * unit_price
                allowed_prices.append(line_total)
                grand_total += line_total

                validated_items.append(
                    OrderItem(
                        item=product["name"],
                        qty=norm_qty,
                        unit=norm_unit,
                    )
                )
                valid_entries.append({"product": product, "qty": norm_qty})

            if grand_total > 0:
                allowed_prices.append(grand_total)

            items = validated_items

            if not validated_items:
                flags.append("all_items_unavailable")
                intent = "product_query"
                reply = (
                    "Sorry, I couldn't place that order right now:\n"
                    + "\n".join(f"• {n}" for n in unavailable_notes)
                    + "\n\nLet me know if you'd like something else! 😊"
                )
            elif any_unit_converted or unavailable_notes or any(
                not any(_numbers_close(mentioned, ok_p) for ok_p in allowed_prices)
                for mentioned in _extract_prices(reply)
            ):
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
                    reply = "I checked your account and couldn't find any orders under your number yet. Would you like to place one? 🛒"
            elif not orders and any(s in reply.lower() for s in ("shipped", "delivered", "packaged", "confirmed")):
                flags.append("hallucinated_order_status")
                reply = "I couldn't find any past orders under your number yet. Just send me your grocery list whenever you'd like to order! 🛒"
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

    reply = format_for_whatsapp(reply)

    non_blocking_flags = {"inventory_unverified"}
    blocking_flags = [
        f for f in flags
        if f not in non_blocking_flags and not f.startswith("unit_normalized:")
    ]
    guardrail_passed = len(blocking_flags) == 0
    if not guardrail_passed:
        logger.warning(f"[guardrail:output] Phone={phone} | Flags={flags}")

    return ChatResponse(
        reply=reply,
        intent=intent,
        items=items,
        query=query,
        memory_updates=clean_memory_updates,
        original_text=original_text,
        normalized_text=normalized_text,
        guardrail_passed=guardrail_passed,
        guardrail_flags=flags,
    )
