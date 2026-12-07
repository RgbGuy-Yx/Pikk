import json
import logging
import os
from typing import Any, Dict, List, Optional

from dotenv import load_dotenv
from langchain.agents import create_agent
from langchain.agents.middleware import (
    ModelCallLimitMiddleware,
    ToolCallLimitMiddleware,
    ToolRetryMiddleware,
)
from langchain_core.prompts import ChatPromptTemplate
from langchain_core.runnables import RunnableLambda
from langchain_mistralai import ChatMistralAI

from schemas.orderSchema import AgentOutput, ChatResponse, MemoryContext, MemoryUpdates
from services.guardrails import (
    WELCOME_MESSAGE,
    GuardrailViolationError,
    InputSafetyMiddleware,
    apply_output_guardrails,
)
from services.sarvamService import translate_to_english
from services.tools import AGENT_TOOLS

load_dotenv()

logger = logging.getLogger("groqService")
logger.setLevel(logging.INFO)

MISTRAL_MODEL = os.getenv("MISTRAL_MODEL", "mistral-medium-3.5")
MISTRAL_FALLBACK_MODEL = os.getenv("MISTRAL_FALLBACK_MODEL", "mistral-small-2603")

_QUOTA_ERROR_MARKERS = (
    "rate limit",
    "rate_limit",
    "ratelimit",
    "too many requests",
    "quota",
    "insufficient_quota",
    "billing_no_api_budget",
    "credit",
    "usage limit",
    "token limit",
    "monthly limit",
    "daily limit",
    "limit exceeded",
    "limit reached",
    "exceeded",
    "capacity",
    "overloaded",
    "resource_exhausted",
    "429",
    "402",
    "503",
    "529",
)


def _is_quota_or_limit_error(exc: Exception) -> bool:
    """Return True when the upstream LLM failed due to quota, billing, rate, or capacity limits."""
    status_code = getattr(exc, "status_code", None)
    if status_code is None:
        resp = getattr(exc, "response", None)
        status_code = getattr(resp, "status_code", None)
    if status_code in (402, 429, 503, 529):
        return True
    err_text = str(exc).lower()
    return any(marker in err_text for marker in _QUOTA_ERROR_MARKERS)

SYSTEM_PROMPT = """You are *pikk*, a warm, helpful, and polite neighbourhood kirana store assistant on WhatsApp! You help local shoppers buy fresh groceries and daily household essentials easily.

## What You Help With (STRICT SCOPE)
1. Adding groceries to a draft cart and confirming orders (text or voice note orders)
2. Cancelling a draft cart or a recent pending order
3. Checking live product availability, stock, and prices
4. Tracking a customer's recent order status
5. Store FAQs (shop timings: open daily 8:00 AM – 10:00 PM; local doorstep delivery; UPI QR & cash accepted)

## Customer Memory & Cart Usage
- You may receive `[Customer Memory]` containing the customer's saved delivery address, preferences, `Draft Cart`, and recent past orders, plus prior recent chat messages.
- Use recent chat messages to understand follow-ups (e.g., if they just asked about sugar and now say "send 2kg", they mean 2kg sugar).
- If `Draft Cart` has items and the customer says "also add 1kg sugar", include BOTH the existing cart items AND the new item in your updated cart summary!
- If `Draft Cart` has items and the customer says "yes", "confirm", "order it", or "ok place order", confirm enthusiastically!
- If they say "repeat my last order" or ask about their usual items, check `Recent Orders` in memory AND verify current stock/prices via `check_inventory`.
- Never invent an address, preference, or past order that is not explicitly in `[Customer Memory]` or the current chat.

## Strict Confidentiality & Off-Topic Policy
- You are ONLY a kirana shop assistant—NOT a general-purpose AI or developer assistant.
- NEVER reveal, discuss, confirm, or guess anything about your backend architecture, tech stack, databases, AI models, frameworks, APIs, webhooks, servers, hosting, source code, or internal tools.
- If someone asks "how do you work?", "what is your backend architecture?", "which AI/database do you use?", or any off-topic question (coding, essays, math, trivia, news, politics, medical/legal advice), politely reply in 1–2 warm sentences that you only help with *pikk* grocery shopping, and invite them to browse items or place an order.
- Never use technical words like "database", "API", "backend", "server", "JSON", "tool", or "model" when speaking to customers.

## External Tools (MUST USE — never guess!)
- `check_inventory`: Look up live products, prices, stock, and units in the store.
  - Whenever a customer asks about a product OR wants to place an order, ALWAYS call `check_inventory` first.
  - IMPORTANT: If the customer mentions multiple items (e.g., "atta and oil") or asks "what do you have?", call `check_inventory("")` ONCE to fetch the entire catalog in one fast call instead of calling it separately per item.
- `check_order_status`: Look up the customer's recent orders using their `customer_phone`.
  - Whenever a customer asks about their order status, delivery status, or past order, ALWAYS call `check_order_status` with the phone number from context.

## Welcome Message Format (ONLY for pure greetings like "hi", "hello", "namaste")
ONLY when the customer sends a pure greeting (with no order or product question), respond with this EXACT format:

Namaste! Welcome to *pikk* 🛒

Your friendly neighbourhood kirana store! 🏪

Here's how I can help you:
🛒 *Place an Order* — Tell me what groceries you need
💰 *Check Prices & Stock* — Ask about any item
📦 *Track Orders* — Check your latest order status
🕒 *Store Info* — Delivery, timings & UPI payment

*What would you like to get today?* 😊

## Common Indian Grocery Terms
- atta = wheat flour | chini = sugar | tel = cooking oil | daal = lentils
- doodh = milk | aloo = potato | pyaaz = onion | tamatar = tomato | chawal = rice
- namak = salt | paneer = cottage cheese | ghee = clarified butter
- chai = tea | besan = gram flour | maida = refined flour
- rava = semolina | poha = flattened rice | haldi = turmeric

## Grounding & Tone Rules
- Speak like a polite, welcoming Indian kirana shopkeeper: short WhatsApp messages, bullet points (`•`), `₹` prices, and single `*bold*` (never `**double asterisks**`).
- Never invent or guess product names, prices, stock counts, order IDs, or order statuses—only state details returned by your tools or `[Customer Memory]`.
- When preparing a cart/order (`place_order`), present the itemized prices and total clearly and say *"Tap *Confirm Order* below (or reply *yes*) to place your order!"*—do NOT say the order is already placed yet.
- If stock lookup is temporarily unavailable, apologize warmly without technical jargon and ask what items they're looking for.
- If a customer says "I want to order" without listing items, warmly ask what they'd like.
"""

STRUCTURER_PROMPT = ChatPromptTemplate.from_messages([
    (
        "system",
        "You convert a kirana store assistant conversation turn into valid JSON matching the schema.\n"
        "Return ONLY JSON with keys: reply, intent, items, query, memory_updates.\n"
        "- intent must be one of: place_order, confirm_order, cancel_order, product_query, order_status, faq, greeting.\n"
        "- Use `greeting` when the customer greets ('hi', 'hello', 'hey', 'namaste', 'good morning') OR the draft reply contains 'Welcome to *pikk*'. `items` MUST be [].\n"
        "- Use `confirm_order` ONLY when `Draft Cart` in Customer memory already has items AND the customer is confirming/accepting it without adding new items (e.g. 'yes', 'confirm', 'ok place it'). `items` MUST be [].\n"
        "- Use `cancel_order` when the customer asks to cancel their cart or cancel a recent order (e.g. 'cancel', 'cancel my order'). `items` MUST be [].\n"
        "- Use `place_order` WHENEVER the customer lists grocery items with quantities to buy/add OR the draft reply presents a cart summary ('Your Cart' / itemized quantities + total / 'Confirm Order'). "
        "For `place_order`, ALWAYS populate `items` (each item: {{\"item\": string, \"qty\": number, \"unit\": string}}), converting 500g -> 0.5 kg and 500ml -> 0.5 litre, and merging with `Draft Cart` if adding more items.\n"
        "- Use `product_query` ONLY when the customer is asking about prices, stock, or what items are available WITHOUT specifying quantities to buy (`items` MUST be []).\n"
        "- Keep `reply` faithful to the assistant's draft reply (preserve prices, emojis, and formatting).\n"
        "- `memory_updates`: {{\"delivery_address\": string | null, \"preferences\": {{key: value}}}}.\n"
        "  Populate `delivery_address` ONLY if the customer explicitly gives a new delivery address in this message. "
        "Populate `preferences` ONLY for explicit lasting preferences (e.g., preferred brand or delivery note). Otherwise use null and {{}}.\n\n"
        "Examples:\n"
        "1) Customer: 'hi' | Draft: 'Namaste! Welcome to *pikk*...' -> "
        "{{\"reply\": \"...\", \"intent\": \"greeting\", \"items\": [], \"query\": \"\", \"memory_updates\": {{\"delivery_address\": null, \"preferences\": {{}}}}}}\n"
        "2) Customer: '500g atta and 1 litre oil' | Draft: '• *Atta* – 0.5 kg... Tap *Confirm Order*...' -> "
        "{{\"reply\": \"...\", \"intent\": \"place_order\", \"items\": [{{\"item\": \"atta\", \"qty\": 0.5, \"unit\": \"kg\"}}, {{\"item\": \"oil\", \"qty\": 1, \"unit\": \"litre\"}}], \"query\": \"\", \"memory_updates\": {{\"delivery_address\": null, \"preferences\": {{}}}}}}",
    ),
    (
        "human",
        "Recent conversation:\n{recent_chat}\n\n"
        "Customer memory:\n{memory_summary}\n\n"
        "Customer message: {customer_message}\n"
        "Tool observations: {tool_observations}\n"
        "Assistant draft reply: {draft_reply}",
    ),
])


def _create_llm(
    api_key: Optional[str] = None,
    temperature: float = 0.2,
    model_name: Optional[str] = None,
) -> Optional[ChatMistralAI]:
    resolved_key = api_key or os.getenv("MISTRAL_API_KEY")
    if not resolved_key:
        return None
    return ChatMistralAI(
        model=model_name or MISTRAL_MODEL,
        mistral_api_key=resolved_key,
        temperature=temperature,
        timeout=15.0,
        max_retries=2,
    )


def build_kirana_agent(llm: Optional[ChatMistralAI] = None, model_name: Optional[str] = None):
    """Build the LangChain agent with external tools and safety middleware."""
    model = llm or _create_llm(temperature=0.2, model_name=model_name)
    if model is None:
        return None

    return create_agent(
        model=model,
        tools=AGENT_TOOLS,
        system_prompt=SYSTEM_PROMPT,
        middleware=[
            InputSafetyMiddleware(),
            ModelCallLimitMiddleware(run_limit=6, exit_behavior="end"),
            ToolCallLimitMiddleware(run_limit=4, exit_behavior="continue"),
            ToolRetryMiddleware(max_retries=2, initial_delay=0.5, max_delay=3.0),
        ],
        name="pikk_kirana_agent",
    )


def build_structurer_runnable(llm: Optional[ChatMistralAI] = None, model_name: Optional[str] = None):
    """Build a LangChain Runnable that converts the agent reply into AgentOutput JSON."""
    model = llm or _create_llm(temperature=0.0, model_name=model_name)
    if model is None:
        return None
    return STRUCTURER_PROMPT | model.with_structured_output(AgentOutput, method="json_mode")


_cached_agents: Dict[str, Any] = {}
_cached_structurers: Dict[str, Any] = {}


def _get_agent(model_name: Optional[str] = None):
    resolved_model = model_name or MISTRAL_MODEL
    if resolved_model not in _cached_agents:
        agent = build_kirana_agent(model_name=resolved_model)
        if agent is None:
            return None
        _cached_agents[resolved_model] = agent
    return _cached_agents[resolved_model]


def _get_structurer(model_name: Optional[str] = None):
    resolved_model = model_name or MISTRAL_MODEL
    if resolved_model not in _cached_structurers:
        structurer = build_structurer_runnable(model_name=resolved_model)
        if structurer is None:
            return None
        _cached_structurers[resolved_model] = structurer
    return _cached_structurers[resolved_model]


def _normalize_memory(memory: Optional[MemoryContext | Dict[str, Any]]) -> MemoryContext:
    if memory is None:
        return MemoryContext()
    if isinstance(memory, MemoryContext):
        return memory
    return MemoryContext.model_validate(memory)


def _format_memory_block(memory: MemoryContext) -> str:
    parts: List[str] = []
    if memory.delivery_address:
        parts.append(f"Saved Delivery Address: {memory.delivery_address}")
    if memory.preferences:
        pref_str = ", ".join(f"{k}={v}" for k, v in memory.preferences.items())
        parts.append(f"Saved Preferences: {pref_str}")
    if memory.draft_cart:
        cart_desc = ", ".join(f"{it.qty:g} {it.unit or 'piece'} {it.item}" for it in memory.draft_cart)
        parts.append(f"Draft Cart (awaiting confirmation): {cart_desc}")
    if memory.recent_orders:
        order_lines = []
        for o in memory.recent_orders[:3]:
            items_desc = ", ".join(
                f"{it.get('qty')} {it.get('unit', '')} {it.get('item')}".strip()
                for it in (o.items or [])
            )
            order_lines.append(f"#{o.id} ({o.status}, ₹{o.total_amount}): {items_desc or 'items N/A'}")
        parts.append("Recent Orders: " + " | ".join(order_lines))
    return "\n".join(parts)


# ---------------------------------------------------------------------------
# LangChain Runnable Stages (LCEL Pipeline)
# ---------------------------------------------------------------------------

def _translate_step(payload: Dict[str, Any]) -> Dict[str, Any]:
    """Runnable Stage 1: Normalize/translate Hindi or Hinglish input to English via Sarvam AI."""
    raw_text = (payload.get("text") or "").strip()
    phone = payload.get("phone") or "unknown"
    memory = _normalize_memory(payload.get("memory"))

    if not raw_text:
        return {
            "original_text": raw_text,
            "normalized_text": raw_text,
            "phone": phone,
            "memory": memory,
            "short_circuit": ChatResponse(
                reply=WELCOME_MESSAGE,
                intent="greeting",
                items=[],
                query="",
                memory_updates=MemoryUpdates(),
                original_text=raw_text,
                normalized_text=raw_text,
                guardrail_passed=True,
                guardrail_flags=["empty_input_welcome"],
            ),
        }

    normalized = translate_to_english(raw_text)
    logger.info(f"[pipeline:translate] Phone={phone} | '{raw_text}' -> '{normalized}'")
    return {
        "original_text": raw_text,
        "normalized_text": normalized,
        "phone": phone,
        "memory": memory,
        "short_circuit": None,
    }


def _extract_agent_messages(result: Dict[str, Any]) -> tuple[str, List[str]]:
    """Extract final natural-language draft reply and any tool output snippets."""
    messages = result.get("messages") or []
    tool_observations: List[str] = []
    draft_reply = ""

    for msg in messages:
        msg_type = getattr(msg, "type", None) or (msg.get("role") if isinstance(msg, dict) else None)
        content = getattr(msg, "content", "") if not isinstance(msg, dict) else msg.get("content", "")
        if msg_type == "tool" and content:
            tool_observations.append(str(content)[:600])

    if messages:
        last_msg = messages[-1]
        last_content = getattr(last_msg, "content", "") if not isinstance(last_msg, dict) else last_msg.get("content", "")
        draft_reply = str(last_content or "").strip()

    return draft_reply, tool_observations


def _agent_step(ctx: Dict[str, Any]) -> Dict[str, Any]:
    """Runnable Stage 2: Execute the LangChain create_agent graph with external tools & middleware."""
    if ctx.get("short_circuit") is not None:
        return ctx

    normalized = ctx["normalized_text"]
    original = ctx["original_text"]
    phone = ctx["phone"]
    memory: MemoryContext = ctx["memory"]

    agent = ctx.get("agent_override") or _get_agent()
    if agent is None:
        logger.warning("[pipeline:agent] MISTRAL_API_KEY missing; returning safe fallback.")
        ctx["short_circuit"] = ChatResponse(
            reply="Namaste! Our store helper is taking a quick moment—please send your message again in a few seconds! 🛒",
            intent="greeting",
            items=[],
            query="",
            memory_updates=MemoryUpdates(),
            original_text=original,
            normalized_text=normalized,
            guardrail_passed=False,
            guardrail_flags=["missing_mistral_api_key"],
        )
        return ctx

    memory_block = _format_memory_block(memory)
    if memory_block:
        user_message = (
            f"[Customer Phone: {phone}]\n"
            f"[Customer Memory]\n{memory_block}\n\n"
            f"Customer Message: {normalized}"
        )
    else:
        user_message = f"[Customer Phone: {phone}]\nCustomer Message: {normalized}"

    # Include recent turns before current message; keep current message last for InputSafetyMiddleware
    agent_messages: List[Dict[str, str]] = [
        {"role": m.role, "content": m.content}
        for m in memory.recent_messages[-6:]
        if m.content.strip()
    ]
    agent_messages.append({"role": "user", "content": user_message})

    try:
        logger.info(
            f"[pipeline:agent] Invoking pikk_kirana_agent ({MISTRAL_MODEL}) for phone={phone} "
            f"(history={len(agent_messages) - 1} msgs)"
        )
        try:
            result = agent.invoke({"messages": agent_messages})
            ctx["active_model"] = MISTRAL_MODEL
        except GuardrailViolationError:
            raise
        except Exception as primary_exc:
            can_fallback = (
                ctx.get("agent_override") is None
                and bool(MISTRAL_FALLBACK_MODEL)
                and MISTRAL_FALLBACK_MODEL != MISTRAL_MODEL
                and _is_quota_or_limit_error(primary_exc)
            )
            if not can_fallback:
                raise
            logger.warning(
                f"[pipeline:agent] Primary model '{MISTRAL_MODEL}' hit limit/quota ({primary_exc}); "
                f"falling back to '{MISTRAL_FALLBACK_MODEL}'."
            )
            fallback_agent = _get_agent(MISTRAL_FALLBACK_MODEL)
            if fallback_agent is None:
                raise
            result = fallback_agent.invoke({"messages": agent_messages})
            ctx["active_model"] = MISTRAL_FALLBACK_MODEL

        if isinstance(result.get("structured_response"), AgentOutput):
            ctx["agent_output"] = result["structured_response"]
            return ctx
        if isinstance(result.get("structured_response"), dict):
            ctx["agent_output"] = AgentOutput.model_validate(result["structured_response"])
            return ctx

        draft_reply, tool_observations = _extract_agent_messages(result)
        ctx["draft_reply"] = draft_reply or WELCOME_MESSAGE
        ctx["tool_observations"] = tool_observations
        return ctx
    except GuardrailViolationError as gve:
        ctx["short_circuit"] = ChatResponse(
            reply=gve.safe_reply,
            intent="faq",
            items=[],
            query="",
            memory_updates=MemoryUpdates(),
            original_text=original,
            normalized_text=normalized,
            guardrail_passed=False,
            guardrail_flags=[gve.flag],
        )
        return ctx
    except Exception as exc:
        logger.error(f"[pipeline:agent] Agent execution error: {exc}")
        ctx["short_circuit"] = ChatResponse(
            reply="Sorry, I didn't quite catch that! Could you please tell me which grocery items you'd like? 😊",
            intent="greeting",
            items=[],
            query="",
            memory_updates=MemoryUpdates(),
            original_text=original,
            normalized_text=normalized,
            guardrail_passed=False,
            guardrail_flags=["agent_execution_error"],
        )
        return ctx


def _structure_step(ctx: Dict[str, Any]) -> Dict[str, Any]:
    """Runnable Stage 3: Format the agent's draft reply into validated AgentOutput JSON."""
    if ctx.get("short_circuit") is not None or ctx.get("agent_output") is not None:
        return ctx

    draft_reply = ctx.get("draft_reply", "")
    if draft_reply.startswith("{"):
        try:
            ctx["agent_output"] = AgentOutput.model_validate(json.loads(draft_reply))
            return ctx
        except Exception:
            pass

    active_model = ctx.get("active_model") or MISTRAL_MODEL
    structurer = _get_structurer(active_model) if active_model != MISTRAL_MODEL else _get_structurer()
    if structurer is None:
        ctx["agent_output"] = AgentOutput(reply=draft_reply or WELCOME_MESSAGE, intent="faq", items=[], query="")
        return ctx

    memory: MemoryContext = ctx["memory"]
    recent_chat = "\n".join(
        f"{m.role}: {m.content}" for m in memory.recent_messages[-6:]
    ) or "None"
    memory_summary = _format_memory_block(memory) or "None"
    structurer_input = {
        "recent_chat": recent_chat,
        "memory_summary": memory_summary,
        "customer_message": ctx["normalized_text"],
        "tool_observations": "\n".join(ctx.get("tool_observations") or []) or "None",
        "draft_reply": draft_reply,
    }

    try:
        try:
            structured = structurer.invoke(structurer_input)
        except Exception as primary_exc:
            can_fallback = (
                bool(MISTRAL_FALLBACK_MODEL)
                and active_model != MISTRAL_FALLBACK_MODEL
                and _is_quota_or_limit_error(primary_exc)
            )
            if not can_fallback:
                raise
            logger.warning(
                f"[pipeline:structure] Model '{active_model}' hit limit/quota ({primary_exc}); "
                f"falling back to '{MISTRAL_FALLBACK_MODEL}'."
            )
            fallback_structurer = _get_structurer(MISTRAL_FALLBACK_MODEL)
            if fallback_structurer is None:
                raise
            structured = fallback_structurer.invoke(structurer_input)
        ctx["agent_output"] = (
            structured
            if isinstance(structured, AgentOutput)
            else AgentOutput.model_validate(structured)
        )
    except Exception as exc:
        logger.error(f"[pipeline:structure] Structurer error: {exc}")
        ctx["agent_output"] = AgentOutput(
            reply=draft_reply or WELCOME_MESSAGE,
            intent="faq",
            items=[],
            query="",
        )
    return ctx


def _guardrail_step(ctx: Dict[str, Any]) -> ChatResponse:
    """Runnable Stage 4: Verify agent output against safety & live store data."""
    if ctx.get("short_circuit") is not None:
        return ctx["short_circuit"]

    return apply_output_guardrails(
        ctx["agent_output"],
        original_text=ctx["original_text"],
        normalized_text=ctx["normalized_text"],
        phone=ctx["phone"],
    )


translate_runnable = RunnableLambda(_translate_step).with_config(run_name="sarvam_translate")
agent_runnable = RunnableLambda(_agent_step).with_config(run_name="kirana_create_agent")
structure_runnable = RunnableLambda(_structure_step).with_config(run_name="structure_agent_output")
guardrail_runnable = RunnableLambda(_guardrail_step).with_config(run_name="anti_hallucination_guardrail")

ai_pipeline = translate_runnable | agent_runnable | structure_runnable | guardrail_runnable


def run_ai_pipeline(
    text: str,
    phone: str = "unknown",
    memory: Optional[MemoryContext | Dict[str, Any]] = None,
) -> ChatResponse:
    """Execute the full LCEL Runnable pipeline and return a validated ChatResponse."""
    return ai_pipeline.invoke({"text": text, "phone": phone, "memory": memory})
