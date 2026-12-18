/**
 * Pins that x402PayTool's tool output carries the buyer service's message and detail on a
 * refusal — not just the reason — by running the full MCP-transport flow against a stdio
 * fixture merchant and a local fake buyer service.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { x402PayTool } from "../dist/tools/x402-pay-tool/index.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURE_MERCHANT = join(HERE, "fixture-merchant.mjs");

/** A fake buyer service whose /authorize replies with the given JSON body + status. */
async function fakeBuyerService(status, body) {
    const server = createServer((req, res) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(body));
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    return { server, baseUrl: `http://127.0.0.1:${port}` };
}

test("a tool call refused by the buyer service surfaces the message and detail in the tool output", async () => {
    const buyer = await fakeBuyerService(200, {
        authorized: false,
        reason: "insufficient_crypto_balance",
        message: "Crypto Balance has $0.50 available, $0.20 is on hold; top up to continue.",
        available_usd: "0.50",
        held_usd: "0.20",
        fee_usd: "0.01",
    });
    try {
        const result = await x402PayTool({
            server: { command: process.execPath, args: [FIXTURE_MERCHANT] },
            toolName: "premium_data",
            arguments: { query: "gold" },
            apiKey: "test-key",
            walletId: "wallet-1",
            buyerBaseUrl: buyer.baseUrl,
        });
        assert.equal(result.paid, false);
        assert.equal(result.reason, "authorize refused: insufficient_crypto_balance");
        assert.equal(result.message, "Crypto Balance has $0.50 available, $0.20 is on hold; top up to continue.");
        assert.deepEqual(result.detail, { available_usd: "0.50", held_usd: "0.20", fee_usd: "0.01" });
        assert.ok(result.result, "the original challenge result is still returned");
    } finally {
        buyer.server.close();
    }
});
