/**
 * Auto-generated from docs/seed_data_sources.sql
 * Do not edit manually - run "npm run generate:types" to regenerate
 */

import type { ConnectorProtocol } from "swatchwatch-shared";

export type SupportedConnectorSource =
  | "AlchemyLacquersShopify"
  | "AnchorAndHeartShopify"
  | "ArcanaLacquerShopify"
  | "BarryMShopify"
  | "BcbLacquersShopify"
  | "BeesKneesLacquerShopify"
  | "BeyondPolishShopify"
  | "ButterLondonShopify"
  | "ChinaGlazeShopify"
  | "CirqueColorsShopify"
  | "ClionadhShopify"
  | "CndShopify"
  | "ColorClubShopify"
  | "ColoresDeCarolBigCartel"
  | "CosIng"
  | "CoteShopify"
  | "CrackedPolishShopify"
  | "CupcakePolishShopify"
  | "DamNailPolishShopify"
  | "DazzleDryShopify"
  | "DeborahLippmannShopify"
  | "DndShopify"
  | "DreamlandLacquerShopify"
  | "DrunkFairyPolishShopify"
  | "EllaMilaShopify"
  | "EmilyDeMollyShopify"
  | "EssieSitemap"
  | "EtherealLacquerShopify"
  | "FunLacquerShopify"
  | "GS1Lookup"
  | "GardenPathLacquersShopify"
  | "GlamPolishShopify"
  | "GlistenAndGlowBigCartel"
  | "GreatLakesLacquerShopify"
  | "HarlowAndCoShopify"
  | "HoloTacoShopify"
  | "HypnoticPolishShopify"
  | "IlnpWooCommerce"
  | "ImpactAffiliateNetwork"
  | "JenAndBerriesShopify"
  | "JessicaWooCommerce"
  | "JinsoonShopify"
  | "KathleenAndCoShopify"
  | "KbshimmerWooCommerce"
  | "KiaraSkyShopify"
  | "LeMiniMacaronShopify"
  | "LemmingLacquerShopify"
  | "LightsLacquerShopify"
  | "LondontownShopify"
  | "LoudBabbsShopify"
  | "LumenShopify"
  | "LuridLacquerShopify"
  | "MakeupAPI"
  | "ManucuristShopify"
  | "MavalaShopify"
  | "ModelonesShopify"
  | "MoonShineManiShopify"
  | "MooncatShopify"
  | "MorganTaylorSitemap"
  | "NailHootShopify"
  | "NailberryShopify"
  | "NailsIncShopify"
  | "NightOwlLacquerShopify"
  | "NoodlesNailPolishShopify"
  | "OliveAndJuneShopify"
  | "OliveAvePolishShopify"
  | "OpenBeautyFacts"
  | "OpiSitemap"
  | "OrlyShopify"
  | "PacificaShopify"
  | "PahlishShopify"
  | "PaintItPrettyPolishShopify"
  | "PaintedPolishBigCartel"
  | "PenelopeLuzShopify"
  | "PiColorsShopify"
  | "PicturePolishWooCommerce"
  | "PiggyPaintShopify"
  | "PoetryCowgirlBigCartel"
  | "PolishPickupShopify"
  | "PotionPolishBigCartel"
  | "PotionPolishShopify"
  | "PrismParadeShopify"
  | "RakutenAdvertising"
  | "RedEyedLacquerShopify"
  | "RevlonShopify"
  | "RevlonSitemap"
  | "RogueLacquerShopify"
  | "RoylaleeShopify"
  | "SallyHansenSitemap"
  | "SassysaucePolishShopify"
  | "SinfulColorsSitemap"
  | "StarrilyShopify"
  | "StaticNailsShopify"
  | "StellaChromaShopify"
  | "SundaysShopify"
  | "SwampGlossShopify"
  | "SweetAndSourLacquerShopify"
  | "TenovertenShopify"
  | "TylerStrinketsShopify"
  | "UserCapture"
  | "WetNWildShopify"
  | "ZombieClawPolishShopify"
  | "ZoyaSitemap"
  | "openFDA_CosmeticEvents";

/** Maps each connector source to its protocol group for UI grouping and bulk selection. */
export const SOURCE_PROTOCOL_MAP: Record<SupportedConnectorSource, ConnectorProtocol> = {
  AlchemyLacquersShopify: "Shopify",
  AnchorAndHeartShopify: "Shopify",
  ArcanaLacquerShopify: "Shopify",
  BarryMShopify: "Shopify",
  BcbLacquersShopify: "Shopify",
  BeesKneesLacquerShopify: "Shopify",
  BeyondPolishShopify: "Shopify",
  ButterLondonShopify: "Shopify",
  ChinaGlazeShopify: "Shopify",
  CirqueColorsShopify: "Shopify",
  ClionadhShopify: "Shopify",
  CndShopify: "Shopify",
  ColorClubShopify: "Shopify",
  ColoresDeCarolBigCartel: "BigCartel",
  CosIng: "Custom",
  CoteShopify: "Shopify",
  CrackedPolishShopify: "Shopify",
  CupcakePolishShopify: "Shopify",
  DamNailPolishShopify: "Shopify",
  DazzleDryShopify: "Shopify",
  DeborahLippmannShopify: "Shopify",
  DndShopify: "Shopify",
  DreamlandLacquerShopify: "Shopify",
  DrunkFairyPolishShopify: "Shopify",
  EllaMilaShopify: "Shopify",
  EmilyDeMollyShopify: "Shopify",
  EssieSitemap: "SitemapJsonLd",
  EtherealLacquerShopify: "Shopify",
  FunLacquerShopify: "Shopify",
  GS1Lookup: "GS1",
  GardenPathLacquersShopify: "Shopify",
  GlamPolishShopify: "Shopify",
  GlistenAndGlowBigCartel: "BigCartel",
  GreatLakesLacquerShopify: "Shopify",
  HarlowAndCoShopify: "Shopify",
  HoloTacoShopify: "Shopify",
  HypnoticPolishShopify: "Shopify",
  IlnpWooCommerce: "WooCommerce",
  ImpactAffiliateNetwork: "Custom",
  JenAndBerriesShopify: "Shopify",
  JessicaWooCommerce: "WooCommerce",
  JinsoonShopify: "Shopify",
  KathleenAndCoShopify: "Shopify",
  KbshimmerWooCommerce: "WooCommerce",
  KiaraSkyShopify: "Shopify",
  LeMiniMacaronShopify: "Shopify",
  LemmingLacquerShopify: "Shopify",
  LightsLacquerShopify: "Shopify",
  LondontownShopify: "Shopify",
  LoudBabbsShopify: "Shopify",
  LumenShopify: "Shopify",
  LuridLacquerShopify: "Shopify",
  MakeupAPI: "MakeupAPI",
  ManucuristShopify: "Shopify",
  MavalaShopify: "Shopify",
  ModelonesShopify: "Shopify",
  MoonShineManiShopify: "Shopify",
  MooncatShopify: "Shopify",
  MorganTaylorSitemap: "SitemapJsonLd",
  NailHootShopify: "Shopify",
  NailberryShopify: "Shopify",
  NailsIncShopify: "Shopify",
  NightOwlLacquerShopify: "Shopify",
  NoodlesNailPolishShopify: "Shopify",
  OliveAndJuneShopify: "Shopify",
  OliveAvePolishShopify: "Shopify",
  OpenBeautyFacts: "OpenBeautyFacts",
  OpiSitemap: "SitemapJsonLd",
  OrlyShopify: "Shopify",
  PacificaShopify: "Shopify",
  PahlishShopify: "Shopify",
  PaintItPrettyPolishShopify: "Shopify",
  PaintedPolishBigCartel: "BigCartel",
  PenelopeLuzShopify: "Shopify",
  PiColorsShopify: "Shopify",
  PicturePolishWooCommerce: "WooCommerce",
  PiggyPaintShopify: "Shopify",
  PoetryCowgirlBigCartel: "BigCartel",
  PolishPickupShopify: "Shopify",
  PotionPolishBigCartel: "BigCartel",
  PotionPolishShopify: "Shopify",
  PrismParadeShopify: "Shopify",
  RakutenAdvertising: "Custom",
  RedEyedLacquerShopify: "Shopify",
  RevlonShopify: "Shopify",
  RevlonSitemap: "SitemapJsonLd",
  RogueLacquerShopify: "Shopify",
  RoylaleeShopify: "Shopify",
  SallyHansenSitemap: "SitemapJsonLd",
  SassysaucePolishShopify: "Shopify",
  SinfulColorsSitemap: "SitemapJsonLd",
  StarrilyShopify: "Shopify",
  StaticNailsShopify: "Shopify",
  StellaChromaShopify: "Shopify",
  SundaysShopify: "Shopify",
  SwampGlossShopify: "Shopify",
  SweetAndSourLacquerShopify: "Shopify",
  TenovertenShopify: "Shopify",
  TylerStrinketsShopify: "Shopify",
  UserCapture: "Custom",
  WetNWildShopify: "Shopify",
  ZombieClawPolishShopify: "Shopify",
  ZoyaSitemap: "SitemapJsonLd",
  openFDA_CosmeticEvents: "Custom",
};

// Runtime array for validation - same values as the type above
export const SUPPORTED_SOURCES: SupportedConnectorSource[] = [
  "AlchemyLacquersShopify",
  "AnchorAndHeartShopify",
  "ArcanaLacquerShopify",
  "BarryMShopify",
  "BcbLacquersShopify",
  "BeesKneesLacquerShopify",
  "BeyondPolishShopify",
  "ButterLondonShopify",
  "ChinaGlazeShopify",
  "CirqueColorsShopify",
  "ClionadhShopify",
  "CndShopify",
  "ColorClubShopify",
  "ColoresDeCarolBigCartel",
  "CosIng",
  "CoteShopify",
  "CrackedPolishShopify",
  "CupcakePolishShopify",
  "DamNailPolishShopify",
  "DazzleDryShopify",
  "DeborahLippmannShopify",
  "DndShopify",
  "DreamlandLacquerShopify",
  "DrunkFairyPolishShopify",
  "EllaMilaShopify",
  "EmilyDeMollyShopify",
  "EssieSitemap",
  "EtherealLacquerShopify",
  "FunLacquerShopify",
  "GS1Lookup",
  "GardenPathLacquersShopify",
  "GlamPolishShopify",
  "GlistenAndGlowBigCartel",
  "GreatLakesLacquerShopify",
  "HarlowAndCoShopify",
  "HoloTacoShopify",
  "HypnoticPolishShopify",
  "IlnpWooCommerce",
  "ImpactAffiliateNetwork",
  "JenAndBerriesShopify",
  "JessicaWooCommerce",
  "JinsoonShopify",
  "KathleenAndCoShopify",
  "KbshimmerWooCommerce",
  "KiaraSkyShopify",
  "LeMiniMacaronShopify",
  "LemmingLacquerShopify",
  "LightsLacquerShopify",
  "LondontownShopify",
  "LoudBabbsShopify",
  "LumenShopify",
  "LuridLacquerShopify",
  "MakeupAPI",
  "ManucuristShopify",
  "MavalaShopify",
  "ModelonesShopify",
  "MoonShineManiShopify",
  "MooncatShopify",
  "MorganTaylorSitemap",
  "NailHootShopify",
  "NailberryShopify",
  "NailsIncShopify",
  "NightOwlLacquerShopify",
  "NoodlesNailPolishShopify",
  "OliveAndJuneShopify",
  "OliveAvePolishShopify",
  "OpenBeautyFacts",
  "OpiSitemap",
  "OrlyShopify",
  "PacificaShopify",
  "PahlishShopify",
  "PaintItPrettyPolishShopify",
  "PaintedPolishBigCartel",
  "PenelopeLuzShopify",
  "PiColorsShopify",
  "PicturePolishWooCommerce",
  "PiggyPaintShopify",
  "PoetryCowgirlBigCartel",
  "PolishPickupShopify",
  "PotionPolishBigCartel",
  "PotionPolishShopify",
  "PrismParadeShopify",
  "RakutenAdvertising",
  "RedEyedLacquerShopify",
  "RevlonShopify",
  "RevlonSitemap",
  "RogueLacquerShopify",
  "RoylaleeShopify",
  "SallyHansenSitemap",
  "SassysaucePolishShopify",
  "SinfulColorsSitemap",
  "StarrilyShopify",
  "StaticNailsShopify",
  "StellaChromaShopify",
  "SundaysShopify",
  "SwampGlossShopify",
  "SweetAndSourLacquerShopify",
  "TenovertenShopify",
  "TylerStrinketsShopify",
  "UserCapture",
  "WetNWildShopify",
  "ZombieClawPolishShopify",
  "ZoyaSitemap",
  "openFDA_CosmeticEvents",
];
