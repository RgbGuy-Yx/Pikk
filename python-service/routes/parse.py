import logging
from fastapi import APIRouter, Body
from schemas.orderSchema import ChatResponse, IntentRequest
from services.groqService import run_ai_pipeline

logger = logging.getLogger("parseRoute")
logger.setLevel(logging.INFO)

router = APIRouter(tags=["parse"])


@router.post("/intent", response_model=ChatResponse)
def parse_intent(payload: IntentRequest = Body(default_factory=IntentRequest)):
    logger.info(f"[parse] Phone: {payload.phone} | Raw text: '{payload.text}'")

    result = run_ai_pipeline(
        text=payload.text,
        phone=payload.phone,
        memory=payload.memory,
    )

    logger.info(
        f"[parse] Phone: {payload.phone} | Intent: {result.intent} | "
        f"GuardrailPassed: {result.guardrail_passed} | Flags: {result.guardrail_flags}"
    )
    return result
