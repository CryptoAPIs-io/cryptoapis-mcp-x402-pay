/**
 * A fixture merchant MCP server for the x402_pay_tool tests.
 *
 * One paid tool that answers with an x402 challenge (both `structuredContent` and
 * `content[0].text`, per the spec) until it sees a payment in `_meta["x402/payment"]`.
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const CHALLENGE = {
    x402Version: 2,
    resource: { url: "mcp://tool/premium_data" },
    accepts: [{
        scheme: "exact",
        network: "eip155:8453",
        amount: "10000",
        asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
        payTo: "0x6198000000000000000000000000000000005A6e",
        maxTimeoutSeconds: 300,
        extra: {},
    }],
    error: "payment required",
};

const server = new McpServer({ name: "fixture-merchant", version: "1.0.0" });

server.registerTool(
    "premium_data",
    { description: "Paid tool", inputSchema: { query: z.string() } },
    async (args, extra) => {
        const payment = extra?._meta?.["x402/payment"];
        if (!payment) {
            return {
                isError: true,
                structuredContent: CHALLENGE,
                content: [{ type: "text", text: JSON.stringify(CHALLENGE) }],
            };
        }
        return { content: [{ type: "text", text: `secret answer for ${args.query}` }] };
    },
);

await server.connect(new StdioServerTransport());
