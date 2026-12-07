import json
import logging
import os
from typing import Any, Dict, List

import requests as http_requests
from dotenv import load_dotenv
from langchain_core.tools import tool

load_dotenv()

logger = logging.getLogger("agentTools")
logger.setLevel(logging.INFO)

NODE_SERVICE_URL = os.getenv("NODE_SERVICE_URL", "http://localhost:3001").rstrip("/")
HTTP_TIMEOUT_SECONDS = float(os.getenv("NODE_SERVICE_TIMEOUT_SECONDS", "20.0"))


def fetch_inventory_catalog() -> tuple[bool, List[Dict[str, Any]]]:
    """Fetch the full live product catalog from the Node.js service."""
    try:
        resp = http_requests.get(f"{NODE_SERVICE_URL}/inventory", timeout=HTTP_TIMEOUT_SECONDS)
        if resp.status_code == 200:
            data = resp.json()
            if isinstance(data, list):
                return True, data
        logger.error(f"[tools] Inventory API returned unexpected status={resp.status_code}")
    except Exception as exc:
        logger.error(f"[tools] Inventory API error: {exc}")
    return False, []


def filter_inventory_products(products: List[Dict[str, Any]], product_name: str) -> List[Dict[str, Any]]:
    """Filter catalog products by exact, substring, or word-level match."""
    cleaned = (product_name or "").strip().lower()
    if not cleaned or cleaned in {"all", "list", "items", "products", "everything", "menu", "catalog"}:
        return products

    matches = [
        p for p in products
        if cleaned in p.get("name", "").lower() or p.get("name", "").lower() in cleaned
    ]
    if not matches:
        words = [w for w in cleaned.split() if len(w) > 1]
        matches = [
            p for p in products
            if any(w in p.get("name", "").lower() for w in words)
        ]
    return matches[:5]


def fetch_customer_orders(customer_phone: str) -> tuple[bool, List[Dict[str, Any]]]:
    """Fetch recent orders for a given customer phone from the Node.js service."""
    clean_phone = (customer_phone or "").strip()
    if not clean_phone or clean_phone == "unknown":
        return False, []

    try:
        resp = http_requests.get(f"{NODE_SERVICE_URL}/orders", timeout=HTTP_TIMEOUT_SECONDS)
        if resp.status_code == 200:
            orders = resp.json()
            if isinstance(orders, list):
                matching = [
                    o for o in orders
                    if str(o.get("customer_phone", "")).strip() == clean_phone
                ]
                return True, matching[:5]
        logger.error(f"[tools] Orders API returned unexpected status={resp.status_code}")
    except Exception as exc:
        logger.error(f"[tools] Orders API error: {exc}")
    return False, []


@tool
def check_inventory(product_name: str) -> str:
    """Look up live products in the store inventory from the backend API.

    Args:
        product_name: Product name to search for (e.g., 'atta', 'sugar', 'milk').
            Pass an empty string or 'all' to list all available products.
    """
    logger.info(f"[tool:check_inventory] Querying '{product_name}'")
    ok, products = fetch_inventory_catalog()
    if not ok:
        return json.dumps({"ok": False, "error": "Inventory service unavailable", "products": []})

    matched = filter_inventory_products(products, product_name)
    logger.info(f"[tool:check_inventory] Found {len(matched)} match(es) for '{product_name}'")
    return json.dumps({"ok": True, "products": matched})


@tool
def check_order_status(customer_phone: str) -> str:
    """Look up the customer's recent orders and current delivery status from the backend API.

    Args:
        customer_phone: The customer's WhatsApp phone number (e.g., '919876543210').
    """
    logger.info(f"[tool:check_order_status] Fetching orders for '{customer_phone}'")
    ok, orders = fetch_customer_orders(customer_phone)
    if not ok:
        return json.dumps({"ok": False, "error": "Order lookup unavailable or unknown phone", "orders": []})

    summarized = [
        {
            "id": o.get("id"),
            "status": o.get("status"),
            "total_amount": o.get("total_amount"),
            "created_at": o.get("created_at"),
            "items": [
                {
                    "name": (oi.get("products") or {}).get("name"),
                    "quantity": oi.get("quantity"),
                    "unit": (oi.get("products") or {}).get("unit"),
                }
                for oi in (o.get("order_items") or [])
            ],
        }
        for o in orders
    ]
    return json.dumps({"ok": True, "orders": summarized})


AGENT_TOOLS = [check_inventory, check_order_status]
