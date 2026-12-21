"""Safe Gmail SMTP STARTTLS connectivity check (does NOT send any email)."""

import asyncio

from smtp_client import verify_smtp_connection


async def main() -> None:
    result = await verify_smtp_connection()
    print(
        f"SMTP OK: host={result['host']} port={result['port']} "
        f"starttls={result['starttls']} from={result['from_email']}"
    )


if __name__ == "__main__":
    asyncio.run(main())
