-- Up Migration

-- 20261226211438332_source-display-names.sql
-- data_source.name (`OrlyShopify`) is a key that jobs, requests and scripts use, and nobody should
-- have to read it. The admin console guessed a name from it ("Cnd", "Olive And June", "Tyler
-- Strinkets"); this stores the proper one in metadata.displayName, spelled as the catalog spells the
-- brand. A name already stored is kept.
--
-- Rows that are no store at all (lookups, affiliate networks, manual entry, user capture) also get
-- metadata.kind = 'reference'; without a kind they read as brand stores. OpenBeautyFacts and
-- MakeupAPI are left out on purpose: they run ingestion jobs, and code from before this change fails
-- a job whose kind it does not know. Their kind can follow in a later release.
--
-- Keep in sync with docs/seed_data_sources.sql.

BEGIN;

UPDATE data_source ds
SET metadata = COALESCE(ds.metadata, '{}'::jsonb) || jsonb_build_object('displayName', v.display_name)
FROM (
  VALUES
    ('AlchemyLacquersShopify', 'Alchemy Lacquers'),
    ('AnchorAndHeartShopify', 'Anchor & Heart Lacquer'),
    ('BarryMShopify', 'Barry M'),
    ('BeesKneesLacquerShopify', 'Bee''s Knees Lacquer'),
    ('BeyondPolishShopify', 'Beyond Polish'),
    ('ButterLondonShopify', 'Butter London'),
    ('ChinaGlazeShopify', 'China Glaze'),
    ('CirqueColorsShopify', 'Cirque Colors'),
    ('ClionadhShopify', 'Clionadh Cosmetics'),
    ('CndShopify', 'CND'),
    ('ColorClubShopify', 'Color Club'),
    ('ColoresDeCarolBigCartel', 'Colores de Carol'),
    ('CosIng', 'CosIng'),
    ('CoteShopify', 'Côte'),
    ('CrackedPolishShopify', 'Cracked Polish'),
    ('CupcakePolishShopify', 'Cupcake Polish'),
    ('DamNailPolishShopify', 'Dam Nail Polish'),
    ('DazzleDryShopify', 'Dazzle Dry'),
    ('DeborahLippmannShopify', 'Deborah Lippmann'),
    ('DndShopify', 'DND'),
    ('DreamlandLacquerShopify', 'Dreamland Lacquer'),
    ('DrunkFairyPolishShopify', 'Drunk Fairy Polish'),
    ('EllaMilaShopify', 'Ella+Mila'),
    ('EmilyDeMollyShopify', 'Emily de Molly'),
    ('EtherealLacquerShopify', 'Ethereal Lacquer'),
    ('FunLacquerShopify', 'F.U.N Lacquer'),
    ('GardenPathLacquersShopify', 'Garden Path Lacquers'),
    ('GlamPolishShopify', 'Glam Polish'),
    ('GlistenAndGlowBigCartel', 'Glisten & Glow'),
    ('GreatLakesLacquerShopify', 'Great Lakes Lacquer'),
    ('GS1Lookup', 'GS1 Lookup'),
    ('HarlowAndCoShopify', 'Harlow & Co'),
    ('HoloTacoShopify', 'Holo Taco'),
    ('HypnoticPolishShopify', 'Hypnotic Polish'),
    ('IlnpWooCommerce', 'ILNP'),
    ('ImpactAffiliateNetwork', 'Impact Affiliate Network'),
    ('JinsoonShopify', 'JINsoon'),
    ('KathleenAndCoShopify', 'Kathleen & Co'),
    ('KbshimmerWooCommerce', 'KBShimmer'),
    ('KiaraSkyShopify', 'Kiara Sky'),
    ('LeMiniMacaronShopify', 'Le Mini Macaron'),
    ('LemmingLacquerShopify', 'Lemming Lacquer'),
    ('LightsLacquerShopify', 'Lights Lacquer'),
    ('LondontownShopify', 'Londontown'),
    ('LoudBabbsShopify', 'Loud Lacquer'),
    ('MakeupAPI', 'Makeup API'),
    ('ManualEntry', 'Manual Entry'),
    ('ManucuristShopify', 'Manucurist'),
    ('MavalaShopify', 'Mavala'),
    ('ModelonesShopify', 'Modelones'),
    ('MooncatShopify', 'Mooncat'),
    ('MoonShineManiShopify', 'Moon Shine Mani'),
    ('NailberryShopify', 'Nailberry'),
    ('NailHootShopify', 'Nail Hoot'),
    ('NightOwlLacquerShopify', 'Night Owl Lacquer'),
    ('NoodlesNailPolishShopify', 'Noodles Nail Polish'),
    ('OliveAndJuneShopify', 'Olive & June'),
    ('OliveAvePolishShopify', 'Olive Ave Polish'),
    ('OpenBeautyFacts', 'Open Beauty Facts'),
    ('openFDA_CosmeticEvents', 'openFDA Cosmetic Events'),
    ('OpiSitemap', 'OPI'),
    ('OrlyShopify', 'Orly'),
    ('PacificaShopify', 'Pacifica'),
    ('PahlishShopify', 'Pahlish'),
    ('PaintedPolishBigCartel', 'Painted Polish'),
    ('PaintItPrettyPolishShopify', 'Paint It Pretty'),
    ('PenelopeLuzShopify', 'Penelope Luz'),
    ('PicturePolishWooCommerce', 'Picture Polish'),
    ('PiggyPaintShopify', 'Piggy Paint'),
    ('PoetryCowgirlBigCartel', 'Poetry Cowgirl Nail Polish'),
    ('PolishPickupShopify', 'Polish Pickup'),
    ('PotionPolishBigCartel', 'Potion Polish'),
    ('PotionPolishShopify', 'Potion Polish'),
    ('PrismParadeShopify', 'Prism Parade'),
    ('RakutenAdvertising', 'Rakuten Advertising'),
    ('RedEyedLacquerShopify', 'Red Eyed Lacquer'),
    ('RevlonShopify', 'Revlon'),
    ('RogueLacquerShopify', 'Rogue Lacquer'),
    ('RoylaleeShopify', 'Roylalee'),
    ('SassysaucePolishShopify', 'Sassy Sauce Polish'),
    ('StarrilyShopify', 'Starrily'),
    ('StaticNailsShopify', 'Static Nails'),
    ('StellaChromaShopify', 'Stella Chroma'),
    ('SundaysShopify', 'Sundays'),
    ('SwampGlossShopify', 'Swamp Gloss'),
    ('SweetAndSourLacquerShopify', 'Sweet & Sour Lacquer'),
    ('TenovertenShopify', 'Tenoverten'),
    ('TylerStrinketsShopify', 'Tyler''s Trinkets NY'),
    ('UserCapture', 'User Capture'),
    ('WetNWildShopify', 'Wet n Wild'),
    ('ZombieClawPolishShopify', 'Zombie Claw Polish')
) AS v(name, display_name)
WHERE ds.name = v.name
  AND NULLIF(btrim(ds.metadata ->> 'displayName'), '') IS NULL;

UPDATE data_source
SET metadata = COALESCE(metadata, '{}'::jsonb) || '{"kind": "reference"}'::jsonb
WHERE name IN ('CosIng', 'GS1Lookup', 'ImpactAffiliateNetwork', 'ManualEntry', 'openFDA_CosmeticEvents', 'RakutenAdvertising', 'UserCapture')
  AND NULLIF(btrim(metadata ->> 'kind'), '') IS NULL;

COMMIT;

-- Down Migration
-- The names and the kind go; a name changed since is kept.

BEGIN;

UPDATE data_source ds
SET metadata = ds.metadata - 'displayName'
FROM (
  VALUES
    ('AlchemyLacquersShopify', 'Alchemy Lacquers'),
    ('AnchorAndHeartShopify', 'Anchor & Heart Lacquer'),
    ('BarryMShopify', 'Barry M'),
    ('BeesKneesLacquerShopify', 'Bee''s Knees Lacquer'),
    ('BeyondPolishShopify', 'Beyond Polish'),
    ('ButterLondonShopify', 'Butter London'),
    ('ChinaGlazeShopify', 'China Glaze'),
    ('CirqueColorsShopify', 'Cirque Colors'),
    ('ClionadhShopify', 'Clionadh Cosmetics'),
    ('CndShopify', 'CND'),
    ('ColorClubShopify', 'Color Club'),
    ('ColoresDeCarolBigCartel', 'Colores de Carol'),
    ('CosIng', 'CosIng'),
    ('CoteShopify', 'Côte'),
    ('CrackedPolishShopify', 'Cracked Polish'),
    ('CupcakePolishShopify', 'Cupcake Polish'),
    ('DamNailPolishShopify', 'Dam Nail Polish'),
    ('DazzleDryShopify', 'Dazzle Dry'),
    ('DeborahLippmannShopify', 'Deborah Lippmann'),
    ('DndShopify', 'DND'),
    ('DreamlandLacquerShopify', 'Dreamland Lacquer'),
    ('DrunkFairyPolishShopify', 'Drunk Fairy Polish'),
    ('EllaMilaShopify', 'Ella+Mila'),
    ('EmilyDeMollyShopify', 'Emily de Molly'),
    ('EtherealLacquerShopify', 'Ethereal Lacquer'),
    ('FunLacquerShopify', 'F.U.N Lacquer'),
    ('GardenPathLacquersShopify', 'Garden Path Lacquers'),
    ('GlamPolishShopify', 'Glam Polish'),
    ('GlistenAndGlowBigCartel', 'Glisten & Glow'),
    ('GreatLakesLacquerShopify', 'Great Lakes Lacquer'),
    ('GS1Lookup', 'GS1 Lookup'),
    ('HarlowAndCoShopify', 'Harlow & Co'),
    ('HoloTacoShopify', 'Holo Taco'),
    ('HypnoticPolishShopify', 'Hypnotic Polish'),
    ('IlnpWooCommerce', 'ILNP'),
    ('ImpactAffiliateNetwork', 'Impact Affiliate Network'),
    ('JinsoonShopify', 'JINsoon'),
    ('KathleenAndCoShopify', 'Kathleen & Co'),
    ('KbshimmerWooCommerce', 'KBShimmer'),
    ('KiaraSkyShopify', 'Kiara Sky'),
    ('LeMiniMacaronShopify', 'Le Mini Macaron'),
    ('LemmingLacquerShopify', 'Lemming Lacquer'),
    ('LightsLacquerShopify', 'Lights Lacquer'),
    ('LondontownShopify', 'Londontown'),
    ('LoudBabbsShopify', 'Loud Lacquer'),
    ('MakeupAPI', 'Makeup API'),
    ('ManualEntry', 'Manual Entry'),
    ('ManucuristShopify', 'Manucurist'),
    ('MavalaShopify', 'Mavala'),
    ('ModelonesShopify', 'Modelones'),
    ('MooncatShopify', 'Mooncat'),
    ('MoonShineManiShopify', 'Moon Shine Mani'),
    ('NailberryShopify', 'Nailberry'),
    ('NailHootShopify', 'Nail Hoot'),
    ('NightOwlLacquerShopify', 'Night Owl Lacquer'),
    ('NoodlesNailPolishShopify', 'Noodles Nail Polish'),
    ('OliveAndJuneShopify', 'Olive & June'),
    ('OliveAvePolishShopify', 'Olive Ave Polish'),
    ('OpenBeautyFacts', 'Open Beauty Facts'),
    ('openFDA_CosmeticEvents', 'openFDA Cosmetic Events'),
    ('OpiSitemap', 'OPI'),
    ('OrlyShopify', 'Orly'),
    ('PacificaShopify', 'Pacifica'),
    ('PahlishShopify', 'Pahlish'),
    ('PaintedPolishBigCartel', 'Painted Polish'),
    ('PaintItPrettyPolishShopify', 'Paint It Pretty'),
    ('PenelopeLuzShopify', 'Penelope Luz'),
    ('PicturePolishWooCommerce', 'Picture Polish'),
    ('PiggyPaintShopify', 'Piggy Paint'),
    ('PoetryCowgirlBigCartel', 'Poetry Cowgirl Nail Polish'),
    ('PolishPickupShopify', 'Polish Pickup'),
    ('PotionPolishBigCartel', 'Potion Polish'),
    ('PotionPolishShopify', 'Potion Polish'),
    ('PrismParadeShopify', 'Prism Parade'),
    ('RakutenAdvertising', 'Rakuten Advertising'),
    ('RedEyedLacquerShopify', 'Red Eyed Lacquer'),
    ('RevlonShopify', 'Revlon'),
    ('RogueLacquerShopify', 'Rogue Lacquer'),
    ('RoylaleeShopify', 'Roylalee'),
    ('SassysaucePolishShopify', 'Sassy Sauce Polish'),
    ('StarrilyShopify', 'Starrily'),
    ('StaticNailsShopify', 'Static Nails'),
    ('StellaChromaShopify', 'Stella Chroma'),
    ('SundaysShopify', 'Sundays'),
    ('SwampGlossShopify', 'Swamp Gloss'),
    ('SweetAndSourLacquerShopify', 'Sweet & Sour Lacquer'),
    ('TenovertenShopify', 'Tenoverten'),
    ('TylerStrinketsShopify', 'Tyler''s Trinkets NY'),
    ('UserCapture', 'User Capture'),
    ('WetNWildShopify', 'Wet n Wild'),
    ('ZombieClawPolishShopify', 'Zombie Claw Polish')
) AS v(name, display_name)
WHERE ds.name = v.name
  AND ds.metadata ->> 'displayName' = v.display_name;

UPDATE data_source
SET metadata = metadata - 'kind'
WHERE name IN ('CosIng', 'GS1Lookup', 'ImpactAffiliateNetwork', 'ManualEntry', 'openFDA_CosmeticEvents', 'RakutenAdvertising', 'UserCapture')
  AND metadata ->> 'kind' = 'reference';

COMMIT;
