import React from "react";
import {
  Banknote,
  Briefcase,
  Coins,
  CreditCard,
  Gift,
  Landmark,
  PiggyBank,
  ShieldCheck,
  ShoppingBag,
  Smartphone,
  TrendingUp,
  Wallet,
} from "lucide-react";

export const WALLET_COLOR_PRESETS = [
  { hex: "#1D4ED8", label: "Biru Bank" },
  { hex: "#EA580C", label: "Oranye Digital" },
  { hex: "#059669", label: "Hijau E-Wallet" },
  { hex: "#0F766E", label: "Teal LokaFin" },
  { hex: "#6D28D9", label: "Ungu Royal" },
  { hex: "#0284C7", label: "Biru Langit" },
  { hex: "#E11D48", label: "Merah Rose" },
  { hex: "#B45309", label: "Emas Tunai" },
  { hex: "#4338CA", label: "Indigo" },
  { hex: "#334155", label: "Abu Slate" },
] as const;

export const WALLET_ICON_TEMPLATES = [
  { id: "wallet", label: "Dompet", Icon: Wallet },
  { id: "landmark", label: "Bank", Icon: Landmark },
  { id: "smartphone", label: "E-Wallet", Icon: Smartphone },
  { id: "banknote", label: "Tunai", Icon: Banknote },
  { id: "credit-card", label: "Kartu", Icon: CreditCard },
  { id: "piggy-bank", label: "Tabungan", Icon: PiggyBank },
  { id: "shopping-bag", label: "Usaha / Toko", Icon: ShoppingBag },
  { id: "briefcase", label: "Kantor / Dinas", Icon: Briefcase },
  { id: "trending-up", label: "Investasi", Icon: TrendingUp },
  { id: "shield", label: "Dana Darurat", Icon: ShieldCheck },
  { id: "coins", label: "Koin / Receh", Icon: Coins },
  { id: "gift", label: "Hadiah / Bonus", Icon: Gift },
] as const;

const ICON_MAP: Record<string, React.ComponentType<{ className?: string }>> = Object.fromEntries(
  WALLET_ICON_TEMPLATES.map((t) => [t.id, t.Icon])
);

export const WalletIcon: React.FC<{ icon?: string; className?: string }> = ({
  icon = "wallet",
  className = "h-4 w-4",
}) => {
  const IconComp = ICON_MAP[icon] || Wallet;
  return <IconComp className={className} />;
};
