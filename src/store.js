// Penyimpanan sederhana berbasis file JSON di folder data/
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DATA_DIR = path.join(ROOT, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });

export function readJson(name, fallback) {
  try {
    return JSON.parse(fs.readFileSync(path.join(DATA_DIR, name), 'utf8'));
  } catch {
    return fallback;
  }
}

export function writeJson(name, value) {
  const file = path.join(DATA_DIR, name);
  fs.writeFileSync(file + '.tmp', JSON.stringify(value));
  fs.renameSync(file + '.tmp', file);
}

// Skema harga default per brand, mengikuti rumus di file "Harga PL + Disc November 2026.xlsx".
// koef  : kenaikan PL dalam persen (Schneider 1.13 => 13, FORT 15)
// ppn   : harga dibagi (1 + ppn%) sebelum diskon (Vinsa, Legrand, dll. => 11)
// disc  : persen diskon per tingkat (kosong = tidak ada)
// round : pembulatan ke atas (0 = tanpa pembulatan, 100 = ratusan, 1000 = ribuan)
export const TIER_NAMES = ['Standard', 'Max 1', 'Max 2', 'Khusus'];

// Aturan per lini produk (dari "List Discount November 2026 Revision 1.pdf").
// Item dicocokkan ke aturan lewat AWALAN KODE (prioritas, mis. LR2K -> awalan "LR2") atau KATA di nama item.
// Awalan terpanjang menang. Item yang tidak cocok aturan mana pun memakai skema umum brand.
// check = true : pemetaan saya tebak (belum pasti), mohon dicek.
const R = (id, name, koef, disc, prefixes, words = '', check = false) =>
  ({ id, name, koef, disc, prefixes, words, check });
const CONTACTOR_PREFIX = 'LC1,LC2,LRD,LRE,LR2,LR9,LT4,EOCR,LAD,LAE,LA1,LA4,LA5,LA7,LA9,LAG,LP1,LUC,LUB,LU2,LUA,LUF,LX1,LX9,GV,CAD,CA2,CA3,LE1,A9C';

const SCHNEIDER_RULES = [
  // MCB (koef 1.13)
  R('sch-mcb-domae', 'MCB Domae (+RCCB/ECLB Domae)', 13, [25, 30, null, 34], 'DOM', 'DOMAE'),
  R('sch-mcb-ic', 'MCB iC60 / iK60', 13, [40, 45, 50, 52], 'A9F,A9K', 'MCB IC,MCB IK,IC60,IK60'),
  R('sch-rccb-ic', 'RCCB / RCBO / Vigi / Aksesori Acti9', 13, [40, 45, 50, 52], 'A9R,A9D,A9V,A9S,A9N6,A9A', 'RCCB,RCBO', true),
  R('sch-mcb-easy9', 'MCB Easy9', 13, [25, 30, null, 34], 'EZ9', 'EASY 9,EASY9', true),
  // MCCB / ACB (koef 1.2)
  R('sch-mccb-nsx', 'MCCB NSX baru / CVS / NS', 20, [45, 48, 52, 55], 'C0,C1,C2,C3,C4,C5,C6,C8,LV4,LV5,NSX,334,335,336', 'COMPACT NSX,NSXM,CVS,MCCB NS', true),
  R('sch-mccb-ezc', 'MCCB EasyPact EZC', 20, [40, 45, 48, null], 'EZC,EZA', 'EZC'),
  R('sch-mccb-gopact', 'MCCB Gopact', 20, [40, 45, 48, null], 'G12', 'GOPACT', true),
  R('sch-acb', 'ACB (Masterpact / EasyPact)', 20, [40, 45, 50, 52], 'MTZ,NW,MVS', 'ACB,MASTERPACT'),
  // Contactor (koef 1.2): LC1D/E/F, LRD, LRE, LR2K (overload), LADN/LADT, GV, LX9, LE1 ...
  R('sch-contactor', 'Contactor TeSys + Overload + Aksesori', 20, [40, 45, null, 46], CONTACTOR_PREFIX, 'CONTACTOR,KONTAKTOR,THERMAL OVERLOAD,OVERLOAD RELAY,TESYS,DOL STARTER'),
  R('sch-contactor-dwk', 'Contactor Capacitor LC1DWK', 20, [40, 46, null, 47], 'LC1DWK'),
  // Capacitor (koef 1.15)
  R('sch-capacitor', 'Capacitor BLRCH / BLRCS / LVR', 15, [40, 45, 50, 55], 'BLRC,LVR,VARPLUS', 'KAPASITOR,CAPACITOR,DETUNED REACTOR'),
  // Plug + Socket (koef 1.1)
  R('sch-plug', 'Plug + Socket industri (Bab 10)', 10, [30, 35, null, null], 'PKE,PKF,PKX,PKP,831', 'MOBILE PLUG,PANEL MOUNTED ANGLED SOCKET,WALL MOUNTED SOCKET', true),
  // Meter + Management (koef 1.15)
  R('sch-ct', 'CT', 15, [30, 35, null, null], 'METSECT', 'CT SOLID CORE,CURRENT TRANSFORMER'),
  R('sch-kwh', 'KWH Meter & PM2000', 15, [38, 43, null, null], 'A9ME,IEM,METSEPM2', 'KWH METER'),
  R('sch-pm5000', 'PM5000 & PM8000 (+Meter lain)', 15, [35, 38, null, null], 'METSEPM5,METSEPM8,METSE', 'POWER METER', true),
  // Panel industri & kontrol temperatur (koef 1.15)
  R('sch-panel', 'Box Panel NSY (NSYCVF, NSYCR, NSYCCO, dll.)', 15, [30, null, null, null], 'NSY', 'PANEL HEATER,ENCLOSURE,EXHAUST GRILLE'),
  R('sch-nsytr', 'Terminal Block NSYTR', 15, [35, 40, null, 45], 'NSYTR'),
  R('sch-dz5', 'DZ5', 15, [30, 33, null, null], 'DZ5'),
  // Pilot lamp & push button (koef 1.15)
  R('sch-xb', 'Pilot Lamp & Push Button XB4/XB5/XB7 (+ZB)', 15, [35, 40, 45, 46], 'XB2,XB4,XB5,XB7,ZB2,ZB4,ZB5,ZBV,ZBY,ZBZ,ZA2,XD2', 'PUSH BUTTON,PUSHBUTTON,PILOT LAMP,EMERGENCY STOP,XB5,XB4,XB7', true),
  R('sch-xa', 'XA2 / XAP', 15, [35, 40, 45, null], 'XA2,XAP'),
  R('sch-xal', 'XAL', 15, [35, 40, 45, 46], 'XAL'),
  R('sch-tower', 'Tower Light / XACA', 15, [30, 33, null, null], 'XVB,XVC,XACA,XAC', 'TOWER LIGHT'),
  // Relay & power supply (koef 1.15)
  R('sch-relay', 'Relay (RXM, RPM, RM, RE, Zelio SR)', 15, [35, 40, 45, 47], 'RXM,RPM,RXZE,RPZ,RM17,RM22,RM35,RM4,RE17,RE22,SR2,SR3,RSB,RSL,RSZE,RUM,RUZC,REXL,A9C3,A9E', 'PLUG IN RELAY,ZELIO,PHASE CONTROL RELAY,TIMING RELAY,INTERFACE RELAY'),
  R('sch-abl', 'Power Supply ABL', 15, [25, 28, null, null], 'ABL', 'POWER SUPPLY,SMPS'),
  R('sch-modicon', 'Modicon TM / PLC', 15,[30, 33, null, null], 'TM,BMX,BME', 'MODICON'),
  // Sensor (koef 1.1)
  R('sch-sensor', 'Sensor / Limit Switch', 10, [30, 33, null, null], 'XS,XU,XCK,XCE,XCJ,XCM,XCD,XCS,XMLK,ZCK', 'INDUCTIVE SENSOR,LIMIT SWITCH,PHOTOELECTRIC', true),
  // Inverter & soft starter (koef 1.15)
  R('sch-atv310', 'ATV 310 / 320 / 212 (+ATV lain)', 15, [38, 40, 43, 46], 'ATV31,ATV32,ATV21,ATV,VW3', 'ALTIVAR', true),
  R('sch-atv12', 'ATV 12', 15, [40, 43, 44, 45], 'ATV12'),
  R('sch-atv6', 'ATV 610 / 630', 15, [40, 46, null, 48], 'ATV6'),
  R('sch-ats', 'ATS Soft Starter', 15, [45, 48, null, 50], 'ATS', 'SOFT STARTER'),
  // Retail Price Book (koef 1.15)
  R('sch-retail', 'Retail: Leona, Floor Socket, Pieno, dll.', 15, [20, 23, null, null], 'LNA,E1,E2,E3,E8,KB,S56','LEONA,PIENO,VIVACE,S-CLASSIC,S-FLEXI,KOTAK KONTAK,SAKELAR,FLOOR SOCKET'),
  R('sch-avatar', 'Retail: Avatar On', 15, [0, 10, null, null], '', 'AVATAR'),
  R('sch-outbox', 'Retail: Outbox Dos', 15, [0, 0, null, null], '', 'OUTBOX'),
];

export const DEFAULT_CONFIG = {
  tierNames: TIER_NAMES,
  brands: [
    { id: 'schneider', name: 'Schneider', koef: 13, ppn: 0, round: 0, disc: [25, 30, null, 34], rules: SCHNEIDER_RULES },
    { id: 'vinsa', name: 'Vinsa', koef: 0, ppn: 11, round: 100, disc: [10, 15, 20, null] },
    { id: 'supreme', name: 'Supreme', koef: 0, ppn: 11, round: 100, disc: [7, 9, null, null] },
    { id: 'fort', name: 'FORT', koef: 15, ppn: 11, round: 0, disc: [15, 20, null, null] },
    { id: 'broco', name: 'Broco', koef: 0, ppn: 11, round: 0, disc: [5, 10, null, null] },
    { id: 'uticon', name: 'Uticon', koef: 0, ppn: 11, round: 0, disc: [null, 5, null, null] },
    { id: 'legrand', name: 'Legrand', koef: 0, ppn: 11, round: 100, disc: [35, 40, null, null] },
    { id: 'gae', name: 'GAE', koef: 0, ppn: 0, round: 1000, disc: [35, 37.5, null, 40] },
    { id: 'umum', name: 'Umum (belum ada skema)', koef: 0, ppn: 0, round: 0, disc: [0, 0, null, null] },
  ],
};

export function loadConfig() {
  const cfg = readJson('config.json', null);
  if (!cfg) {
    writeJson('config.json', DEFAULT_CONFIG);
    return structuredClone(DEFAULT_CONFIG);
  }
  // migrasi: config lama belum punya aturan per lini -> isi dari default (tanpa menimpa yang sudah ada)
  let changed = false;
  for (const def of DEFAULT_CONFIG.brands) {
    const b = cfg.brands.find((x) => x.id === def.id);
    if (b && def.rules && !b.rules) {
      b.rules = structuredClone(def.rules);
      changed = true;
    }
  }
  if (changed) writeJson('config.json', cfg);
  return cfg;
}
