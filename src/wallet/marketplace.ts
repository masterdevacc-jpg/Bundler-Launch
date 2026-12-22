import { agedWalletInventory } from "../funding/warm.ts";
import { claimProductWallet, listProductWallets } from "./registry.ts";

export function listMarketplaceWallets(): Record<string, unknown>[] {
  const inventory = new Map(agedWalletInventory().map((wallet) => [wallet.address, wallet]));
  return listProductWallets().flatMap((wallet) => {
    const age = inventory.get(wallet.address);
    return age ? [{ ...wallet, ...age, source: "proprietary-aged-inventory" }] : [];
  });
}

export function purchaseMarketplaceWallet(address: string): { address: string; secret: number[] } {
  if (!listMarketplaceWallets().some((wallet) => wallet.address === address)) {
    throw new Error("This aged wallet is no longer available.");
  }
  return claimProductWallet(address);
}
