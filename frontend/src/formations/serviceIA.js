// SCRUM-308 : « Remplir la formation avec l'IA » : POST /formations/ia/proposition/ (document ou quelques phrases), puis
// la proposition appliquée au formulaire, sans rien enregistrer (RG9). Les blocs proposés et la source de chaque champ
// (RG-IA4) restent dans l'état de la page (« Proposé · à relire »).
import { apiBase } from '../api'
import { objList } from './catalogue'
import { ErreurMetier } from './service'

export const MESSAGE_IA_INDISPONIBLE = 'L’IA n’est pas disponible pour le moment, réessayez plus tard.'
export const TEXTE_MIN = 30
export const FORMATS_IA = '.pdf,.docx,.pptx'
const MODALITE = { PRESENTIEL: 'Présentiel', DISTANCIEL: 'Distanciel', MIXTE: 'Mixte' }
const MODALITE_API = Object.fromEntries(Object.entries(MODALITE).map(([k, v]) => [v, k]))

// Étapes de la fenêtre d'attente (la 1re dépend du mode)
export const etapesAttente = (mode) => [mode === 'document' ? 'Lecture du document' : 'Lecture de votre description',
  'Reprise de vos Paramètres et de vos formations', 'Remplissage des blocs', 'Contrôle Qualiopi']

// RG4 : blocs que l'IA ne remplit jamais (« À compléter »), avec le message en haut de leur fenêtre ; les indicateurs
// de résultats sont obligatoires (résultats déjà mesurés, ou comment ils seront collectés : décision BA du 29/12/2026)
export const A_COMPLETER = {
  intervenants: 'L’IA ne choisit pas vos formateurs : sélectionnez-les.',
  tarif: 'L’IA ne fixe jamais vos prix : à compléter par vous.',
  resultats: 'L’IA n’invente pas de résultats : indiquez vos résultats déjà mesurés, ou comment ils seront collectés.',
}

// RG-IA4 : libellé et couleur (violet : l'IA ; vert : repris de chez vous) de la source d'un champ
export function sourceIa(code, nomSource) {
  if (code === 'PARAMETRES') return { texte: 'Repris de vos Paramètres', repris: true }
  if (code === 'FORMATIONS') return { texte: 'Repris de vos formations', repris: true }
  if (code !== 'PDF') return { texte: '✨ Rédigé par l’IA', repris: false }
  if (!nomSource) return { texte: '✨ Repris de votre description', repris: false }
  return { texte: /\.pdf$/i.test(nomSource) ? '✨ Repris du PDF' : '✨ Repris du document', repris: false }
}

// Réponses déjà saisies, envoyées pour ne rien écraser (RG10) ; la modalité seulement si le gestionnaire l'a choisie (RG8)
export async function proposerFormation({ fichier, texte, form, modaliteChoisie }) {
  const corps = new FormData()
  if (fichier) corps.append('fichier', fichier)
  else corps.append('texte', texte)
  const valeurs = { ...form.values }
  delete valeurs.modules
  corps.append('intitule', form.title || '')
  corps.append('duree_heures', form.duree || '')
  corps.append('modalite', modaliteChoisie ? MODALITE_API[form.modalite] || '' : '')
  corps.append('valeurs', JSON.stringify(valeurs))
  corps.append('objectifs', JSON.stringify(objList(form.values || {})))
  let reponse
  try {
    reponse = await fetch(`${apiBase()}/formations/ia/proposition/`, { method: 'POST', credentials: 'include', body: corps })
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

// La proposition dans le formulaire : seuls les champs proposés changent ; -> { form, marques }
export function appliquerProposition(form, p) {
  const suite = { ...form, values: { ...form.values, ...p.valeurs } }
  if (p.intitule) suite.title = p.intitule
  if (p.duree_heures) suite.duree = String(p.duree_heures).replace('.', ',')
  if (MODALITE[p.modalite]) suite.modalite = MODALITE[p.modalite]
  if (p.objectifs?.length) suite.values.objectifs = p.objectifs
  return { form: suite, marques: { blocs: p.blocs_proposes || [], sources: p.sources || {}, nomSource: p.nom_source || null } }
}
