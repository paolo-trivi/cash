import {
  Baby,
  Banknote,
  BookOpen,
  BriefcaseBusiness,
  Bus,
  Car,
  Coffee,
  CreditCard,
  Dumbbell,
  Flame,
  Fuel,
  Gamepad2,
  Gift,
  GraduationCap,
  Hammer,
  HandCoins,
  HeartPulse,
  House,
  Landmark,
  Laptop,
  Music,
  PawPrint,
  PiggyBank,
  Pill,
  Plane,
  Receipt,
  Scissors,
  Shapes,
  Shield,
  Shirt,
  ShoppingBag,
  ShoppingCart,
  Smartphone,
  Sofa,
  Ticket,
  Trees,
  Tv,
  Utensils,
  Wifi,
  Wrench,
  Zap,
  CircleDashed,
  type LucideIcon,
} from 'lucide-react';
import type { Category } from '@domain/model';

/** Le icone che si possono scegliere, con il nome mostrato nella ricerca. */
export const CATEGORY_ICONS: Record<string, [LucideIcon, string]> = {
  house: [House, 'Casa'],
  sofa: [Sofa, 'Arredo'],
  hammer: [Hammer, 'Lavori'],
  trees: [Trees, 'Giardino'],
  'shopping-cart': [ShoppingCart, 'Carrello'],
  'shopping-bag': [ShoppingBag, 'Acquisti'],
  receipt: [Receipt, 'Bolletta'],
  zap: [Zap, 'Luce'],
  flame: [Flame, 'Gas'],
  wifi: [Wifi, 'Internet'],
  smartphone: [Smartphone, 'Telefono'],
  car: [Car, 'Auto'],
  fuel: [Fuel, 'Carburante'],
  wrench: [Wrench, 'Manutenzione'],
  bus: [Bus, 'Mezzi pubblici'],
  plane: [Plane, 'Viaggi'],
  'heart-pulse': [HeartPulse, 'Salute'],
  pill: [Pill, 'Farmaci'],
  shield: [Shield, 'Assicurazione'],
  baby: [Baby, 'Bambini'],
  'graduation-cap': [GraduationCap, 'Scuola'],
  'book-open': [BookOpen, 'Libri'],
  utensils: [Utensils, 'Ristorante'],
  coffee: [Coffee, 'Bar'],
  ticket: [Ticket, 'Spettacoli'],
  tv: [Tv, 'Televisione'],
  music: [Music, 'Musica'],
  'gamepad-2': [Gamepad2, 'Giochi'],
  dumbbell: [Dumbbell, 'Sport'],
  scissors: [Scissors, 'Parrucchiere'],
  shirt: [Shirt, 'Abbigliamento'],
  'paw-print': [PawPrint, 'Animali'],
  gift: [Gift, 'Regali'],
  laptop: [Laptop, 'Elettronica'],
  landmark: [Landmark, 'Tasse e banca'],
  'credit-card': [CreditCard, 'Carta'],
  'piggy-bank': [PiggyBank, 'Risparmio'],
  banknote: [Banknote, 'Entrate'],
  'briefcase-business': [BriefcaseBusiness, 'Lavoro'],
  'hand-coins': [HandCoins, 'Rimborsi'],
  shapes: [Shapes, 'Altro'],
};

/** L'icona della categoria, o quella della sua categoria principale. */
export function CategoryIcon({
  categories,
  id,
  className = 'size-4',
}: {
  categories: Category[];
  id: string | null;
  className?: string;
}) {
  const category = categories.find((item) => item.id === id);
  const name =
    category?.icon ??
    categories.find((item) => item.id === category?.parentId)?.icon;
  const Icon = category
    ? (CATEGORY_ICONS[name ?? 'shapes']?.[0] ?? Shapes)
    : CircleDashed;
  return <Icon aria-hidden="true" strokeWidth={1.75} className={className} />;
}
