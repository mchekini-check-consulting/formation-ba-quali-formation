// Page Formations (amélioration de la page) : onglets, ordre, recherche, thèmes, éléments manquants et cadre de
// synthèse. Calculs seulement à partir des formations reçues (format « maquette » de catalogue.js), rien en dur.
import { hasProg, life, manquesObjectifs, missingTiles, pluriel, today, TILES } from './catalogue'
import { THEME_LIBELLE, themeDe } from './themes'

// Onglets dans l'ordre de la maquette ; « À compléter » remplace seulement le mot « Incomplètes » (clé inchangée :
// le « Compléter » du tableau de bord ouvre toujours cet onglet)
export const ONGLETS = [['all', 'Toutes'], ['incomplete', 'À compléter'], ['apublier', 'Validées'], ['brouillon', 'Brouillons'], ['archivee', 'Archivées']]

// SCRUM-23 : « Toutes » n'affiche pas les formations archivées
export const dansOnglet = (f, onglet) => (onglet === 'all' ? life(f) !== 'archivee' : life(f) === onglet)

// À compléter d'abord, puis brouillons, puis validées (archivées à la fin) ; ensuite par nom
const RANG = { incomplete: 0, brouillon: 1, apublier: 2, archivee: 3 }
export const trier = (formations) => [...formations].sort((a, b) => RANG[life(a)] - RANG[life(b)] || a.title.localeCompare(b.title, 'fr', { sensitivity: 'base' }))

// Recherche sans tenir compte des majuscules ni des accents
const normaliser = (texte) => String(texte).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
export const correspond = (f, recherche) => normaliser(f.title).includes(normaliser(recherche.trim()))

// Thème déduit du nom (themes.js) ; la liste ne propose que les thèmes des formations reçues, par ordre alphabétique
export const libelleTheme = (f) => THEME_LIBELLE[themeDe(f.title)]
export const themesPresents = (formations) => [...new Set(formations.map((f) => themeDe(f.title)))]
  .map((code) => ({ code, libelle: THEME_LIBELLE[code] })).sort((a, b) => a.libelle.localeCompare(b.libelle, 'fr'))

// Sessions en cours ou à venir (les sessions passées ne comptent pas)
export const sessionsAVenir = (f, jour = today()) => (f.sess || []).filter((s) => s.fin >= jour).sort((a, b) => a.debut.localeCompare(b.debut))

// « A, B » ou « A, B et 3 autres » (2 noms au plus)
export function deuxNoms(noms) {
  const reste = noms.length - 2
  return reste > 0 ? `${noms.slice(0, 2).join(', ')} et ${reste} ${pluriel(reste, 'autre')}` : noms.join(', ')
}

// Blocs Qualiopi manquants (mêmes contrôles que la fiche et le formulaire), dans l'ordre des blocs, le programme en
// premier ; les objectifs ou séquences non reliés et l'écart de durée (RG-110-8) désignent leur bloc
export function blocsManquants(f) {
  const ids = new Set(missingTiles(f).map((t) => t.id))
  manquesObjectifs(f.values || {}, f.duree).forEach((m) => ids.add(m.cible))
  const blocs = TILES.filter((t) => ids.has(t.id)).map((t) => t.title)
  return [...blocs.filter((b) => b === 'Programme'), ...blocs.filter((b) => b !== 'Programme')]
}
// 1 ou 2 blocs : leurs noms ; 3 ou plus : leur nombre (la liste complète est dans la formation)
export function texteManque(f) {
  const blocs = blocsManquants(f)
  if (blocs.length > 2) return `${blocs.length} éléments à compléter`
  return blocs.length ? `Il manque : ${blocs.join(', ')}` : 'Il manque des informations Qualiopi'
}

// Statut affiché sur la carte et dans la liste
export function statut(f) {
  const L = life(f)
  if (L === 'incomplete') return { cls: 'manque', texte: texteManque(f) }
  return { apublier: { cls: 'validee', texte: 'Validée' }, brouillon: { cls: 'brouillon', texte: 'Brouillon' }, archivee: { cls: 'archivee', texte: 'Archivée' } }[L]
}
// « Programme non créé » seulement sur une formation validée sans programme (version compacte : jamais en plus de
// « Il manque : … » ou « N éléments à compléter »)
export const programmeNonCreeASignaler = (f) => !hasProg(f) && life(f) === 'apublier'

// Cadre de synthèse : sans les archivées ; les brouillons ne comptent pas dans les formations à compléter
export function synthese(formations) {
  const actives = formations.filter((f) => life(f) !== 'archivee')
  const pretes = actives.filter((f) => life(f) === 'apublier').length
  let phrase = `${pretes} formations sont prêtes`
  if (pretes === 0) phrase = 'Aucune formation n’est prête'
  else if (pretes === 1) phrase = '1 formation est prête'
  return {
    phrase,
    formations: actives.length,
    validees: pretes,
    sessions: actives.reduce((n, f) => n + sessionsAVenir(f).length, 0),
    aCompleter: trier(actives.filter((f) => life(f) === 'incomplete')),
  }
}
