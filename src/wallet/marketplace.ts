import { agedWalletInventory } from "../funding/warm.ts";
import { exportFactoryWallet, listFactoryMarketplaceWallets } from "../funding/factory.ts";
import { exportProductWallet, listProductWallets } from "./registry.ts";

export function listMarketplaceWallets(): Record<string, unknown>[] {
  const inventory = new Map(agedWalletInventory().map((wallet) => [wallet.address, wallet]));
  const productWallets = listProductWallets().flatMap((wallet) => {
    const age = inventory.get(wallet.address);
    return age ? [{ ...wallet, ...age, source: "proprietary-aged-inventory" }] : [];
  });
  return [...listFactoryMarketplaceWallets(), ...productWallets];
}

export function purchaseMarketplaceWallet(address: string): { address: string; secret: number[] } {
  if (!listMarketplaceWallets().some((wallet) => wallet.address === address)) {
    throw new Error("This aged wallet is no longer available.");
  }
  if (listFactoryMarketplaceWallets().some((wallet) => wallet.address === address)) return exportFactoryWallet(address);
  // Reusable product wallets remain in inventory after controlled export.
  return exportProductWallet(address);
}
