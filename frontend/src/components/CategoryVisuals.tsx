import React from "react";
import {
  Apple,
  Baby,
  Banknote,
  Bike,
  BookOpen,
  Briefcase,
  Building2,
  Bus,
  Car,
  Coffee,
  Droplets,
  Dumbbell,
  Film,
  Flame,
  Folder,
  Fuel,
  Gamepad2,
  Gift,
  GraduationCap,
  Heart,
  HeartPulse,
  HelpCircle,
  Home,
  IceCreamCone,
  Landmark,
  MoreHorizontal,
  Music,
  Navigation,
  ParkingCircle,
  PawPrint,
  Percent,
  Phone,
  PiggyBank,
  Pill,
  Pizza,
  Plane,
  Receipt,
  Scissors,
  Shirt,
  ShoppingBag,
  ShoppingCart,
  Smartphone,
  Soup,
  Sparkles,
  Stethoscope,
  Tag,
  Ticket,
  TrainFront,
  TrendingUp,
  Tv,
  Users,
  Utensils,
  WashingMachine,
  Wifi,
  Wine,
  Wrench,
  Youtube,
  Zap,
} from "lucide-react";

export const CATEGORY_COLOR_PRESETS = [
  { hex: "#EA580C", label: "Oranye Makan" },
  { hex: "#0284C7", label: "Biru Transport" },
  { hex: "#059669", label: "Hijau Hemat" },
  { hex: "#0F766E", label: "Teal LokaFin" },
  { hex: "#7C3AED", label: "Ungu Kos" },
  { hex: "#D97706", label: "Amber Belanja" },
  { hex: "#DC2626", label: "Merah Tagihan" },
  { hex: "#2563EB", label: "Biru Digital" },
  { hex: "#E11D48", label: "Rose Kesehatan" },
  { hex: "#0891B2", label: "Cyan Laundry" },
  { hex: "#9333EA", label: "Violet Hiburan" },
  { hex: "#4338CA", label: "Indigo Edukasi" },
  { hex: "#CA8A04", label: "Emas Listrik" },
  { hex: "#475569", label: "Slate Netral" },
] as const;

export const CATEGORY_ICON_GROUPS = [
  "Semua",
  "Makan & Minum",
  "Transportasi",
  "Rumah & Tagihan",
  "Belanja & Diri",
  "Hiburan & Gaya Hidup",
  "Kesehatan & Keluarga",
  "Kerja & Keuangan",
] as const;

export type CategoryIconGroup = (typeof CATEGORY_ICON_GROUPS)[number];

export interface CategoryIconTemplate {
  id: string;
  label: string;
  group: Exclude<CategoryIconGroup, "Semua">;
  keywords: string;
  Icon: React.ComponentType<{ className?: string }>;
}

export const CATEGORY_ICON_TEMPLATES: CategoryIconTemplate[] = [
  // Makan & Minum (8)
  { id: "utensils", label: "Makan", group: "Makan & Minum", keywords: "makan kuliner resto warung", Icon: Utensils },
  { id: "coffee", label: "Kopi", group: "Makan & Minum", keywords: "kopi kafe nongkrong minuman", Icon: Coffee },
  { id: "pizza", label: "Fast Food", group: "Makan & Minum", keywords: "pizza burger cemilan", Icon: Pizza },
  { id: "soup", label: "Berkuah", group: "Makan & Minum", keywords: "bakso mie soto sup", Icon: Soup },
  { id: "ice-cream", label: "Dessert", group: "Makan & Minum", keywords: "es krim manis boba", Icon: IceCreamCone },
  { id: "apple", label: "Buah & Sehat", group: "Makan & Minum", keywords: "buah sayur diet sehat", Icon: Apple },
  { id: "wine", label: "Minuman", group: "Makan & Minum", keywords: "minuman bar jus", Icon: Wine },
  { id: "flame", label: "Masak / Gas", group: "Makan & Minum", keywords: "kompor gas elpiji bakar", Icon: Flame },

  // Transportasi (8)
  { id: "car", label: "Mobil / Grab", group: "Transportasi", keywords: "mobil grab gojek taksi", Icon: Car },
  { id: "bike", label: "Motor / Ojol", group: "Transportasi", keywords: "motor ojek sepeda gojek", Icon: Bike },
  { id: "bus", label: "Bus / Angkot", group: "Transportasi", keywords: "bus transjakarta angkot", Icon: Bus },
  { id: "train", label: "Kereta / KRL", group: "Transportasi", keywords: "kereta krl mrt lrt", Icon: TrainFront },
  { id: "plane", label: "Pesawat", group: "Transportasi", keywords: "pesawat tiket liburan mudik", Icon: Plane },
  { id: "fuel", label: "Bensin / BBM", group: "Transportasi", keywords: "bensin spbu pertamina bbm", Icon: Fuel },
  { id: "parking", label: "Parkir / Tol", group: "Transportasi", keywords: "parkir tol etoll", Icon: ParkingCircle },
  { id: "navigation", label: "Perjalanan", group: "Transportasi", keywords: "perjalanan rute maps", Icon: Navigation },

  // Rumah & Tagihan (8)
  { id: "home", label: "Kos / Rumah", group: "Rumah & Tagihan", keywords: "kos rumah sewa kontrak", Icon: Home },
  { id: "building", label: "Apartemen", group: "Rumah & Tagihan", keywords: "apartemen gedung kantor", Icon: Building2 },
  { id: "zap", label: "Listrik / PLN", group: "Rumah & Tagihan", keywords: "listrik pln token daya", Icon: Zap },
  { id: "wifi", label: "WiFi / Internet", group: "Rumah & Tagihan", keywords: "wifi indihome internet", Icon: Wifi },
  { id: "droplets", label: "Air / PDAM", group: "Rumah & Tagihan", keywords: "air pdam galon", Icon: Droplets },
  { id: "smartphone", label: "Pulsa / Kuota", group: "Rumah & Tagihan", keywords: "pulsa kuota hp data", Icon: Smartphone },
  { id: "phone", label: "Telepon", group: "Rumah & Tagihan", keywords: "telepon call komunikasi", Icon: Phone },
  { id: "wrench", label: "Servis / Perbaikan", group: "Rumah & Tagihan", keywords: "servis perbaikan adjustment", Icon: Wrench },

  // Belanja & Diri (8)
  { id: "shopping-bag", label: "Belanja", group: "Belanja & Diri", keywords: "belanja toko tas mall", Icon: ShoppingBag },
  { id: "shopping-cart", label: "Bulanan / Mart", group: "Belanja & Diri", keywords: "supermarket alfamart indomaret", Icon: ShoppingCart },
  { id: "shirt", label: "Pakaian", group: "Belanja & Diri", keywords: "baju pakaian ulos fashion", Icon: Shirt },
  { id: "washing-machine", label: "Laundry", group: "Belanja & Diri", keywords: "laundry cuci baju", Icon: WashingMachine },
  { id: "scissors", label: "Potong Rambut", group: "Belanja & Diri", keywords: "salon barber cukur rambut", Icon: Scissors },
  { id: "sparkles", label: "Skincare / Rapi", group: "Belanja & Diri", keywords: "skincare kosmetik bersih", Icon: Sparkles },
  { id: "receipt", label: "Struk / Tagihan", group: "Belanja & Diri", keywords: "struk nota bayar", Icon: Receipt },
  { id: "percent", label: "Diskon / Pajak", group: "Belanja & Diri", keywords: "pajak ppn diskon promo", Icon: Percent },

  // Hiburan & Gaya Hidup (8)
  { id: "youtube", label: "YouTube / Video", group: "Hiburan & Gaya Hidup", keywords: "youtube streaming langganan", Icon: Youtube },
  { id: "tv", label: "TV / Netflix", group: "Hiburan & Gaya Hidup", keywords: "tv netflix disney", Icon: Tv },
  { id: "film", label: "Bioskop / Film", group: "Hiburan & Gaya Hidup", keywords: "bioskop film nonton xxi", Icon: Film },
  { id: "music", label: "Musik / Konser", group: "Hiburan & Gaya Hidup", keywords: "spotify musik lagu konser", Icon: Music },
  { id: "gamepad", label: "Game / Hobi", group: "Hiburan & Gaya Hidup", keywords: "game steam hiburan hobi", Icon: Gamepad2 },
  { id: "ticket", label: "Tiket / Acara", group: "Hiburan & Gaya Hidup", keywords: "tiket event wisata", Icon: Ticket },
  { id: "gift", label: "Hadiah / Kado", group: "Hiburan & Gaya Hidup", keywords: "hadiah kado ulang tahun", Icon: Gift },
  { id: "paw-print", label: "Hewan Peliharaan", group: "Hiburan & Gaya Hidup", keywords: "kucing anjing pet makanan hewan", Icon: PawPrint },

  // Kesehatan & Keluarga (9)
  { id: "pill", label: "Obat / Apotek", group: "Kesehatan & Keluarga", keywords: "obat apotek vitamin", Icon: Pill },
  { id: "heart-pulse", label: "Kesehatan", group: "Kesehatan & Keluarga", keywords: "kesehatan medis bpjs asuransi", Icon: HeartPulse },
  { id: "stethoscope", label: "Dokter / Klinik", group: "Kesehatan & Keluarga", keywords: "dokter rumah sakit klinik", Icon: Stethoscope },
  { id: "dumbbell", label: "Olahraga / Gym", group: "Kesehatan & Keluarga", keywords: "gym olahraga fitness futsal", Icon: Dumbbell },
  { id: "graduation-cap", label: "Pendidikan", group: "Kesehatan & Keluarga", keywords: "kuliah sekolah kursus ukt", Icon: GraduationCap },
  { id: "book-open", label: "Buku / Ilmu", group: "Kesehatan & Keluarga", keywords: "buku alat tulis baca", Icon: BookOpen },
  { id: "users", label: "Keluarga / Orang", group: "Kesehatan & Keluarga", keywords: "keluarga bulanan teman patungan", Icon: Users },
  { id: "baby", label: "Anak / Bayi", group: "Kesehatan & Keluarga", keywords: "anak bayi susu popok", Icon: Baby },
  { id: "heart", label: "Donasi / Sosial", group: "Kesehatan & Keluarga", keywords: "donasi amal zakat sedekah", Icon: Heart },

  // Kerja & Keuangan (9)
  { id: "briefcase", label: "Kerja / Dinas", group: "Kerja & Keuangan", keywords: "kerja kantor testing dinas reimburse", Icon: Briefcase },
  { id: "banknote", label: "Gaji / Pemasukan", group: "Kerja & Keuangan", keywords: "gaji pendapatan bonus tunai", Icon: Banknote },
  { id: "piggy-bank", label: "Tabungan / Bunga", group: "Kerja & Keuangan", keywords: "tabungan bunga savings interest", Icon: PiggyBank },
  { id: "trending-up", label: "Investasi / Profit", group: "Kerja & Keuangan", keywords: "investasi saham reksadana untung", Icon: TrendingUp },
  { id: "landmark", label: "Bank / Admin", group: "Kerja & Keuangan", keywords: "bank admin biaya transfer", Icon: Landmark },
  { id: "tag", label: "Kategori Umum", group: "Kerja & Keuangan", keywords: "label umum kategori", Icon: Tag },
  { id: "folder", label: "Lainnya / Arsip", group: "Kerja & Keuangan", keywords: "others lainnya arsip", Icon: Folder },
  { id: "help-circle", label: "Tak Terduga", group: "Kerja & Keuangan", keywords: "darurat tak terduga tanya", Icon: HelpCircle },
  { id: "more-horizontal", label: "Lain-lain", group: "Kerja & Keuangan", keywords: "lain-lain ekstra", Icon: MoreHorizontal },
];

const ICON_MAP: Record<string, React.ComponentType<{ className?: string }>> = Object.fromEntries(
  CATEGORY_ICON_TEMPLATES.map((t) => [t.id, t.Icon])
);

export const CategoryIcon: React.FC<{ icon?: string; className?: string }> = ({
  icon = "tag",
  className = "h-4 w-4",
}) => {
  const IconComp = ICON_MAP[icon] || Tag;
  return <IconComp className={className} />;
};
