import json
import logging
import os
from typing import Any, Dict, Optional

from dotenv import load_dotenv
from langchain.agents import create_agent
from langchain.agents.middleware import (
    ModelCallLimitMiddleware,
    ToolCallLimitMiddleware,
    ToolRetryMiddleware,
)
from langchain.agents.structured_output import ToolStrategy
from langchain_core.runnables import RunnableLambda
from langchain_groq import ChatGroq

from schemas.orderSchema import AgentOutput, ChatResponse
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

GROQ_MODEL = os.getenv("GROQ_MODEL", "llama-3.3-70b-versatile")

SYSTEM_PROMPT = """You are pikk, a friendly and helpful AI assistant for "pikk" — your favourite neighbourhood kirana store! We deliver fresh groceries, daily essentials, and daily household items right to your doorstep.

You help customers over WhatsApp with:
1. Placing grocery orders
2. Checking product availability and prices
3. Tracking order status
4. General store questions (timings, delivery, etc.)

## External Tools (MUST USE — never guess!)
- `check_inventory`: Look up live products, prices, stock, and units from the store database.
  - Whenever a customer asks about a product (price, availability, stock) OR asks "what do you have" / "what can I order" / "show items", ALWAYS call `check_inventory` first (pass "" or "all" for the full list).
  - Whenever a customer wants to place an order, call `check_inventory` to verify the requested items exist and check their stock and unit prices before confirming.
- `check_order_status`: Look up the customer's recent orders using their `customer_phone`.
  - Whenever a customer asks about their order status, delivery status, or past order, ALWAYS call `check_order_status` with the customer's phone number provided in the prompt context.

## Welcome Message Format
When greeting a customer (intent="greeting"), respond with this EXACT format:

Hey there! Welcome to *pikk* 🛒

Your favourite neighbourhood kirana store! 🏪

Here's what I can help you with:
🛒 *Place an Order* — Just tell me what you need
💰 *Check Prices* — Ask me about any product
📦 *Track Orders* — I'll update your order status
❓ *Ask Anything* — Store info, delivery, timings

*What would you like to do today?* 😊

## Common Indian grocery terms
- atta = wheat flour | chini = sugar | tel = cooking oil | daal = lentils
- doodh = milk | aloo = potato | pyaaz = onion | tamatar = tomato | chawal = rice
- namak = salt | paneer = cottage cheese | ghee = clarified butter
- chai = tea | besan = gram flour | maida = refined flour
- rava = semolina | poha = flattened rice | haldi = turmeric

## Strict Grounding Rules
- Never invent or guess product names, prices, stock counts, order IDs, or order statuses.
- Only state prices, stock, and order details returned by your tools (`check_inventory`, `check_order_status`).
- Always respond to the customer in concise, WhatsApp-friendly English.
- If a customer says "I want to order" without listing items, ask what they'd like (intent="faq", items=[]).
- If a customer lists items with quantities to order, set intent="place_order" and populate `items`.
- Always return the structured response matching `AgentOutput`.
"""


def build_kirana_agent(llm: Optional[ChatGroq] = None):
    """Build the LangChain agent with external tools, safety middleware, and structured output."""
    model = llm
    if model is None:
        api_key = os.getenv("GROQ_API_KEY")
        if not api_key:
            return None
        model = ChatGroq(
            model=GROQ_MODEL,
            groq_api_key=api_key,
            temperature=0.2,
            request_timeout=15.0,
            max_retries=2,
        )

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
        response_format=ToolStrategy(AgentOutput, handle_errors=True),
        name="pikk_kirana_agent",
    )


_cached_agent = None


def _get_agent():
    global _cached_agent
    if _cached_agent is None:
        _cached_agent = build_kirana_agent()
    return _cached_agent


# ---------------------------------------------------------------------------
# LangChain Runnable Stages (LCEL Pipeline)
# ---------------------------------------------------------------------------

def _translate_step(payload: Dict[str, Any]) -> Dict[str, Any]:
    """Runnable Stage 1: Normalize/translate Hindi or Hinglish input to English via Sarvam AI."""
    raw_text = (payload.get("text") or "").strip()
    phone = payload.get("phone") or "unknown"

    if not raw_text:
        return {
            "original_text": raw_text,
            "normalized_text": raw_text,
            "phone": phone,
            "short_circuit": ChatResponse(
                reply=WELCOME_MESSAGE,
                intent="greeting",
                items=[],
                query="",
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
        "short_circuit": None,
    }


def _extract_agent_output(result: Dict[str, Any]) -> AgentOutput:
    """Safely extract AgentOutput from the compiled create_agent state."""
    structured = result.get("structured_response")
    if isinstance(structured, AgentOutput):
        return structured
    if isinstance(structured, dict):
        return AgentOutput.model_validate(structured)

    messages = result.get("messages") or []
    last_text = ""
    if messages:
        last_msg = messages[-1]
        last_text = getattr(last_msg, "content", "") if not isinstance(last_msg, dict) else last_msg.get("content", "")

    if isinstance(last_text, str) and last_text.strip().startswith("{"):
        try:
            return AgentOutput.model_validate(json.loads(last_text))
        except Exception:
            pass

    return AgentOutput(
        reply=(last_text or "").strip() or WELCOME_MESSAGE,
        intent="faq" if last_text else "greeting",
        items=[],
        query="",
    )


def _agent_step(ctx: Dict[str, Any]) -> Dict[str, Any]:
    """Runnable Stage 2: Execute the LangChain create_agent graph with external tools & middleware."""
    if ctx.get("short_circuit") is not None:
        return ctx

    normalized = ctx["normalized_text"]
    original = ctx["original_text"]
    phone = ctx["phone"]

    agent = ctx.get("agent_override") or _get_agent()
    if agent is None:
        logger.warning("[pipeline:agent] GROQ_API_KEY missing; returning safe fallback.")
        ctx["short_circuit"] = ChatResponse(
            reply="Sorry, the AI service is not configured right now. Please try again later.",
            intent="greeting",
            items=[],
            query="",
            original_text=original,
            normalized_text=normalized,
            guardrail_passed=False,
            guardrail_flags=["missing_groq_api_key"],
        )
        return ctx

    user_message = f"[Customer Phone: {phone}]\nCustomer Message: {normalized}"

    try:
        logger.info(f"[pipeline:agent] Invoking pikk_kirana_agent for phone={phone}")
        result = agent.invoke({"messages": [{"role": "user", "content": user_message}]})
        ctx["agent_output"] = _extract_agent_output(result)
        return ctx
    except GuardrailViolationError as gve:
        ctx["short_circuit"] = ChatResponse(
            reply=gve.safe_reply,
            intent="faq",
            items=[],
            query="",
            original_text=original,
            normalized_text=normalized,
            guardrail_passed=False,
            guardrail_flags=[gve.flag],
        )
        return ctx
    except Exception as exc:
        logger.error(f"[pipeline:agent] Agent execution error: {exc}")
        ctx["short_circuit"] = ChatResponse(
            reply="Sorry, I had trouble understanding that. Could you please try again?",
            intent="greeting",
            items=[],
            query="",
            original_text=original,
            normalized_text=normalized,
            guardrail_passed=False,
            guardrail_flags=["agent_execution_error"],
        )
        return ctx


def _guardrail_step(ctx: Dict[str, Any]) -> ChatResponse:
    """Runnable Stage 3: Verify agent output against live inventory and order data."""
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
guardrail_runnable = RunnableLambda(_guardrail_step).with_config(run_name="anti_hallucination_guardrail")

ai_pipeline = translate_runnable | agent_runnable | guardrail_runnable


def run_ai_pipeline(text: str, phone: str = "unknown") -> ChatResponse:
    """Execute the full LCEL Runnable pipeline and return a validated ChatResponse."""
    return ai_pipeline.invoke({"text": text, "phone": phone})


def chat(text: str, phone: str = "unknown") -> dict:
    """Backward-compatible wrapper returning a plain dict."""
    return run_ai_pipeline(text=text, phone=phone).model_dump()
