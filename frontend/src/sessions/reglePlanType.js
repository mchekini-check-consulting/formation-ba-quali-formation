// SCRUM-202 : règles de la fenêtre « Quels envois voulez-vous garder ? » (plan type) et des envois qui attendent leur
// fichier ou sont bloqués (frise des onglets Documents et Questionnaires)
import { dateFr } from './serviceApi'

export const HEURE_LENDEMAIN = '09:00'
const jourMois = (iso) => dateFr(iso).slice(0, 5)

// Lignes proposées par GET /sessions/<id>/plan/ -> lignes de la fenêtre : toutes cochées, sans fichier (décision BA :
// rien n'est prérempli), date proposée par le serveur
export const lignesInitiales = (lignes) => lignes.map((l) => ({
  ...l, coche: true, element: null, dateChoisie: false, proposee: { date: l.date, heure: l.heure },
}))

// Date conseillée encore dépassée : pas changée à la main
export const depasseeActive = (ligne) => ligne.depassee && !ligne.dateChoisie

// « J-30 », « Jour 3 » ; « Date choisie » après un changement à la main ; « Conseillée le 18/11 » si dépassée
export function repereLigne(ligne) {
  if (ligne.dateChoisie) return { texte: 'Date choisie', classe: 'pt-choisie' }
  if (depasseeActive(ligne)) return { texte: `Conseillée le ${jourMois(ligne.date_conseillee)}`, classe: 'pt-depassee' }
  return { texte: ligne.repere, classe: '' }
}

// « Entreprises (2) · Apprenants (3) »
export const libelleCategories = (categories) => categories.map((c) => `${c.libelle} (${c.nombre})`).join(' · ')

export const cochees = (lignes) => lignes.filter((l) => l.coche)
export const aAjouter = (lignes) => cochees(lignes).filter((l) => !l.element).length
export const datesDepassees = (lignes) => cochees(lignes).filter(depasseeActive)

export const libelleSelection = (lignes) => `${cochees(lignes).length} sur ${lignes.length} sélectionnés`
export const libelleAAjouter = (n) => `${n} ${n > 1 ? 'documents' : 'document'} à ajouter`
export const libelleDepassees = (n) => `${n} ${n > 1 ? 'dates dépassées' : 'date dépassée'}`
export const libelleCreer = (n) => `Créer ${n} ${n > 1 ? 'envois' : 'envoi'}`
export const titreAlerte = (n) => (n > 1 ? `${n} envois ont une date conseillée dépassée` : '1 envoi a une date conseillée dépassée')
export function texteAlerte(lignes) {
  const { date, heure } = lignes[0]
  const pluriel = lignes.length > 1
  return `${pluriel ? 'Ils partiront' : 'Il partira'} demain, le ${jourMois(date)} à ${heure}. Pour choisir une autre date, cliquez sur `
    + 'Annuler puis sur la date de la ligne.'
}

// Corps de POST /sessions/<id>/plan/ : lignes cochées, avec leur fichier s'il a été ajouté
export const corpsPlan = (lignes) => ({
  lignes: cochees(lignes).map((l) => ({
    code: l.code, date: l.date, heure: l.heure, element: l.element ? { type: l.element.type, reference: l.element.reference } : null,
  })),
})

// Valider la petite fenêtre « Date d'envoi » : la date redevient « proposée » si elle est celle d'origine
export function changerDate(ligne, date, heure) {
  return { ...ligne, date, heure, dateChoisie: date !== ligne.proposee.date || heure !== ligne.proposee.heure }
}

// Lendemain à 09:00 (heure de Paris) : date proposée quand la date d'un envoi est passée (même règle que le plan type)
export function lendemain(maintenant) {
  const jour = new Date(`${maintenant.slice(0, 10)}T12:00:00Z`)
  jour.setUTCDate(jour.getUTCDate() + 1)
  return { date: jour.toISOString().slice(0, 10), heure: HEURE_LENDEMAIN }
}

// ---- Frise : envois qui attendent leur fichier ou sont bloqués ----
export const enAttente = (envoi) => Boolean(envoi.attente) && envoi.elements.length === 0
export const estBloque = (envoi) => Boolean(envoi.motif_blocage)
// SCRUM-284 (décision BA) : lignes du plan type rangées dans l'onglet Quiz, qui attendent un quiz
export const LIGNES_QUIZ = ['POSITIONNEMENT', 'EVALUATION']
// Ce qu'attend un envoi du plan type (ou une ligne de la fenêtre du plan type) : DOCUMENT, QUESTIONNAIRE ou QUIZ
export const attenteDe = (x) => (x.attente === 'QUESTIONNAIRE' && LIGNES_QUIZ.includes(x.code_plan ?? x.code) ? 'QUIZ' : x.attente)
// [mot, participe] de ce qu'attend un envoi
const MOTS_ATTENTE = { DOCUMENT: ['document', 'ajouté'], QUESTIONNAIRE: ['questionnaire', 'choisi'], QUIZ: ['quiz', 'choisi'] }
const motsAttente = (attente) => MOTS_ATTENTE[attente] || MOTS_ATTENTE.DOCUMENT
export const libelleAttente = (envoi) => ({ QUESTIONNAIRE: 'Questionnaire à choisir', QUIZ: 'Quiz à choisir' }[attenteDe(envoi)] || 'Document à ajouter')
export const boutonAttente = (attente) => ({ QUESTIONNAIRE: '+ Choisir un questionnaire', QUIZ: '+ Choisir un quiz' }[attente] || '+ Ajouter le document')
export const libelleBlocage = (envoi) => `Bloquée · ${envoi.motif_blocage.charAt(0).toLowerCase()}${envoi.motif_blocage.slice(1)}`

// « Date conseillée dépassée · conseillée le 08/12 » : seulement si l'application a elle-même reporté l'envoi au
// lendemain 09:00 parce que sa date conseillée était passée (création du plan type ou déblocage) ; marque effacée par
// le serveur à tout autre changement de date et au départ
export function conseilleeDepassee(envoi) {
  if (!envoi.reporte_lendemain || !envoi.date_conseillee || ['ENVOYE', 'ANNULE'].includes(envoi.statut)) return null
  return `Date conseillée dépassée · conseillée le ${jourMois(envoi.date_conseillee)}`
}


// Bandeau « 4 envois attendent leur document. » / « … leur questionnaire. »
export function bandeauAttente(envois, attente) {
  const n = envois.filter((e) => enAttente(e) && attenteDe(e) === attente && e.statut !== 'ENVOYE').length
  if (n === 0) return null
  const [quoi] = motsAttente(attente)
  return { titre: `${n} ${n > 1 ? 'envois attendent leur' : 'envoi attend son'} ${quoi}.`,
    texte: `${n > 1 ? 'Ils ne partiront' : 'Il ne partira'} pas tant que le fichier n’est pas ajouté.` }
}

// Maquette XE6 : bandeau discret « 1 envoi attend son document · il ne partira pas tant que le document n'est pas ajouté »,
// avec le premier envoi concerné (« Voir l'envoi » fait défiler jusqu'à sa ligne). Onglet Questionnaires (`attente`
// QUESTIONNAIRE) : « 1 envoi attend son questionnaire · il ne partira pas tant que le questionnaire n'est pas choisi »
export function bandeauDocuments(envois, attente = 'DOCUMENT') {
  const concernes = envois.filter((e) => enAttente(e) && attenteDe(e) === attente && !['ENVOYE', 'ANNULE'].includes(e.statut))
  if (concernes.length === 0) return null
  const n = concernes.length
  const [quoi, fait] = motsAttente(attente)
  return {
    titre: `${n} ${n > 1 ? 'envois attendent leur' : 'envoi attend son'} ${quoi}`,
    texte: `· ${n > 1 ? 'ils ne partiront' : 'il ne partira'} pas tant que le ${quoi} n’est pas ${fait}`,
    premier: concernes[0],
  }
}

// Destinataires d'un envoi bloqué (aucun) : « Entreprises (0) »
const LIBELLES_PLAN = { ENTREPRISE: 'Entreprises', APPRENANT: 'Apprenants', PARTICULIER: 'Particuliers' }
export const categoriesVides = (envoi) => (envoi.categories_plan || '').split(',').filter((c) => LIBELLES_PLAN[c])
  .map((c) => `${LIBELLES_PLAN[c]} (0)`).join(' · ')

// Message après la création du plan
export const messagePlanCree = (n) => (n > 1 ? `${n} envois ont été créés à partir du plan type.` : '1 envoi a été créé à partir du plan type.')
