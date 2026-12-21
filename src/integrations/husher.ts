import "dotenv/config";

const DEFAULT_BASE_URL = "https://api.husher.net";

export type HusherAssetOrder = {
  send: string;
  sendNetwork: string;
  receive: string;
  receiveNetwork: string;
  amount: number;
  externalUserId?: string;
};

export type HusherRecipient = {
  address: string;
  percent: number;
  timeDelay?: number;
};

export type HusherDistribution = Omit<HusherAssetOrder, "amount"> & {
  totalAmount: number;
  recipients: HusherRecipient[];
};

export type HusherCollection = Omit<HusherAssetOrder, "amount"> & {
  addressCount: number;
  receiveAddress: string;
};

export type HusherStatus = {
  configured: boolean;
  partnerApproved: boolean;
  services: {
    privateFunding: boolean;
    distribution: boolean;
    collection: boolean;
    agedWalletMarketplace: boolean;
  };
  message: string;
};

function configured(): boolean {
  return Boolean(process.env.HUSHER_API_KEY?.trim());
}

function partnerApproved(): boolean {
  return process.env.HUSHER_PARTNER_APPROVED?.trim().toLowerCase() === "true";
}

export function husherStatus(): HusherStatus {
  const ready = configured() && partnerApproved();
  return {
    configured: configured(),
    partnerApproved: partnerApproved(),
    services: {
      privateFunding: ready,
      distribution: ready,
      collection: ready,
      agedWalletMarketplace: false,
    },
    message: ready
      ? "Husher private funding, distribution, and collection are connected. The aged-wallet marketplace is not exposed by the public API."
      : "Connect an approved Husher Commercial/Partner API key to enable private funding, distribution, and collection.",
  };
}

function requirePartner(): void {
  if (!configured()) throw new Error("HUSHER_API_KEY is not configured");
  if (!partnerApproved()) throw new Error("Husher Commercial/Partner approval has not been confirmed");
}

function validateOrder(order: HusherAssetOrder | HusherDistribution | HusherCollection): void {
  for (const field of ["send", "sendNetwork", "receive", "receiveNetwork"] as const) {
    if (!order[field].trim()) throw new Error(`Husher ${field} is required`);
  }
}

async function request(path: string, init: RequestInit = {}): Promise<Record<string, unknown>> {
  requirePartner();
  const base = process.env.HUSHER_BASE_URL?.trim() || DEFAULT_BASE_URL;
  const response = await fetch(`${base}${path}`, {
    ...init,
    headers: {
      "content-type": "application/json",
      "x-api-key": process.env.HUSHER_API_KEY!.trim(),
      ...init.headers,
    },
    signal: AbortSignal.timeout(30_000),
  });
  const data = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (!response.ok || data.success === false) {
    const message = typeof data.message === "string" ? data.message : `HTTP ${response.status}`;
    throw new Error(`Husher request failed: ${message}`);
  }
  return data;
}

function jsonBody(value: unknown): RequestInit {
  return { method: "POST", body: JSON.stringify(value) };
}

export async function createPrivateFunding(order: HusherAssetOrder & { receiveAddress: string }): Promise<Record<string, unknown>> {
  validateOrder(order);
  if (!Number.isFinite(order.amount) || order.amount <= 0) throw new Error("Husher amount must be positive");
  if (!order.receiveAddress.trim()) throw new Error("Husher receiveAddress is required");
  return request("/api/v1/exchange/private/create", jsonBody(order));
}

export async function privateFundingStatus(orderId: string): Promise<Record<string, unknown>> {
  return request(`/api/v1/exchange/private/order/${encodeURIComponent(orderId)}`);
}

export async function distributeFunding(order: HusherDistribution): Promise<Record<string, unknown>> {
  validateOrder(order);
  if (!Number.isFinite(order.totalAmount) || order.totalAmount <= 0) throw new Error("Husher totalAmount must be positive");
  if (order.recipients.length === 0 || order.recipients.length > 1_000) throw new Error("Husher requires 1 to 1000 recipients");
  const totalPercent = order.recipients.reduce((sum, recipient) => sum + recipient.percent, 0);
  if (Math.abs(totalPercent - 100) > 0.000001) throw new Error("Husher recipient percentages must total 100");
  return request("/api/v1/multi-exchange", jsonBody({
    send: order.send,
    sendNetwork: order.sendNetwork,
    receive: order.receive,
    receiveNetwork: order.receiveNetwork,
    totalAmount: order.totalAmount,
    externalUserId: order.externalUserId,
    recipients: order.recipients.map((recipient) => ({
      address: recipient.address,
      percent: recipient.percent,
      timeDelay: recipient.timeDelay ?? 0,
      provider: "husher",
    })),
  }));
}

export async function distributionStatus(orderId: string): Promise<Record<string, unknown>> {
  return request(`/api/v1/multi-exchange/${encodeURIComponent(orderId)}`);
}

export async function createCollection(order: HusherCollection): Promise<Record<string, unknown>> {
  validateOrder(order);
  if (!Number.isInteger(order.addressCount) || order.addressCount < 1 || order.addressCount > 100) {
    throw new Error("Husher addressCount must be between 1 and 100");
  }
  if (!order.receiveAddress.trim()) throw new Error("Husher receiveAddress is required");
  return request("/api/v1/batch-order/create", jsonBody({
    sendToken: order.send,
    sendNetwork: order.sendNetwork,
    receiveToken: order.receive,
    receiveNetwork: order.receiveNetwork,
    receiveAddress: order.receiveAddress,
    addressCount: order.addressCount,
    externalUserId: order.externalUserId,
    // Manual mode avoids handing launch-wallet private keys to an external service.
    autoProcess: false,
  }));
}

export async function collectionStatus(orderId: string): Promise<Record<string, unknown>> {
  return request(`/api/v1/batch-order/${encodeURIComponent(orderId)}`);
}

export async function executeCollection(orderId: string): Promise<Record<string, unknown>> {
  return request(`/api/v1/batch-order/${encodeURIComponent(orderId)}/execute`, { method: "POST" });
}

export async function listAgedWallets(): Promise<never> {
  requirePartner();
  throw new Error("Husher's aged-wallet marketplace is not available in the public partner API");
}
