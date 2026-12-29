const BASE_URL = "https://vip-api.changenow.io";

export type ChangeNowOrder = {
  fromCurrency: string;
  fromNetwork: string;
  toCurrency: string;
  toNetwork: string;
  fromAmount: number;
  address: string;
  flow?: "standard" | "fixed-rate";
  type?: "direct";
  rateId?: string;
};

export async function changeNowQuote(order: ChangeNowOrder): Promise<Record<string, unknown>> {
  const params = new URLSearchParams({
    fromCurrency: order.fromCurrency,
    fromNetwork: order.fromNetwork,
    toCurrency: order.toCurrency,
    toNetwork: order.toNetwork,
    fromAmount: order.fromAmount.toString(),
    flow: order.flow ?? "standard",
    type: "direct",
  });
  const response = await fetch(`${BASE_URL}/v3/exchange/estimate?${params}`, { signal: AbortSignal.timeout(30_000) });
  const data = await response.json() as Record<string, unknown>;
  if (!response.ok) throw new Error(`ChangeNOW quote failed: ${JSON.stringify(data)}`);
  return data;
}

export async function createChangeNowTransaction(order: ChangeNowOrder): Promise<Record<string, unknown>> {
  const response = await fetch(`${BASE_URL}/v3/transactions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      fromCurrency: order.fromCurrency,
      fromNetwork: order.fromNetwork,
      toCurrency: order.toCurrency,
      toNetwork: order.toNetwork,
      fromAmount: order.fromAmount.toString(),
      address: order.address,
      flow: order.flow ?? "standard",
      type: "direct",
      ...(order.rateId ? { rateId: order.rateId } : {}),
      source: "llms",
    }),
    signal: AbortSignal.timeout(30_000),
  });
  const data = await response.json() as Record<string, unknown>;
  if (!response.ok) throw new Error(`ChangeNOW create failed: ${JSON.stringify(data)}`);
  return data;
}

export async function changeNowTransactionStatus(id: string): Promise<Record<string, unknown>> {
  const response = await fetch(`${BASE_URL}/v3/transactions/${encodeURIComponent(id)}`, { signal: AbortSignal.timeout(30_000) });
  const data = await response.json() as Record<string, unknown>;
  if (!response.ok) throw new Error(`ChangeNOW status failed: ${JSON.stringify(data)}`);
  return data;
}
