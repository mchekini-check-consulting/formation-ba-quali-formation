// Émargement, lot A : règles d'affichage (sans appel au serveur). Maquette : prototype-sessions, onglet Émargement.

// « 9h00 » (serveur) -> « 9 h 00 »
export const heureLisible = (h) => (h ? h.replace('h', ' h ') : '')
export const horaires = (f) => `${heureLisible(f.heure_debut)} – ${heureLisible(f.heure_fin)}`

const JOURS = ['Dimanche', 'Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi']
const MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre']
// « 2026-12-07 » -> « Lundi 7 décembre »
export function jourLisible(iso) {
  const [annee, mois, jour] = iso.split('-').map(Number)
  const d = new Date(Date.UTC(annee, mois - 1, jour))
  return `${JOURS[d.getUTCDay()]} ${jour} ${MOIS[mois - 1]}`
}
export const dateCourte = (iso) => iso.split('-').reverse().join('/')

// RG-E47 : trois périodes ; une période sans demi-journée ne se choisit pas
export const PERIODES = [
  { cle: 'aujourdhui', libelle: 'Aujourd’hui' }, { cle: 'avenir', libelle: 'À venir' }, { cle: 'passees', libelle: 'Passées' },
]
// Les feuilles par jour, pour une période : [{ date, feuilles: [matin, après-midi] }] ; les passées, du plus récent
export function joursDeLaPeriode(feuilles, periode, aujourdHui) {
  const garder = { aujourdhui: (d) => d === aujourdHui, avenir: (d) => d > aujourdHui, passees: (d) => d < aujourdHui }[periode]
  const jours = []
  for (const f of feuilles.filter((x) => garder(x.date))) {
    const jour = jours.at(-1)?.date === f.date ? jours.at(-1) : (jours.push({ date: f.date, feuilles: [] }), jours.at(-1))
    jour.feuilles.push(f)
  }
  return periode === 'passees' ? jours.reverse() : jours
}
export const nombreDeJours = (feuilles, periode, aujourdHui) => joursDeLaPeriode(feuilles, periode, aujourdHui).length
// « À venir » : le prochain jour d'abord, puis 3 jours de plus à chaque « Voir plus » ; « 1 jour sur 6 »
export const JOURS_EN_PLUS = 3
export const joursAffiches = (jours, nombre) => jours.slice(0, Math.max(1, nombre))
export const texteJours = (affiches, total) => `${affiches} jour${affiches > 1 ? 's' : ''} sur ${total}`
// Période ouverte au départ : aujourd'hui si la session a lieu aujourd'hui, sinon à venir, sinon passées
export function periodeParDefaut(feuilles, aujourdHui) {
  return PERIODES.map((p) => p.cle).find((p) => nombreDeJours(feuilles, p, aujourdHui) > 0) || 'aujourdhui'
}

// RG-E15 : pastille d'une feuille dans l'onglet (libellés de la maquette)
export function pastille(f) {
  const compte = `${f.signes}/${f.attendus}`
  return {
    A_VENIR: { texte: 'À venir', classe: 'em-p-gris' },
    A_LANCER: { texte: 'À lancer', classe: 'em-p-attention' },
    EN_COURS: { texte: `En cours · ${compte}`, classe: 'em-p-info' },
    CLOTUREE: { texte: `Clôturé · ${compte}`, classe: 'em-p-ok' },
    NON_EMARGEE: { texte: 'Non émargé', classe: 'em-p-ko' },
  }[f.statut]
}

// RG-E06 : quand le lancement n'est pas encore possible, à partir de quand
export function aideLancement(f) {
  if (f.statut === 'A_VENIR') return `Ouverture le ${dateCourte(f.date)}, à partir de ${heureLisible(f.lancement_a_partir_de)}.`
  if (f.statut === 'A_LANCER' && !f.lancement_possible) {
    return `Ouverture possible à partir de ${heureLisible(f.lancement_a_partir_de)} (15 minutes avant le début).`
  }
  return ''
}

// Écran du formateur, demi-journée ouverte (RG-E07, RG-E41) : où montrer le QR code
export const consigneQr = (f) => (f.distanciel ? 'Partagez cet écran dans la classe virtuelle' : 'Projetez cet écran en salle')

// RG-E07 : adresse codée dans le QR code (page de l'apprenant, sur ce même site)
export const adresseScan = (jeton, origine = window.location.origin) => `${origine}/emargement/scan/${encodeURIComponent(jeton)}`

// SCRUM-264 : « Renvoyer le lien » / « Copier le lien » sur la ligne d'un formateur de la session
export const messageLienRenvoye = (f) => `Lien d’émargement renvoyé à ${f.prenom} ${f.nom}.`
export const MESSAGE_LIEN_COPIE = 'Lien d’émargement copié.'
