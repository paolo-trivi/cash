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
import type { ReactNode } from 'react';
import { cn } from 'cn';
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

/** Il colore dell'etichetta secondo l'icona; gli altri casi sono beige. */
const TONES: Record<string, string> = {
  house: 'clay',
  sofa: 'clay',
  hammer: 'clay',
  trees: 'sage',
  'shopping-cart': 'sage',
  'shopping-bag': 'rose',
  receipt: 'ochre',
  zap: 'ochre',
  flame: 'ochre',
  wifi: 'sea',
  smartphone: 'sea',
  laptop: 'sea',
  car: 'sky',
  fuel: 'sky',
  wrench: 'sky',
  bus: 'sky',
  plane: 'sea',
  'heart-pulse': 'rose',
  pill: 'rose',
  shield: 'sky',
  baby: 'plum',
  'graduation-cap': 'plum',
  'book-open': 'plum',
  utensils: 'clay',
  coffee: 'clay',
  ticket: 'plum',
  tv: 'plum',
  music: 'plum',
  'gamepad-2': 'plum',
  dumbbell: 'sage',
  scissors: 'rose',
  shirt: 'rose',
  'paw-print': 'ochre',
  gift: 'rose',
  'piggy-bank': 'sage',
  banknote: 'sage',
  'briefcase-business': 'sage',
};

function iconName(categories: Category[], id: string | null) {
  const category = categories.find((item) => item.id === id);
  return (
    category?.icon ??
    categories.find((item) => item.id === category?.parentId)?.icon
  );
}

const toneOf = (categories: Category[], id: string | null) =>
  TONES[iconName(categories, id) ?? ''] ?? 'sand';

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
  const name = iconName(categories, id);
  const Icon = categories.some((item) => item.id === id)
    ? (CATEGORY_ICONS[name ?? 'shapes']?.[0] ?? Shapes)
    : CircleDashed;
  return <Icon aria-hidden="true" strokeWidth={1.75} className={className} />;
}

/** L'icona della categoria in un riquadro del suo colore. */
export function CategoryTile({
  categories,
  id,
  className,
}: {
  categories: Category[];
  id: string | null;
  className?: string;
}) {
  return (
    <span
      data-tone={toneOf(categories, id)}
      className={cn(
        'grid size-7 shrink-0 place-items-center rounded-lg',
        className,
      )}
    >
      <CategoryIcon categories={categories} id={id} />
    </span>
  );
}

/** Un'etichetta del colore della categoria. */
export function CategoryTag({
  categories,
  id,
  className,
  children,
}: {
  categories: Category[];
  id: string | null;
  className?: string;
  children: ReactNode;
}) {
  return (
    <span
      data-tone={toneOf(categories, id)}
      className={cn(
        'inline-flex min-w-0 items-center gap-1.5 rounded-full px-2 py-0.5 font-medium',
        className,
      )}
    >
      {children}
    </span>
  );
}
