/**
 * Pins that x402Pay's tool output carries the buyer service's message and detail on a
 * refusal — not just the reason — by running the full HTTP flow against a local merchant
 * and a local fake buyer service.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { x402Pay } from "../dist/tools/x402-pay/index.js";

const REQUIREMENTS = [{
    scheme: "exact",
    network: "eip155:8453",
    amount: "10000",
    asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
    payTo: "0x6198000000000000000000000000000000005A6e",
}];

/** A merchant that always answers 402 with the challenge in the PAYMENT-REQUIRED header. */
async function fakeMerchant() {
    const challenge = Buffer.from(JSON.stringify({ accepts: REQUIREMENTS }), "utf8").toString("base64");
    const server = createServer((req, res) => {
        res.writeHead(402, { "content-type": "application/json", "payment-required": challenge });
        res.end("{}");
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    return { server, baseUrl: `http://127.0.0.1:${port}` };
}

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

test("a 402 refused by the buyer service surfaces the message and detail in the tool output", async () => {
    const merchant = await fakeMerchant();
    const buyer = await fakeBuyerService(200, {
        authorized: false,
        reason: "insufficient_crypto_balance",
        message: "Crypto Balance has $0.50 available, $0.20 is on hold; top up to continue.",
        available_usd: "0.50",
        held_usd: "0.20",
        fee_usd: "0.01",
    });
    try {
        const result = await x402Pay({
            url: merchant.baseUrl,
            apiKey: "test-key",
            walletId: "wallet-1",
            buyerBaseUrl: buyer.baseUrl,
        });
        assert.equal(result.paid, false);
        assert.equal(result.reason, "authorize refused: insufficient_crypto_balance");
        assert.equal(result.message, "Crypto Balance has $0.50 available, $0.20 is on hold; top up to continue.");
        assert.deepEqual(result.detail, { available_usd: "0.50", held_usd: "0.20", fee_usd: "0.01" });
    } finally {
        merchant.server.close();
        buyer.server.close();
    }
});
