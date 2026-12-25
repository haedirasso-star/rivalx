// The races of Saturday 26 December 2026 at Vincennes and Chantilly, from the public French
// programme. Written once; the staff change them and enter their results like any other race.
function rcSeed(nk: nkruntime.Nakama): void {
  var add = function (id: string, name: string, track: string, kind: string, surf: string, rope: string, purse: number, dist: number, hour: number, min: number, rows: string[]): void {
    var ts = Date.UTC(2026, 11, 26, hour, min) / 1000;
    if (ts * 1000 <= Date.now()) return;
    var race: Race = { id: 'fr-20261226-' + id, name: name, track: track, kind: kind, surf: surf, rope: rope, purse: purse, dist: dist, ts: ts, st: 'open', order: [], runners: rows.map(function (l) {
      var f = l.split('|');
      return { n: Number(f[0]), h: f[1], j: f[2], p: 0, f: f[3], out: false };
    }) };
    try {
      // '*' = only when it is not there yet
      nk.storageWrite([{ collection: RC.LIST, key: race.id, userId: RX.SYSTEM_USER, value: race as any, version: '*', permissionRead: 0, permissionWrite: 0 }]);
    } catch (e) {}
  };
  add("r3c1", "Prix du Bois de la Coharde", "Chantilly", "flat", "fiber", "right", 31100, 1400, 10, 53, [
    "1|Takavor|D. Provost|7p1p1p1p2p",
    "2|Suleo|T. Bachelot|4p3p2p1p",
    "3|Persian Mirage|L. Roussel|1p",
    "4|Alpsee|A. Lemaitre|1p1p5p3p7p",
    "5|Petite Vagabonde|P. Bazire|1p2p5p3p",
    "6|Szechuan|C. Belmont|5p",
    "7|Hombre Vertical|A. Crastus|4p5p5p5p5p",
  ]);
  add("r3c2", "Prix du Château du Héron Blanc", "Chantilly", "flat", "fiber", "right", 24700, 1600, 11, 28, [
    "1|Shazani|E. Hardouin|4p1p1p3p2p",
    "2|Serie|A. Lemaitre|5p4p3p1p",
    "3|Quasar|P. Bazire|7p5p4p5p9p",
    "4|Saidi El Fal|L. Plommee|6p2p2p6p6p",
    "5|Bolkhov|J. Claudic|1p2p1p1p1p",
    "6|Olympic Message|T. Trullier|2p4p2p2p3p",
    "7|Charengo|T. Bachelot|3p9p1p9p6p",
    "8|Chills|J. Moisan|5p2p1p0p",
    "9|Celenta|J. Marien|9p",
    "10|Tsuki|A. Crastus|6p0p4p4p",
  ]);
  add("r3c3", "Prix du Salon d'Orléans", "Chantilly", "flat", "fiber", "right", 27400, 1900, 12, 3, [
    "1|Lord Sioux|P. Remoue|",
    "2|Ruled Britannia|H. Lebouc|",
    "3|Abbaye Grey|T. Trullier|",
    "4|Lamiral Song|A. Lemaitre|",
    "5|Speedrace|E. Corallo|",
    "6|Le Guelwar|H. Boutin|",
    "7|Aqueduc|B. Kalysbek Uulu|",
    "8|Reconnu|J. Moutard|",
    "9|Melnick|T. Bachelot|",
  ]);
  add("r3c4", "Prix du Cabinet des Dessins", "Chantilly", "flat", "fiber", "right", 27400, 1900, 12, 40, [
    "1|My Little Darling|J. Moisan|",
    "2|Crakotte|G. Bon|",
    "3|The First Time|L. Boisseau|",
    "4|Made By Victor|P. Bazire|",
    "5|Red Way|J. Moutard|",
    "6|Ixia Jode|C. Belmont|",
    "7|Tela Marinera|E. Corallo|",
    "8|Murzim|S. Pasquier|",
    "9|Goldi|P. Cheyer|",
    "10|Avalight|J. Claudic|",
  ]);
  add("r1c1", "Prix de Sautron", "Vincennes", "mount", "cinder", "left", 36000, 2175, 12, 23, [
    "1|Lucky de Pommeray|R. Vilault|DaDmDm4aDa",
    "2|Le Diable Blanc|F. Desmigneux|Dm1mDaDmDm",
    "3|Lego des Brouets|A. Collette|5mDa6a1m",
    "4|Larpent Celeste|A. Abrivard|0a2m4a5a4m",
    "5|L'Aigle Pass|Guillaume Martin|8aDaDm6aDa",
    "6|Ladislas du Canet|B. Rochard|Da3m4m3m1m",
    "7|Le Grand Massif|Th. Dromigny|DaDa0aDaDa",
    "8|Labrax du Sky|P. Ph. Ploquin|6m0a0a9aDa",
    "9|Loviou Josselyn|M. Mottier|DmDm6m1mDm",
    "10|Lindor de L'Avre|A. Lamy|4a1a4aDa9a",
    "11|Looking du Caieu|L. Piton|5m4m7a1m1m",
    "12|Laclos|J. Y. Ricart|6aAm0a5a7a",
  ]);
  add("r1c2", "Prix du Merlerault", "Vincennes", "trot", "cinder", "left", 62000, 2175, 12, 58, [
    "1|Naturale Mag|M. Abrivard|4a5a5a5a4a",
    "2|Novato Bello|A. Abrivard|3a7aDa1a3a",
    "3|Namour Dab|D. Bonne|1aDa2a9a",
    "4|Nice Boy Bourbon|P. Ph. Ploquin|3a3a3a2a1a",
    "5|Niosco Red|B. Rochard|1a1a0a1a2a",
    "6|Nelson de Busset|B. Rouer|DaDaDaDaDa",
    "7|Nantus d'Avignere|Y. Lebourgeois|6a2a7a5a5a",
    "8|Nabad du Rocher|A. Collette|2a6aDa1a1a",
    "9|Nice To See You|G. Gelormini|9a4a2a6a0a",
    "10|Neptune de Jean|E. Raffin|1a1a7a1a2a",
    "11|Nobel Venesi|E. De Jesus|4a3a6a6a6a",
    "12|Niky Elde|A. Barrier|1aDa4a9a6a",
  ]);
  add("r1c3", "Prix de Limay", "Vincennes", "mount", "cinder", "left", 46000, 2700, 13, 33, [
    "1|Fede Jet|A. Abrivard|7a4a7aDa5a",
    "2|Lisa Mi For Clara|Mlle E. Callier|3m1m7mDa3m",
    "3|Liouba James|P. Ph. Ploquin|DmDm4m0a3m",
    "4|Havana Heaven|B. Rochard|0a0a7a1a5a",
    "5|Lylou des Thuyas|P. Y. Verva|0aDa4a7a7a",
    "6|Lacienda Flash|J. Y. Ricart|2a3a4a0a5m",
    "7|Liberty Pat|M. Mottier|5aDaDa3aDa",
    "8|Lavalloise Girl|E. Raffin|1mDmDaDm0a",
    "9|Lili|Guillaume Martin|5m0a1m3m0a",
  ]);
  add("r1c4", "Prix de Strasbourg", "Vincennes", "trot", "cinder", "left", 75000, 2700, 14, 15, [
    "1|Ioupy Tolleville|F. Ouvrie|8a4a6a7a8a",
    "2|I Still Loving You|A. Abrivard|3a6a3aDa1a",
    "3|Heureux de Fleur|Y. Lebourgeois|5a2a6a0a1a",
    "4|Guerrier Castelets|L. Guénet|8a1a9a5a3a",
    "5|Imperator d'Ela|R. Vilault|5a5a1a4a0a",
    "6|Gino Viva|J. Rijn|2a3a7aDa0a",
    "7|Illusion Jipad|P.-P. Ploquin|Da6a0aDa0a",
    "8|Iléo Pierji|A. Barrier|2a1aDa3a2a",
    "9|In Red|G. Gelormini|0a9a4a3a7a",
    "10|Headscott|E. Raffin|0a0a3a2aDa",
    "11|Hannah|J. Raffestin|8m6m0a6a9a",
    "12|Iron du Gers|J.-M. Bazire|0a0a1a0a6a",
    "13|Gala de Crennes|F. Nivard|6a4a0a9a0a",
    "14|Hamilton du Ham|C. Martens|1a0a4aDaDa",
  ]);
  add("r1c5", "Prix de Lectoure", "Vincennes", "trot", "cinder", "left", 46000, 2850, 14, 50, [
    "1|Ker de Toues|G. A. Pou Pou|0a4a0a8a",
    "2|Item Buissonay|B. Rouer|4a3m7m9a3a",
    "3|Icare du Faouet|J. Ch. Piton|7m3m4m9m1m",
    "4|Kidam du Metz|D. Brohier|1a0a8aDa2a",
    "5|Kitaliano Algref|B. Rochard|2a1a8a7a1a",
    "6|Javlar|F. Ouvrie|Da0a0a5aDa",
    "7|Kool du Chatelet|Th. Dromigny|7a5a7a0a9a",
    "8|Kimmajo|E. Raffin|2a1a1a0a2a",
    "9|Kaid Del Green|P. Ph. Ploquin|4a2a4a0a1a",
    "10|Kaiser Turgot|Y. Lebourgeois|4a2aDa6a6a",
    "11|Keepsake Mossa|R. Vilault|1aDaDaDa0a",
    "12|Kracker Piya|A. Collette|2a0a0a0a2a",
    "13|Kingston de Blary|D. Bonne|Da0a0a5a2a",
    "14|Hyper Haufor|A. Abrivard|Da7a4a0a1a",
    "15|Kiss Atout|C. Mesnil|2a1aDa6a1a",
    "16|Kismet|M. Abrivard|Da5a1a0aDa",
  ]);
  add("r1c6", "Prix Jules Lemonnier", "Vincennes", "mount", "cinder", "left", 120000, 2175, 15, 25, [
    "1|Joshua Peji|D. Bonne|1m8aDa7aDm",
    "2|Idylle Express|M. Mottier|1a6a9a6a1a",
    "3|Invictus Madiba|A. Collette|0a5a0a2a3a",
    "4|Horatius d'Ela|P.-Y. Verva|7aDaDa6a0a",
    "5|Jango Vici|F. Desmigneux|0a7a1a9a7a",
    "6|Kapaula de l'Epine|A. Lamy|4m4m0a6m5m",
    "7|Horchestro|B. Chauve-Laffay|Dm9a5a4a2a",
    "8|Jean Balthazar|V. Saussaye|0m0a0a8m8m",
    "9|Impala de Val|B. Rochard|1m2m1m1m1m",
    "10|Ina du Rib|J.-L. Dersoir|6m0a0a0a0a",
    "11|Idéale du Chêne|P.-P. Ploquin|2m5m0m2m3m",
  ]);
  add("r1c7", "Prix de Chalais", "Vincennes", "trot", "cinder", "left", 53000, 2700, 16, 0, [
    "1|Litchi Bam|Guillaume Martin|6a3a3a9a4a",
    "2|Luxe d'Erable|D. Bonne|4a8aDaDa1a",
    "3|Lodestar|M. Goetz|1a0a9a0aDa",
    "4|Le Meteque|A. Pillon|9a4a8aDa5a",
    "5|Lynx du Saptel|P. Y. Verva|5a3a1a2a2a",
    "6|Laussac du Buisson|F. Nivard|7a2a4a0a9a",
    "7|Lukari de Fontaine|M. Mottier|Da1a2a1a2a",
    "8|Liquidateur|A. Abrivard|Da0a3aDaDa",
    "9|Let It Snow|A. Barrier|3a1a7a0a0a",
    "10|Lordius|Th. Dromigny|4a6a1a3a5a",
    "11|Le Touquet|C. Mesnil|7a4a3a3a1a",
    "12|Loyal du Choquel|A. Collette|6a4a5a0a8a",
    "13|Luciano Vredebest|E. Raffin|Ta1a1a9a0a",
    "14|L'Atoll|B. Rochard|Da4aDaDa5a",
    "15|Last des Brousses|P. Ph. Ploquin|1aDaDa7a6a",
    "16|Loquidy|Y. Lebourgeois|Da4a0a1a1a",
  ]);
  add("r1c8", "Prix de Pierrefonds", "Vincennes", "trot", "cinder", "left", 46000, 2175, 16, 35, [
    "1|Misslady du Viclau|P. Ph. Ploquin|4a6a5a5a5a",
    "2|Masai Mara|A. Barrier|8a6a4a6a2a",
    "3|Mostra de Chanlecy|A. Abrivard|0a2a1a1a3a",
    "4|My Save Quick|E. Raffin|7aDm5a3a0a",
    "5|Maia Jiel|M. Mottier|3a7aDaDa4a",
    "6|Macana Monnerie|B. Rochard|9a0a0a1a",
    "7|Moorea de Chanlecy|M. Dujmic|3a8a7a4a7a",
    "8|Metidja|A. Collette|8a3a3a8a7a",
    "9|My Qualita Piya|F. Nivard|7a0a5a6a3a",
  ]);
  add("r1c9", "Prix de Châtel-Censoir", "Vincennes", "trot", "cinder", "left", 36000, 2700, 17, 10, [
    "1|Louna d'Or|R. Hemery|7a8a8a0a9a",
    "2|L'Ile d'Haufor|A. Abrivard|4a0a8a9a9a",
    "3|Laura de Touchyvon|A. Angot|3a5a1a1a8a",
    "4|Lily Pom Mix|M. Mottier|Da5a4a8a5a",
    "5|Lucrece Haufor|D. Bonne|2a0a0a4aDa",
    "6|Lovely des Brouets|F. Giard|Da6a3aDaDa",
    "7|Ligue Mesloise|P. Belloche|Da4aDa1aDa",
    "8|Ladies Moire|F. Desmigneux|2a2a1aDaDa",
    "9|La Joconde|B. Rochard|Da2aDa4a3a",
    "10|Lazulite Gede|A. Pillon|0a0a3a2a9a",
    "11|Lady Ducale|Y. Lebourgeois|0aDa6a4a1a",
    "12|Linkia des Apres|M. Potier|5a4a6a7a3a",
    "13|L'Idole Dry|J. M. Bazire|6a5a2a4aDa",
    "14|Lady Starlight|A. Barrier|4a9aDm8a0a",
    "15|Lolly Star|E. Raffin|0a7a6a8a2a",
  ]);
}
