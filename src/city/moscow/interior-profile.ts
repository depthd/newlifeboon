import type { HousingClass } from './land-use.ts';
import type { P } from './geometry.ts';

export interface CommercialRoom {
  buildingId: string;
  doorIndex: number;
  origin: P;
  inward: P;
  left: number;
  right: number;
  depth: number;
}

export type InteriorHouse = import('./geometry.ts').Building & {
  era: string;
  roof: string;
  heightM: number;
  firstStoreyM?: number;
  apartmentNumbers?: import('./apartment-numbers.ts').ApartmentNumbers;
  exteriorDoorIndex?: number;
  sectionIndex?: number;
  shops?: readonly CommercialRoom[];
};

type Period = 'pre1917' | '1917-1955' | '1956-1970' | '1971-1991' | 'post1991';
type Finish = { title: string; floor: string; wall: string; rail: string };
type Decor = {
  paint: string;
  base: string;
  trim: string;
  wood: string;
  door: string;
  metal: string;
  cabin: string;
  tile: string;
  tileAccent: string;
  tileSize: number;
  paving: 'pattern' | 'terrazzo' | 'slabs';
};
type Profile = {
  family: 'historic' | 'panel' | 'modern';
  finish: Finish;
  decor: Decor;
  glazedEntry: boolean;
  hall: number;
  vestibule: number;
  flats: number;
  passengerAt: number;
  sharedAt: number;
};

const eras: Record<Exclude<Period, 'post1991'>, Profile> = {
  pre1917: {
    family: 'historic',
    finish: {
      title: 'Дореволюционный подъезд', floor: 'метлахская плитка',
      wall: 'штукатурка с тёмной панелью', rail: 'чугун и дерево',
    },
    decor: {
      paint: '#ede1c5', base: '#75877b', trim: '#576557', wood: '#754936', door: '#604232',
      metal: '#424d44', cabin: '#906c53', tile: '#cfb99a', tileAccent: '#805848',
      tileSize: 0.34, paving: 'pattern',
    },
    glazedEntry: false, hall: 1.7, vestibule: 1.65, flats: 62, passengerAt: 6, sharedAt: Infinity,
  },
  '1917-1955': {
    family: 'historic',
    finish: {
      title: 'Подъезд первой половины XX века', floor: 'мозаичный бетон',
      wall: 'штукатурка с окрашенным цоколем', rail: 'крашеный металл и дерево',
    },
    decor: {
      paint: '#f0dcbf', base: '#ad896d', trim: '#795f50', wood: '#80523c', door: '#704c38',
      metal: '#6d5443', cabin: '#a38062', tile: '#bcad96', tileAccent: '#866c5c',
      tileSize: 0.9, paving: 'terrazzo',
    },
    glazedEntry: false, hall: 1.7, vestibule: 1.55, flats: 58, passengerAt: 6, sharedAt: Infinity,
  },
  '1956-1970': {
    family: 'panel',
    finish: {
      title: 'Подъезд массовой застройки', floor: 'мозаичный бетон',
      wall: 'кремовая краска и зелёная панель', rail: 'крашеная сталь',
    },
    decor: {
      paint: '#e8e1c4', base: '#729183', trim: '#4d7565', wood: '#796652', door: '#55695b',
      metal: '#536e65', cabin: '#818576', tile: '#aaa598', tileAccent: '#716d65',
      tileSize: 0.82, paving: 'terrazzo',
    },
    glazedEntry: false, hall: 1.45, vestibule: 1.35, flats: 43, passengerAt: 6, sharedAt: 12,
  },
  '1971-1991': {
    family: 'panel',
    finish: {
      title: 'Секционный подъезд', floor: 'мозаичный бетон',
      wall: 'двухцветная окраска', rail: 'стальная решётка',
    },
    decor: {
      paint: '#e7e1d3', base: '#7898a2', trim: '#547480', wood: '#816750', door: '#526873',
      metal: '#536f78', cabin: '#9da19c', tile: '#a6a7a5', tileAccent: '#687379',
      tileSize: 0.94, paving: 'terrazzo',
    },
    glazedEntry: false, hall: 1.6, vestibule: 1.55, flats: 51, passengerAt: 6, sharedAt: 10,
  },
};

const modern: Record<HousingClass, Profile> = {
  standard: {
    family: 'modern',
    finish: {
      title: 'Жилой подъезд', floor: 'керамогранит',
      wall: 'окраска с акцентной стеной', rail: 'крашеный металл',
    },
    decor: {
      paint: '#e7e4dc', base: '#b5c3c0', trim: '#788f88', wood: '#816e5d', door: '#425a58',
      metal: '#506863', cabin: '#9ba9a4', tile: '#afaead', tileAccent: '#777e7a',
      tileSize: 0.62, paving: 'slabs',
    },
    glazedEntry: true, hall: 1.6, vestibule: 1.65, flats: 46, passengerAt: 4, sharedAt: 9,
  },
  comfort: {
    family: 'modern',
    finish: {
      title: 'Жилое лобби', floor: 'матовый керамогранит',
      wall: 'акцентные панели и окраска', rail: 'крашеный металл',
    },
    decor: {
      paint: '#ebe4d7', base: '#bcb29b', trim: '#8f856e', wood: '#986f51', door: '#575a4e',
      metal: '#666c5f', cabin: '#8d9c97', tile: '#c0b9a8', tileAccent: '#8b806d',
      tileSize: 0.75, paving: 'slabs',
    },
    glazedEntry: true, hall: 1.75, vestibule: 1.8, flats: 56, passengerAt: 4, sharedAt: 9,
  },
  business: {
    family: 'modern',
    finish: {
      title: 'Лобби бизнес-класса', floor: 'крупноформатный камень',
      wall: 'шпон и штукатурка', rail: 'сатинированный металл',
    },
    decor: {
      paint: '#ece6d8', base: '#aea189', trim: '#7b6856', wood: '#765139', door: '#3e4844',
      metal: '#8b7b69', cabin: '#888d85', tile: '#c4b8a5', tileAccent: '#8f7e6a',
      tileSize: 1.06, paving: 'slabs',
    },
    glazedEntry: true, hall: 1.95, vestibule: 1.95, flats: 72, passengerAt: 4, sharedAt: 8,
  },
  premium: {
    family: 'modern',
    finish: {
      title: 'Лобби премиум-класса', floor: 'светлый камень',
      wall: 'дерево и известняк', rail: 'металл с бронзовой отделкой',
    },
    decor: {
      paint: '#f0e5ce', base: '#ae947f', trim: '#856d51', wood: '#654632', door: '#493b34',
      metal: '#9e8057', cabin: '#8f785c', tile: '#d3c4ac', tileAccent: '#9e8975',
      tileSize: 1.2, paving: 'slabs',
    },
    glazedEntry: true, hall: 2.15, vestibule: 2.1, flats: 92, passengerAt: 4, sharedAt: 6,
  },
};

export function interiorProfile(era: string, tier: HousingClass) {
  switch (era) {
    case 'pre1917':
    case '1917-1955':
    case '1956-1970':
    case '1971-1991':
      return eras[era];
    default:
      // Also accept the coarse labels used by standalone floor-plan callers.
      if (/historic|imperial|дорев|доходн/i.test(era)) return eras.pre1917;
      if (/stalin|сталин|конструктив/i.test(era)) return eras['1917-1955'];
      if (/khrush|хрущ/i.test(era)) return eras['1956-1970'];
      if (/panel|soviet|brezh|панел|бреж|совет/i.test(era)) return eras['1971-1991'];
      return modern[tier];
  }
}

export function twoStoreyHeights(building: InteriorHouse) {
  const mean = building.heightM / building.floors;
  const first = building.floors > 1 ? building.firstStoreyM ?? mean : mean;
  return { first, upper: building.floors > 1 ? (building.heightM - first) / (building.floors - 1) : first };
}
