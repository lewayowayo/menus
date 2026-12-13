// Tests du moteur : node test/run.mjs
// Rejoue la semaine du 18 novembre 2026 (critères des étapes 2 et 3 du brief).
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const racine = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
vm.runInThisContext(fs.readFileSync(path.join(racine, 'js/moteur.js'), 'utf8'));
const M = globalThis.Moteur;
const R = JSON.parse(fs.readFileSync(path.join(racine, 'recettes.json'))).recettes;
let ok = 0, ko = 0;
const t = (nom, cond, detail) => { if (cond) { ok++; } else { ko++; console.error('✗ ' + nom + (detail ? ' : ' + detail : '')); } };
const nom = id => (R.find(r => r.id === id) || {}).nom;

// Aucune règle assouplie : le statut des fiches (validée ou non) n'empêche pas de les proposer.
const ASSOUPLIR = {};

// --- Semaine du 18/11 : panier réel
const s = M.semaineVide('2026-11-18');
s.panier = ['chou frisé', 'blettes', 'patates douces', 'panais', 'navet'].map(n => ({ nom: n }));
s.supercoop = '2026-11-19';
const p = M.proposer(R, [], s, { assouplir: ASSOUPLIR });
t('10 créneaux remplis', Object.values(p.creneaux).filter(Boolean).length === 10, JSON.stringify(p.manques));
s.creneaux = M.fusion(s, p.creneaux);
const ids = Object.values(p.creneaux).map(x => x.recette);
t('pas de doublon dans la semaine', new Set(ids).size === ids.length);
const hist = M.historique(R, []);
for (const c of M.CRENEAUX) {
  const id = p.creneaux[c.cle].recette; const d = M.dateCreneau(s.debut, c.cle);
  const der = hist[id].derniere;
  t(`pas de plat récent (${c.cle})`, !der || M.ecartJours(der, d) >= 21 || der >= s.debut && false, `${nom(id)} servie le ${der}`);
}
t('mercredi soir rapide', (R.find(r => r.id === p.creneaux.mer_soir.recette).duree_min || 99) <= 25);
t('chaque proposition a une raison', Object.values(p.creneaux).every(x => x.raison));
const b = M.bilan(R, s);
t('légumes du panier utilisés', !b.some(x => x.startsWith('pas utilisé')), b.join(' / '));

const parId = Object.fromEntries(R.map(r => [r.id, r]));
t('mercredi midi : pas un plat de plus de 40 min', (parId[p.creneaux.mer_midi.recette].duree_min || 0) <= 40, nom(p.creneaux.mer_midi.recette));
const types = Object.values(p.creneaux).map(x => M.norm(nom(x.recette)).split(' ')[0]).filter(x => x.length > 3);
t('pas deux plats du même type', new Set(types).size === types.length, types.join(', '));

for (const c of M.CRENEAUX) if (c.cle !== 'dim_midi') t('pot-au-feu seulement le dimanche midi (' + c.cle + ')', p.creneaux[c.cle].recette !== 'r032');

// --- Courses avant correction, et cases cochées
let L = M.courses(R, s, {});
const lignes = mag => L[mag].rayons.flatMap(r => r.lignes);
t('deux listes non vides', lignes('auchan').length > 0 && lignes('supercoop').length > 0);
t('rien du panier dans les listes', ![...lignes('auchan'), ...lignes('supercoop')].some(l => ['chou frise', 'blette', 'patate douce', 'panai', 'navet'].includes(M.norm(l.nom))));
const merSoir = R.find(r => r.id === p.creneaux.mer_soir.recette);
const fraisMer = (merSoir.ingredients || []).filter(i => i.rayon === 'fruits_legumes' && !i.placard && !s.panier.some(x => M.norm(x.nom) === M.norm(i.nom)));
for (const i of fraisMer) t('exception fraîcheur mercredi soir : ' + i.nom, lignes('auchan').some(l => M.norm(l.nom) === M.norm(i.nom) && l.avance));
const coches = {}; for (const l of lignes('auchan').slice(0, 4)) coches[l.cle] = true;

// --- Mercredi : un plat remplacé (réel), jeudi : un autre remplacé (réel)
const alt1 = M.alternatives(R, [], s, 'mer_soir', { assouplir: ASSOUPLIR }).find(a => !a.exclusions.length);
s.creneaux.mer_soir.reel = { type: 'recette', recette: alt1.recette };
s.creneaux.jeu_soir.reel = { type: 'libre', texte: 'Poulet rôti apporté par les invités' };
const ef = M.effectif(s.creneaux.mer_soir);
t('le réel prime sur le prévu', ef.recette === alt1.recette);
t('le prévu reste en mémoire', s.creneaux.mer_soir.prevu.recette === p.creneaux.mer_soir.recette);

// Relancer ne touche pas aux créneaux corrigés
s.graine = 5;
const p2 = M.proposer(R, [], s, { assouplir: ASSOUPLIR });
t('relancer garde les créneaux corrigés', !('mer_soir' in p2.creneaux) && !('jeu_soir' in p2.creneaux));

// Verrou
const s3 = JSON.parse(JSON.stringify(s)); s3.creneaux.sam_soir.verrou = true;
const p3 = M.proposer(R, [], s3, { assouplir: ASSOUPLIR });
t('un créneau verrouillé ne bouge pas', !('sam_soir' in p3.creneaux));

// --- Historique et règle des 3 semaines : la semaine suivante ne repropose pas ce qui a été mangé
const H = M.historique(R, [s]);
t('historique compte le réel', H[alt1.recette].dates.some(d => d.creneau === 'mer_soir'));
t('historique ne compte pas le prévu remplacé', !H[p.creneaux.mer_soir.recette].dates.some(d => d.creneau === 'mer_soir'));
const s2 = M.semaineVide('2026-11-25');
s2.panier = [{ nom: 'poireau' }, { nom: 'carotte' }];
const q = M.proposer(R, [s], s2, { assouplir: ASSOUPLIR });
const manges = M.CRENEAUX.map(c => M.effectif(s.creneaux[c.cle])).filter(e => e && e.type === 'recette').map(e => e.recette);
const repris = Object.values(q.creneaux).filter(Boolean).map(x => x.recette).filter(id => manges.includes(id));
t('semaine suivante : aucun plat mangé la semaine précédente', repris.length === 0, repris.map(nom).join(', '));

// --- Courses après correction : les cases cochées restent
L = M.courses(R, s, {});
const apres = new Set([...lignes('auchan'), ...lignes('supercoop')].map(l => l.cle));
const gardees = Object.keys(coches).filter(k => apres.has(k));
t('les lignes cochées encore utiles sont toujours là', gardees.length > 0);
t('le plat libre ne génère pas de courses', L.plats === 9);

// --- Second passage à Supercoop : les produits frais des repas à partir de samedi y sont mis de côté
const sP = JSON.parse(JSON.stringify(s)); sP.supercoop = '2026-11-18'; sP.supercoop2 = '2026-11-21';
const LP = M.courses(R, sP, {});
const tard = LP.supercoop.plusTard.flatMap(r => r.lignes);
t('second passage non vide', tard.length > 0);
t('second passage : seulement des produits frais', tard.every(l => ['fruits_legumes', 'cremerie', 'boucherie', 'poissonnerie', 'alternatives'].includes(l.rayon)));
t('Supercoop le mercredi : pas d\'exception fraîcheur', !LP.auchan.rayons.flatMap(r => r.lignes).some(l => l.avance));

// --- Mardi soir : on ouvre la semaine qui commence le lendemain
t('mardi → semaine du lendemain', M.semaineParDefaut('2026-11-24') === '2026-11-25');
t('mercredi → semaine du jour', M.semaineParDefaut('2026-11-25') === '2026-11-25');
t('vendredi → semaine en cours', M.semaineParDefaut('2026-11-20') === '2026-11-18');

// --- Ancienne semaine enregistrée sans samedi midi
const vieille = M.semaineVide('2026-11-18'); delete vieille.creneaux.sam_midi;
t('semaine sans samedi midi complétée', !!M.completer(vieille).creneaux.sam_midi);

// --- Addition des quantités
const a = M.additionner([{ qte: 2, unite: 'piece' }, { qte: 300, unite: 'g' }, { qte: 1, unite: 'piece' }, { qte: 0.2, unite: 'kg' }]);
t('2 + 1 pièces et 300 g + 0,2 kg', M.texteQuantite(a) === '3 + 500 g', M.texteQuantite(a));
t('20 cl + 1 pot', M.texteQuantite(M.additionner([{ qte: 20, unite: 'cl' }, { qte: 1, unite: 'pot' }])) === '20 cl + 1 pot');

// --- Option Marie : substitution sans gluten
const carbo = R.find(r => /carbonara/i.test(r.nom));
const ing = M.ingredientsDuPlat(carbo);
t('option Marie ajoutée aux courses', (carbo.marie.ajouter || []).every(x => ing.some(i => i.nom === x.nom)));

// --- Recette sans ingrédients signalée
const sV = M.semaineVide('2026-12-02'); sV.creneaux.jeu_soir.prevu = { recette: 'r001' };
const faux = R.map(r => r.id === 'r001' ? { ...r, ingredients: [] } : r);
t('recette sans ingrédients signalée', M.courses(faux, sV, {}).sansIngredients.length === 1);

// --- Semaine commencée en retard : rien n'est proposé avant le début du menu
const sR = M.semaineVide('2026-12-02'); sR.coursesDepuis = '2026-12-04';
sR.creneaux.jeu_soir.prevu = { recette: 'r040', raison: 'proposé avant le réglage' };
const pR = M.proposer(R, [], sR, { assouplir: ASSOUPLIR, aujourdhui: '2026-12-03', passer: ['mer_soir'] });
t('début vendredi : jeudi soir vidé à la relance', 'jeu_soir' in pR.creneaux && pR.creneaux.jeu_soir === null);
t('début vendredi : mercredi soir pas proposé', !pR.creneaux.mer_soir);
t('début vendredi : les 8 repas suivants proposés', Object.values(pR.creneaux).filter(Boolean).length === 8, JSON.stringify(pR.manques));
t('début vendredi : pas de manque pour les jours d\'avant', pR.manques.length === 0, JSON.stringify(pR.manques));
sR.creneaux.jeu_soir = { prevu: { recette: 'r040', raison: 'choisi à la main' }, reel: null, verrou: true };
t('début vendredi : un plat verrouillé avant le début reste', !('jeu_soir' in M.proposer(R, [], sR, { assouplir: ASSOUPLIR, aujourdhui: '2026-12-03' }).creneaux));
const sC = M.semaineVide('2026-12-02');
sC.creneaux.mer_soir.prevu = { recette: 'r001' }; sC.creneaux.jeu_soir.prevu = { recette: 'r040' }; sC.creneaux.ven_soir.prevu = { recette: 'r037' };
const sC2 = M.commencerLe(sC, '2026-12-04', '2026-12-03');
t('changer le début : jeudi (aujourd\'hui) vidé, mercredi (passé) et vendredi gardés', sC2.coursesDepuis === '2026-12-04' && !sC2.creneaux.jeu_soir.prevu && !!sC2.creneaux.mer_soir.prevu && !!sC2.creneaux.ven_soir.prevu);
t('changer le début ne modifie pas la semaine d\'origine', !!sC.creneaux.jeu_soir.prevu && !sC.coursesDepuis);

// --- Le statut d'une fiche n'est pas un critère : une fiche « à valider » ou « à tester » est proposée comme les autres
const sS = M.semaineVide('2026-11-18');
const pS = M.proposer(R, [], sS, {});
t('menu complet sans rien assouplir', Object.values(pS.creneaux).filter(Boolean).length === 10 && pS.manques.length === 0, JSON.stringify(pS.manques));
t('des fiches non validées sont proposées', Object.values(pS.creneaux).some(x => parId[x.recette].statut !== 'validee'));
t('« validée » n\'est plus une règle', !('statut' in M.REGLES_DURES) && M.alternatives(R, [], sS, 'jeu_soir', {}).every(a => !a.exclusions.includes('statut')));
t('les écartées et les petites folies restent hors du menu', Object.values(pS.creneaux).every(x => !['ecartee', 'petite_folie'].includes(parId[x.recette].statut)));

// --- Menu commencé la veille (mardi) : mardi soir et mercredi midi de la semaine d'avant en font partie
t('jours de début : du mardi (veille) au mercredi suivant', M.joursDebut('2026-12-09')[0] === '2026-12-08' && M.joursDebut('2026-12-09').length === 9 && M.joursDebut('2026-12-09')[8] === '2026-12-16');
const sA = M.semaineVide('2026-12-02');
sA.creneaux.lun_soir.prevu = { recette: 'r001' }; sA.creneaux.mar_soir.prevu = { recette: 'r040', raison: 'prévu la semaine d\'avant' };
const sM0 = M.semaineVide('2026-12-09');
t('début normal : aucun repas de la veille', M.creneauxAvances(sM0).length === 0);
const sM = M.commencerLe(sM0, '2026-12-08', '2026-12-08');
t('début mardi : mardi soir et mercredi midi rattachés', M.creneauxAvances(sM).join() === 'mar_soir,mer_midi');
t('début mardi : Supercoop suit le même jour', sM.supercoop === '2026-12-08');
const pM = M.proposer(R, [sA], sM, { aujourdhui: '2026-12-08', precedente: sA });
t('début mardi : 2 repas de la veille + 10 de la semaine', !!pM.avant && Object.values(pM.avant.creneaux).filter(Boolean).length === 2 && Object.values(pM.creneaux).filter(Boolean).length === 10, JSON.stringify(pM.avant));
t('début mardi : mardi soir (aujourd\'hui) reproposé et marqué pour ce menu', !!pM.avant.creneaux.mar_soir && pM.avant.creneaux.mar_soir.pour === '2026-12-09' && !pM.creneaux.mer_soir.pour);
const idsM = [...Object.values(pM.avant.creneaux), ...Object.values(pM.creneaux)].map(x => x.recette);
t('début mardi : pas de doublon sur les 12 repas, ni avec lundi', new Set(idsM).size === 12 && !idsM.includes('r001'), idsM.join());
t('début mardi : la semaine d\'avant n\'est pas modifiée', sA.creneaux.mar_soir.prevu.recette === 'r040' && !sA.creneaux.mer_midi.prevu);
const sA2 = { ...sA, creneaux: M.fusion(sA, pM.avant.creneaux) };
sM.creneaux = M.fusion(sM, pM.creneaux);
t('début mardi : lundi soir (passé) pas touché', sA2.creneaux.lun_soir.prevu.recette === 'r001');
const LM = M.courses(R, sM, {}, sA2);
t('début mardi : 12 plats dans les courses', LM.plats === 12, String(LM.plats));
t('sans la semaine d\'avant : 10 plats', M.courses(R, sM, {}).plats === 10);
t('début mardi : rien n\'est reporté sur Auchan « en avance »', !LM.auchan.rayons.flatMap(r => r.lignes).some(l => l.avance));
const sAv = JSON.parse(JSON.stringify(sA)); sAv.creneaux.mar_soir = { prevu: { recette: 'r040' }, reel: null, verrou: true };
const pV = M.proposer(R, [sAv], sM0.coursesDepuis ? sM0 : M.commencerLe(sM0, '2026-12-08', '2026-12-08'), { aujourdhui: '2026-12-08', precedente: sAv });
t('début mardi : un mardi soir verrouillé reste, et n\'est pas reproposé dans la semaine', !('mar_soir' in pV.avant.creneaux) && !Object.values(pV.creneaux).some(x => x.recette === 'r040'));
// Retour au mercredi : les plats proposés pour ce menu quittent la semaine d'avant
const sRet = M.commencerLe(sM, '2026-12-09', '2026-12-08');
const lib = M.libererAvances(sA2, sM, sRet);
t('retour au mercredi : mardi soir et mercredi midi proposés sont retirés', !!lib && !lib.creneaux.mar_soir.prevu && !lib.creneaux.mer_midi.prevu && lib.creneaux.lun_soir.prevu.recette === 'r001');
t('retour au mercredi : Supercoop revient au mercredi', sRet.supercoop === '2026-12-09' && M.creneauxAvances(sRet).length === 0);
t('retour au mercredi : un plat choisi à la main reste', M.libererAvances(sAv, sM, sRet) === null);
const sSC = M.semaineVide('2026-12-09'); sSC.supercoop = '2026-12-11';
t('Supercoop réglé un autre jour : ne suit pas le début', M.commencerLe(sSC, '2026-12-08', '2026-12-08').supercoop === '2026-12-11');

// --- Relancer un menu complet en propose vraiment un autre (sauf les créneaux verrouillés)
let sN = M.semaineVide('2026-11-18');
const menu = x => M.CRENEAUX.map(c => x.creneaux[c.cle].prevu && x.creneaux[c.cle].prevu.recette);
const relance = x => { const y = { ...x, graine: (x.graine || 0) + 1 }; const q = M.proposer(R, [], y, {}); y.creneaux = M.fusion(y, q.creneaux); y.vus = q.vus; y.manques = q.manques; return y; };
sN = relance(sN); const m1 = menu(sN);
t('premier menu : rien de « déjà vu »', Object.keys(sN.vus).length === 0);
sN.creneaux.sam_soir.verrou = true;
sN = relance(sN); const m2 = menu(sN);
t('relancer : les 9 plats non verrouillés changent', m2.filter((id, i) => id !== m1[i]).length === 9 && !m2.some((id, i) => i !== 4 && m1.includes(id)), m2.join());
t('relancer : le plat verrouillé reste', m2[4] === m1[4] && !sN.vus[m1[4]]);
t('relancer : menu complet', sN.manques.length === 0 && m2.every(Boolean));
sN = relance(sN); const m3 = menu(sN);
t('relancer encore : ni le premier ni le deuxième menu', !m3.some((id, i) => i !== 4 && (m1.includes(id) || m2.includes(id))), m3.join());

// --- Produit basculé à la main d'une liste à l'autre (bouton ⇄ dans Courses)
{
  const base = M.courses(R, s, {});
  const tout = (LL, mag) => [...LL[mag].rayons.flatMap(r => r.lignes), ...(LL[mag].plusTard || []).flatMap(r => r.lignes), ...LL[mag].verifier];
  const a = tout(base, 'auchan').find(l => !l.avance && !l.placard);
  const b = tout(base, 'supercoop').find(l => !l.placard && M.norm(l.nom) !== M.norm(a.nom));
  const choix = { [M.norm(a.nom)]: { mag: 'supercoop', nom: a.nom }, [M.norm(b.nom)]: { mag: 'auchan', nom: b.nom } };
  const LB = M.courses(R, s, { magasinParProduit: choix });
  const chez = (mag, l) => tout(LB, mag).some(x => M.norm(x.nom) === M.norm(l.nom) && !x.avance);
  t('produit basculé : ' + a.nom + ' passe d\'Auchan à Supercoop', chez('supercoop', a) && !chez('auchan', a));
  t('produit basculé : ' + b.nom + ' passe de Supercoop à Auchan', chez('auchan', b) && !tout(LB, 'supercoop').some(x => M.norm(x.nom) === M.norm(b.nom)));
  const autres = LL => ['auchan', 'supercoop'].flatMap(mag => tout(LL, mag).filter(x => ![a.nom, b.nom].some(n => M.norm(n) === M.norm(x.nom))).map(x => x.cle + '=' + x.quantite)).sort().join('|');
  t('produit basculé : le reste des listes ne bouge pas', autres(base) === autres(LB));
}

// --- Règles famille
t('aucun saumon, thon, aubergine', !R.some(r => JSON.stringify(r.ingredients).match(/saumon|"thon|aubergine/i)));

console.log(`${ok} vérifications OK${ko ? `, ${ko} en échec` : ''}`);
process.exit(ko ? 1 : 0);
