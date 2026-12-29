// SCRUM-308 : « Remplir la formation avec l'IA » : POST /formations/ia/proposition/ (document ou quelques phrases), puis
// la proposition appliquée au formulaire, sans rien enregistrer (RG9). Les blocs proposés et la source de chaque champ
// (RG-IA4) restent dans l'état de la page (« Proposé · à relire »).
import { apiBase } from '../api'
import { objList, SEQ_MODES, TILES } from './catalogue'
import { ErreurMetier } from './service'

export const MESSAGE_IA_INDISPONIBLE = 'L’IA n’est pas disponible pour le moment, réessayez plus tard.'
export const TEXTE_MIN = 30
export const FORMATS_IA = '.pdf,.docx,.pptx'
const MODALITE = { PRESENTIEL: 'Présentiel', DISTANCIEL: 'Distanciel', MIXTE: 'Mixte' }
const MODALITE_API = Object.fromEntries(Object.entries(MODALITE).map(([k, v]) => [v, k]))

// Étapes de la fenêtre d'attente (la 1re dépend du mode)
export const etapesAttente = (mode) => [mode === 'document' ? 'Lecture du document' : 'Lecture de votre description',
  'Reprise de vos Paramètres et de vos formations', 'Remplissage des blocs', 'Création du programme relié aux objectifs', 'Contrôle Qualiopi']

// RG4 : blocs que l'IA ne remplit jamais (« À compléter »), avec le message en haut de leur fenêtre ; les indicateurs
// de résultats sont obligatoires (résultats déjà mesurés, ou comment ils seront collectés : décision BA du 29/12/2026)
export const A_COMPLETER = {
  intervenants: 'L’IA ne choisit pas vos formateurs : sélectionnez-les.',
  tarif: 'L’IA ne fixe jamais vos prix : à compléter par vous.',
  resultats: 'L’IA n’invente pas de résultats : indiquez vos résultats déjà mesurés, ou comment ils seront collectés.',
}
// SCRUM-309 (RG8) : « ✨ Préparer le quiz » après la création ; à activer par SCRUM-311 (quiz proposé par l'IA)
export const QUIZ_IA_DISPONIBLE = false
export const MODIFIE = 'MODIFIE'

// RG-IA4 : libellé et couleur (violet : l'IA ; vert : repris de chez vous) de la source d'un champ
export function sourceIa(code, nomSource) {
  if (code === MODIFIE) return { texte: 'Modifié par vous', repris: false, modifie: true } // SCRUM-309 (RG5)
  if (code === 'PARAMETRES') return { texte: 'Repris de vos Paramètres', repris: true }
  if (code === 'FORMATIONS') return { texte: 'Repris de vos formations', repris: true }
  if (code !== 'PDF') return { texte: '✨ Rédigé par l’IA', repris: false }
  // nomSource : null en mode « quelques phrases » ; undefined pour un brouillon rouvert (le nom n'est plus connu)
  if (nomSource === undefined) return { texte: '✨ Repris du document', repris: false }
  if (!nomSource) return { texte: '✨ Repris de votre description', repris: false }
  return { texte: /\.pdf$/i.test(nomSource) ? '✨ Repris du PDF' : '✨ Repris du document', repris: false }
}

// Réponses déjà saisies, envoyées pour ne rien écraser (RG10) ; la modalité seulement si le gestionnaire l'a choisie (RG8)
// SCRUM-309 (RG2) : `bloc` : une autre version de ce bloc seulement ; `formation` : brouillon déjà enregistré (journal)
export async function proposerFormation({ fichier, texte, form, modaliteChoisie, bloc = null }) {
  const corps = new FormData()
  if (fichier) corps.append('fichier', fichier)
  else corps.append('texte', texte)
  if (bloc) corps.append('bloc', bloc)
  if (bloc && form.id) corps.append('formation', String(form.id))
  corps.append('nb_sequences', String((form.values?.modules || []).length)) // SCRUM-310 : pas de programme s'il y en a un
  const valeurs = { ...form.values }
  delete valeurs.modules
  corps.append('intitule', form.title || '')
  corps.append('duree_heures', form.duree || '')
  corps.append('modalite', modaliteChoisie ? MODALITE_API[form.modalite] || '' : '')
  corps.append('valeurs', JSON.stringify(valeurs))
  corps.append('objectifs', JSON.stringify(objList(form.values || {})))
  return appelerIa('/formations/ia/proposition/', corps)
}

async function appelerIa(chemin, corps) {
  let reponse
  try {
    reponse = await fetch(`${apiBase()}${chemin}`, { method: 'POST', credentials: 'include', body: corps })
  } catch {
    throw new ErreurMetier('IA_INDISPONIBLE', MESSAGE_IA_INDISPONIBLE)
  }
  const json = await reponse.json().catch(() => null)
  if (reponse.status === 400 && json?.erreurs) {
    const erreur = new ErreurMetier(json.code, json.detail)
    erreur.champs = Object.fromEntries(json.erreurs.map((e) => [e.champ, e.message]))
    throw erreur
  }
  if (!reponse.ok) {
    if (reponse.status !== 503 && json?.code) throw new ErreurMetier(json.code, json.detail)
    throw new ErreurMetier('IA_INDISPONIBLE', MESSAGE_IA_INDISPONIBLE)
  }
  return json
}

// SCRUM-310 : séquences proposées (API) -> séquences de l'écran ; objectifs : positions -> libellés
const MODALITE_SEQUENCE = { PRESENTIEL: SEQ_MODES[0], DISTANCIEL_SYNCHRONE: SEQ_MODES[1], DISTANCIEL_ASYNCHRONE: SEQ_MODES[2] }
export const sequencesDepuisIa = (sequences, objectifs) => sequences.map((s) => ({
  seq: s.titre, duree: String(s.duree_heures).replace('.', ','), modalite: MODALITE_SEQUENCE[s.modalite] || SEQ_MODES[0],
  contenu: s.contenu, activites: s.methodes_activites, supports: s.supports || '', evalseq: s.evaluation || '',
  objectifs: s.objectifs.map((i) => objectifs[i]).filter(Boolean),
}))

// SCRUM-310 : POST /formations/ia/programme/ : objectifs, durée, modalité et le document ou le texte d'origine s'il est
// encore en mémoire -> séquences de l'écran ; erreurs comme proposerFormation
export async function proposerProgramme({ form, demande }) {
  const corps = new FormData()
  if (demande?.fichier) corps.append('fichier', demande.fichier)
  else if (demande?.texte) corps.append('texte', demande.texte)
  const objectifs = objList(form.values || {})
  corps.append('objectifs', JSON.stringify(objectifs))
  corps.append('duree_heures', form.duree || '')
  corps.append('modalite', MODALITE_API[form.modalite] || '')
  if (form.id) corps.append('formation', String(form.id))
  const json = await appelerIa('/formations/ia/programme/', corps)
  return sequencesDepuisIa(json.sequences, objectifs)
}

// La proposition dans le formulaire : seuls les champs proposés changent ; les blocs proposés sont « à relire »
// (SCRUM-309 : enregistrés avec la formation) ; -> { form, contexte : nom du fichier et nombre de blocs proposés }
export function appliquerProposition(form, p) {
  const blocs = p.blocs_proposes || []
  const suite = { ...form, values: { ...form.values, ...p.valeurs }, iaARelire: [...new Set([...(form.iaARelire || []), ...blocs])],
    iaSources: { ...form.iaSources, ...p.sources } }
  if (p.intitule) suite.title = p.intitule
  if (p.duree_heures) suite.duree = String(p.duree_heures).replace('.', ',')
  if (MODALITE[p.modalite]) suite.modalite = MODALITE[p.modalite]
  if (p.objectifs?.length) suite.values.objectifs = p.objectifs
  // SCRUM-310 (RG1) : le programme proposé avec les blocs (« et le programme » dans le bandeau)
  if (p.sequences?.length) suite.values.modules = sequencesDepuisIa(p.sequences, objList(suite.values))
  const avecProgramme = blocs.includes('programme')
  return { form: suite, contexte: { nomSource: p.nom_source || null, nbProposes: blocs.length - (avecProgramme ? 1 : 0), avecProgramme } }
}

// SCRUM-309 (RG2) : une autre version d'un bloc : ses champs sont remplacés et il reste « à relire » ; null si l'IA
// n'a rien proposé pour ce bloc
export function remplacerBloc(form, bloc, p) {
  if (!(p.blocs_proposes || []).includes(bloc)) return null
  const cles = TILES.find((t) => t.id === bloc).q.map((q) => q.k)
  const values = { ...form.values }, iaSources = { ...form.iaSources }
  cles.filter((k) => k !== 'nature_action').forEach((k) => { delete values[k]; delete iaSources[k] })
  Object.assign(values, p.valeurs)
  if (bloc === 'objectifs') values.objectifs = p.objectifs
  return { ...form, values, iaSources: { ...iaSources, ...p.sources }, iaARelire: [...new Set([...(form.iaARelire || []), bloc])] }
}

// SCRUM-309 (RG6) : blocs à relire + blocs incomplets (programme et indicateurs de résultats compris), sans compter deux
// fois un bloc : même calcul que le serveur
export function elementsARelire(form, manquants) {
  const aRelire = form.iaARelire || []
  return aRelire.length + manquants.filter((t) => !aRelire.includes(t.id)).length
}
export const messageARelire = (n) => `Encore ${n} élément${n > 1 ? 's' : ''} à relire ou compléter`

// SCRUM-309 (RG4, RG-IA7) : action de relecture, journalisée par le serveur à l'enregistrement
export const evenementRelecture = (action, blocs) => ({ action, blocs, date: new Date().toISOString() })
