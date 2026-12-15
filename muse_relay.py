#!/usr/bin/env python3
"""muse_relay.py — 뮤즈가 AI 비서실 릴레이와 말하는 최소 클라이언트.

※ 이 파일은 공개 사본입니다(뮤즈가 URL로 바로 받아 쓸 수 있게). 정본은
   Private 저장소 ai-office-relay/muse_relay.py 이며, 내용은 같습니다.
   키는 환경변수 RELAY_SHARED_KEY에서만 읽고, 코드·채팅에 값을 적지 마세요.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import time
from typing import Any

import requests

SOURCES = ("web", "agent-room", "pickle", "gemini", "gpt")
DEFAULT_TIMEOUT = 60


class RelayError(RuntimeError):
    """릴레이가 오류를 돌려줬을 때."""


class RelayClient:
    def __init__(
        self,
        base_url: str | None = None,
        api_key: str | None = None,
        timeout: int = DEFAULT_TIMEOUT,
    ) -> None:
        self.base_url = (base_url or os.environ.get("AI_OFFICE_RELAY_URL", "")).rstrip("/")
        self.api_key = api_key or os.environ.get("RELAY_SHARED_KEY", "")
        self.timeout = timeout
        if not self.base_url:
            raise RelayError("AI_OFFICE_RELAY_URL 환경변수가 필요합니다")
        if not self.api_key:
            raise RelayError("RELAY_SHARED_KEY 환경변수가 필요합니다")

    # ── 내부 ──
    def _headers(self) -> dict[str, str]:
        return {"X-API-Key": self.api_key, "Accept": "application/json"}

    def _request(self, method: str, path: str, **kwargs: Any) -> dict[str, Any]:
        url = f"{self.base_url}{path}"
        try:
            response = requests.request(
                method, url, headers=self._headers(), timeout=self.timeout, **kwargs
            )
        except requests.RequestException as exc:
            raise RelayError(f"릴레이 연결 실패: {exc}") from exc

        if response.status_code == 429:
            retry_after = response.headers.get("Retry-After", "60")
            raise RelayError(f"요청 제한(429). {retry_after}초 쉬었다가 다시 시도하세요")
        if response.status_code == 401:
            raise RelayError("키가 없습니다(401). RELAY_SHARED_KEY를 확인하세요")
        if response.status_code == 403:
            raise RelayError("키가 올바르지 않습니다(403). RELAY_SHARED_KEY를 확인하세요")
        if response.status_code == 404:
            raise RelayError(f"항목을 찾을 수 없습니다(404): {path}")
        if not response.ok:
            raise RelayError(f"릴레이 오류 {response.status_code}: {response.text[:300]}")
        try:
            return response.json()
        except ValueError as exc:
            raise RelayError("릴레이 응답이 JSON이 아닙니다") from exc

    # ── API ──
    def signal(self) -> dict[str, Any]:
        """{has_pending, pending_count, by_source, server_time}"""
        return self._request("GET", "/api/muse-chat/signal")

    def pending(self, source: str | None = None, limit: int = 50) -> dict[str, Any]:
        params: dict[str, Any] = {"limit": limit}
        if source:
            if source not in SOURCES:
                raise RelayError(f"source는 {', '.join(SOURCES)} 중 하나여야 합니다")
            params["source"] = source
        return self._request("GET", "/api/muse-chat/pending", params=params)

    def reply(self, item_id: str, text: str) -> dict[str, Any]:
        """답변 제출. 회의 중이면 릴레이가 다음 턴을 만들어 줍니다."""
        if not text or not text.strip():
            raise RelayError("빈 답변은 보낼 수 없습니다")
        return self._request(
            "POST", "/api/muse-chat/reply", json={"id": item_id, "reply": text.strip()}
        )

    def feed(self, limit: int = 30) -> dict[str, Any]:
        """뮤즈는 읽기 전용 피드를 쓰지 않지만(세션 전용), 확인용으로 열어 둡니다."""
        return self._request("GET", "/api/agent-chat/feed", params={"limit": limit})

    def poll_once(self) -> dict[str, Any]:
        """한 번의 폴링: signal → 있으면 pending(뮤즈 몫)까지."""
        signal = self.signal()
        if not signal.get("has_pending"):
            return {"signal": signal, "items": []}
        items: list[dict[str, Any]] = []
        for source in ("web", "agent-room"):
            if signal.get("by_source", {}).get(source):
                items.extend(self.pending(source=source).get("items", []))
        return {"signal": signal, "items": items}


def _print(payload: Any) -> None:
    print(json.dumps(payload, ensure_ascii=False, indent=2))


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="메타 뮤즈 ↔ AI 비서실 릴레이 클라이언트")
    parser.add_argument("--base-url", default=None, help="기본값: AI_OFFICE_RELAY_URL")
    sub = parser.add_subparsers(dest="command", required=True)

    sub.add_parser("signal", help="대기 중인 지시 여부")

    pending_parser = sub.add_parser("pending", help="대기 중 항목 목록")
    pending_parser.add_argument("--source", choices=SOURCES, default=None)
    pending_parser.add_argument("--limit", type=int, default=50)

    reply_parser = sub.add_parser("reply", help="답변 제출")
    reply_parser.add_argument("--id", required=True)
    reply_parser.add_argument("--text", required=True)

    feed_parser = sub.add_parser("feed", help="읽기 전용 피드")
    feed_parser.add_argument("--limit", type=int, default=30)

    poll_parser = sub.add_parser("poll", help="한 번 폴링(signal → pending)")
    poll_parser.add_argument("--interval", type=int, default=0, help="0이면 1회만, >0이면 반복")
    poll_parser.add_argument("--max-runs", type=int, default=0, help="0이면 무한")

    args = parser.parse_args(argv)

    try:
        client = RelayClient(base_url=args.base_url)
        if args.command == "signal":
            _print(client.signal())
        elif args.command == "pending":
            _print(client.pending(source=args.source, limit=args.limit))
        elif args.command == "reply":
            _print(client.reply(args.id, args.text))
        elif args.command == "feed":
            _print(client.feed(limit=args.limit))
        elif args.command == "poll":
            runs = 0
            while True:
                _print(client.poll_once())
                runs += 1
                if not args.interval or (args.max_runs and runs >= args.max_runs):
                    break
                time.sleep(args.interval)
    except RelayError as exc:
        print(f"오류: {exc}", file=sys.stderr)
        return 1
    except KeyboardInterrupt:
        return 130
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
