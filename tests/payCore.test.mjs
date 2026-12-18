/**
 * Pins how `buildPaymentForChallenge` reports a buyer-service refusal: the reason stays
 * human-readable, the service's `message` and Crypto Balance `detail` amounts come through when
 * sent, and nothing is signed.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { Wallet } from "ethers";
import { buildPaymentForChallenge } from "../dist/tools/payCore.js";

const REQUIREMENTS = [{
    scheme: "exact",
    network: "eip155:8453",
    amount: "10000",
    asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
    payTo: "0x6198000000000000000000000000000000005A6e",
}];

/** Start a fake buyer service whose /authorize replies with the given JSON body + status. */
async function fakeBuyerService(status, body) {
    const server = createServer((req, res) => {
        let raw = "";
        req.on("data", (chunk) => { raw += chunk; });
        req.on("end", () => {
            res.writeHead(status, { "content-type": "application/json" });
            res.end(JSON.stringify(body));
        });
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    return { server, baseUrl: `http://127.0.0.1:${port}` };
}

test("insufficient_crypto_balance refusal returns the reason, message and the three amounts", async () => {
    const { server, baseUrl } = await fakeBuyerService(200, {
        authorized: false,
        reason: "insufficient_crypto_balance",
        message: "Crypto Balance has $0.50 available, $0.20 is on hold; top up to continue.",
        available_usd: "0.50",
        held_usd: "0.20",
        fee_usd: "0.01",
    });
    try {
        const result = await buildPaymentForChallenge({
            accepts: REQUIREMENTS,
            apiKey: "test-key",
            walletId: "wallet-1",
            keys: {},
            buyerBaseUrl: baseUrl,
        });
        assert.equal(result.ok, false);
        assert.equal(result.reason, "authorize refused: insufficient_crypto_balance");
        assert.equal(result.message, "Crypto Balance has $0.50 available, $0.20 is on hold; top up to continue.");
        assert.deepEqual(result.detail, { available_usd: "0.50", held_usd: "0.20", fee_usd: "0.01" });
        assert.equal(result.paymentPayload, undefined);
    } finally {
        server.close();
    }
});

test("testnet_daily_limit_reached refusal carries detail.limit", async () => {
    const { server, baseUrl } = await fakeBuyerService(200, {
        authorized: false,
        reason: "testnet_daily_limit_reached",
        message: "The daily limit of 50 free testnet payments is reached. It resets at 00:00 UTC.",
        limit: 50,
    });
    try {
        const result = await buildPaymentForChallenge({
            accepts: REQUIREMENTS,
            apiKey: "test-key",
            walletId: "wallet-1",
            keys: {},
            buyerBaseUrl: baseUrl,
        });
        assert.equal(result.ok, false);
        assert.equal(result.reason, "authorize refused: testnet_daily_limit_reached");
        assert.deepEqual(result.detail, { limit: 50 });
    } finally {
        server.close();
    }
});

test("a refusal with a null held_usd omits it from detail", async () => {
    const { server, baseUrl } = await fakeBuyerService(200, {
        authorized: false,
        reason: "insufficient_crypto_balance",
        message: "Crypto Balance has $0.50 available; top up to continue.",
        available_usd: "0.50",
        held_usd: null,
        fee_usd: "0.01",
    });
    try {
        const result = await buildPaymentForChallenge({
            accepts: REQUIREMENTS,
            apiKey: "test-key",
            walletId: "wallet-1",
            keys: {},
            buyerBaseUrl: baseUrl,
        });
        assert.equal(result.ok, false);
        assert.deepEqual(result.detail, { available_usd: "0.50", fee_usd: "0.01" });
        assert.equal("held_usd" in result.detail, false);
    } finally {
        server.close();
    }
});

test("a refusal without a message has no message field", async () => {
    const { server, baseUrl } = await fakeBuyerService(200, {
        authorized: false,
        reason: "domain_not_allowed",
    });
    try {
        const result = await buildPaymentForChallenge({
            accepts: REQUIREMENTS,
            apiKey: "test-key",
            walletId: "wallet-1",
            keys: {},
            buyerBaseUrl: baseUrl,
        });
        assert.equal(result.ok, false);
        assert.equal(result.reason, "authorize refused: domain_not_allowed");
        assert.equal("message" in result, false);
        assert.equal("detail" in result, false);
    } finally {
        server.close();
    }
});

test("a non-2xx /authorize reply returns the buyer /authorize failed reason with status and body", async () => {
    const { server, baseUrl } = await fakeBuyerService(500, { error: "internal" });
    try {
        const result = await buildPaymentForChallenge({
            accepts: REQUIREMENTS,
            apiKey: "test-key",
            walletId: "wallet-1",
            keys: {},
            buyerBaseUrl: baseUrl,
        });
        assert.equal(result.ok, false);
        assert.equal(result.reason, 'buyer /authorize failed: 500 {"error":"internal"}');
        assert.equal("message" in result, false);
        assert.equal("detail" in result, false);
    } finally {
        server.close();
    }
});

test("a refusal never reaches the signing step", async () => {
    const wallet = Wallet.createRandom();
    const domain = { name: "USD Coin", version: "2", chainId: 8453, verifyingContract: REQUIREMENTS[0].asset };
    const message = {
        from: wallet.address, to: REQUIREMENTS[0].payTo, value: REQUIREMENTS[0].amount,
        validAfter: "0", validBefore: "9999999999", nonce: "0x" + "44".repeat(32),
    };
    const types = { TransferWithAuthorization: [
        { name: "from", type: "address" }, { name: "to", type: "address" }, { name: "value", type: "uint256" },
        { name: "validAfter", type: "uint256" }, { name: "validBefore", type: "uint256" }, { name: "nonce", type: "bytes32" }] };
    const { server, baseUrl } = await fakeBuyerService(200, {
        authorized: false,
        reason: "insufficient_crypto_balance",
        available_usd: "0",
        // A scheme + a valid signing payload are present, exactly as they would be on an
        // authorized reply — proving the refusal short-circuits BEFORE signing would even
        // be attempted, not merely that an unknown scheme is rejected first.
        scheme: "eip712",
        signingPayload: { domain, types, primaryType: "TransferWithAuthorization", message },
    });
    try {
        const result = await buildPaymentForChallenge({
            accepts: REQUIREMENTS,
            apiKey: "test-key",
            walletId: "wallet-1",
            keys: { evm: wallet.privateKey },
            buyerBaseUrl: baseUrl,
        });
        assert.equal(result.ok, false);
        assert.equal(result.reason, "authorize refused: insufficient_crypto_balance");
        assert.equal(result.paymentPayload, undefined);
    } finally {
        server.close();
    }
});
