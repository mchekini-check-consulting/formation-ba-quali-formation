// SCRUM-237 : règles de modification d'un questionnaire ou d'un quiz (RG46, RG48, RG49, RG51), sans affichage.
// Toutes les fonctions renvoient un nouveau contenu ({ introduction, sections: [{ titre, questions }] }) sans modifier
// celui reçu. Une position est { s, q } (partie, question).

// RG49 : types d'un questionnaire, dans l'ordre du prototype (les types des quiz arrivent avec SCRUM-239)
export const TYPES_QUESTIONNAIRE = [
  ['choix_unique', 'Choix unique'], ['choix_multiple', 'Choix multiples'], ['echelle_1_5', 'Échelle de 1 à 5'],
  ['note_0_10', 'Note de 0 à 10'], ['oui_non', 'Oui / Non'], ['oui_non_precision', 'Oui / Non + précision'],
  ['auto_evaluation_objectifs', 'Auto-évaluation par objectif'], ['texte_court', 'Réponse courte'],
  ['texte_long', 'Réponse longue'], ['nombre', 'Nombre'],
]
// RG55 : types d'un quiz (prototype TYZ), proposés dans la barre et le panneau d'un quiz (SCRUM-239)
export const TYPES_QUIZ = [
  ['choix_unique_note', 'Choix unique (noté)'], ['choix_multiple_note', 'Choix multiples (noté)'],
  ['vrai_faux_note', 'Vrai / Faux (noté)'], ['ordre_note', 'Remettre dans l’ordre (noté)'],
  ['texte_long_corrige', 'Réponse libre corrigée par le formateur'], ['niveau_4', 'Niveau d’acquisition (grille)'],
  ['auto_evaluation_objectifs', 'Auto-évaluation par objectif'], ['texte_long', 'Réponse longue (non notée)'],
  ['signature', 'Signature'],
]
export const AVEC_OPTIONS = new Set(['choix_unique', 'choix_multiple', 'choix_unique_note', 'choix_multiple_note',
  'vrai_faux_note', 'ordre_note', 'niveau_4'])
const REPONSES_PAR_DEFAUT = ['Réponse 1', 'Réponse 2']
const VRAI_FAUX = ['Vrai', 'Faux']
// RG56 : questions notées (points, objectif évalué) ; celles dont la bonne réponse se coche (rond), et une seule
export const TYPES_NOTES = new Set(['choix_unique_note', 'choix_multiple_note', 'vrai_faux_note', 'ordre_note', 'texte_long_corrige'])
export const TYPES_BONNE_REPONSE = new Set(['choix_unique_note', 'choix_multiple_note', 'vrai_faux_note'])
const TYPES_UNE_BONNE_REPONSE = new Set(['choix_unique_note', 'vrai_faux_note'])
// RG57 : paramètres proposés à la création d'un quiz
export const PARAMETRES_QUIZ_DEFAUT = { seuil: 70, acquis: 70, en_cours: 50, tentatives: 1, melange: true, correction: true }
// Catégories proposées dans le panneau Variables d'un formulaire (prototype FBV), dans l'ordre RG10
export const CATEGORIES_VARIABLES = ['Session', 'Formation', 'Apprenant', 'Organisme']

const copie = (contenu) => structuredClone(contenu)

// RG56 : une question notée a 1 point et l'objectif 1 par défaut, sans bonne réponse ; vrai / faux : réponses fixes
function noter(question) {
  if (!TYPES_NOTES.has(question.type)) return question
  return { bonnes_reponses: [], points: 1, objectif: 1, ...question }
}
export const nouvelleQuestion = (type = 'choix_unique') => noter({
  texte: '', type, obligatoire: true,
  options: type === 'vrai_faux_note' ? [...VRAI_FAUX] : (AVEC_OPTIONS.has(type) ? [...REPONSES_PAR_DEFAUT] : []),
})
export const nouvellePartie = () => ({ titre: 'Nouvelle partie', questions: [nouvelleQuestion()] })

// SCRUM-238 (RG53, maquette SCRUM-238-1) : formulaire « Nouveau » à compléter, gardé dans le navigateur jusqu'à
// « Enregistrer » : « Partie 1 » avec une première question à choix unique (quiz : choix unique noté) et 2 réponses vides
export function nouveauFormulaire(type) {
  const quiz = type === 'QUIZ'
  return {
    id: null, code_origine: null, type, statut: 'NOUVEAU', nom: quiz ? 'Nouveau quiz' : 'Nouveau questionnaire',
    nom_fichier_importe: null, date_maj: null, variables: [], parametres: quiz ? { ...PARAMETRES_QUIZ_DEFAUT } : null,
    contenu: { introduction: '', sections: [{ titre: 'Partie 1', questions: [
      { ...nouvelleQuestion(quiz ? 'choix_unique_note' : 'choix_unique'), options: ['', ''] }] }] },
  }
}

export const nombreQuestions = (contenu) => contenu.sections.reduce((n, s) => n + s.questions.length, 0)
// RG56 : total des points des questions notées (en haut de la page)
export const totalPoints = (contenu) => contenu.sections.flatMap((s) => s.questions)
  .reduce((n, q) => n + (TYPES_NOTES.has(q.type) ? Number(q.points) || 0 : 0), 0)

// Numéro (à partir de 1) de la question en position { s, q }
export const numeroQuestion = (contenu, { s, q }) =>
  contenu.sections.slice(0, s).reduce((n, p) => n + p.questions.length, 0) + q + 1

// Change une valeur : `chemin` = ['introduction'], ['sections', s, 'titre'], ['sections', s, 'questions', q, 'texte'], …
export function modifier(contenu, chemin, valeur) {
  const nouveau = copie(contenu)
  let objet = nouveau
  chemin.slice(0, -1).forEach((cle) => { objet = objet[cle] })
  objet[chemin.at(-1)] = valeur
  return nouveau
}

// RG48 : nouveau type. Une question qui devient une question à choix reçoit 2 réponses à compléter si elle n'était pas
// déjà une question à choix (les autres types n'ont pas de vraies réponses : ex. « Échelle 1 à 5 (…) » des fichiers
// fournis) ; entre deux types à choix, les réponses sont gardées
export function changerType(contenu, { s, q }, type) {
  const nouveau = copie(contenu)
  const question = nouveau.sections[s].questions[q]
  if (AVEC_OPTIONS.has(type) && (!AVEC_OPTIONS.has(question.type) || question.options.length === 0)) {
    question.options = [...REPONSES_PAR_DEFAUT]
  }
  question.type = type
  // SCRUM-239 (prototype) : vrai / faux garde ses 2 réponses fixes ; une seule bonne réponse si le type l'exige
  if (type === 'vrai_faux_note') question.options = [...VRAI_FAUX]
  const notee = noter(question)
  notee.bonnes_reponses = (notee.bonnes_reponses || []).filter((r) => r < notee.options.length)
  if (TYPES_UNE_BONNE_REPONSE.has(type)) notee.bonnes_reponses = notee.bonnes_reponses.slice(0, 1)
  if (!TYPES_NOTES.has(type)) delete notee.bonnes_reponses
  nouveau.sections[s].questions[q] = notee
  return nouveau
}

// RG56 : clic sur le rond d'une réponse : seule bonne réponse (choix unique, vrai / faux), ou ajoutée / retirée
// (choix multiples)
export function basculerBonneReponse(contenu, { s, q }, r) {
  const nouveau = copie(contenu)
  const question = nouveau.sections[s].questions[q]
  const bonnes = question.bonnes_reponses || []
  if (TYPES_UNE_BONNE_REPONSE.has(question.type)) question.bonnes_reponses = [r]
  else question.bonnes_reponses = bonnes.includes(r) ? bonnes.filter((b) => b !== r) : [...bonnes, r].sort((a, b) => a - b)
  delete question.a_verifier // SCRUM-242 : la bonne réponse est indiquée (prototype « cor »)
  return nouveau
}

// SCRUM-242 (RG46 bis) : « C'est vérifié » : la question importée n'est plus encadrée en orange
export function verifierQuestion(contenu, { s, q }) {
  const nouveau = copie(contenu)
  delete nouveau.sections[s].questions[q].a_verifier
  return nouveau
}

// RG46 : ajoute une question après la position donnée (sinon à la fin de la dernière partie) ; renvoie sa position
export function ajouterQuestion(contenu, apres, type) {
  const nouveau = copie(contenu)
  const s = apres ? apres.s : nouveau.sections.length - 1
  const q = apres ? apres.q + 1 : nouveau.sections[s].questions.length
  nouveau.sections[s].questions.splice(q, 0, nouvelleQuestion(type))
  return { contenu: nouveau, position: { s, q } }
}

export function dupliquerQuestion(contenu, { s, q }) {
  const nouveau = copie(contenu)
  nouveau.sections[s].questions.splice(q + 1, 0, copie(nouveau.sections[s].questions[q]))
  return nouveau
}

export function supprimerQuestion(contenu, { s, q }) {
  const nouveau = copie(contenu)
  nouveau.sections[s].questions.splice(q, 1)
  return nouveau
}

// RG48 : monter (-1) ou descendre (+1) une question ; en haut ou en bas de sa partie, elle passe dans la partie voisine
export function deplacerQuestion(contenu, { s, q }, sens) {
  const nouveau = copie(contenu)
  const questions = nouveau.sections[s].questions
  const cible = q + sens
  if (cible >= 0 && cible < questions.length) {
    ;[questions[q], questions[cible]] = [questions[cible], questions[q]]
    return { contenu: nouveau, position: { s, q: cible } }
  }
  const voisine = s + sens
  if (voisine < 0 || voisine >= nouveau.sections.length) return { contenu, position: { s, q } }
  const [question] = questions.splice(q, 1)
  const autres = nouveau.sections[voisine].questions
  if (sens < 0) autres.push(question)
  else autres.unshift(question)
  return { contenu: nouveau, position: { s: voisine, q: sens < 0 ? autres.length - 1 : 0 } }
}

export function ajouterReponse(contenu, { s, q }) {
  const nouveau = copie(contenu)
  nouveau.sections[s].questions[q].options.push('')
  return nouveau
}

export function supprimerReponse(contenu, { s, q }, r) {
  const nouveau = copie(contenu)
  const question = nouveau.sections[s].questions[q]
  question.options.splice(r, 1)
  // Les bonnes réponses suivent leur réponse (prototype optdel)
  if (question.bonnes_reponses) {
    question.bonnes_reponses = question.bonnes_reponses.filter((b) => b !== r).map((b) => (b > r ? b - 1 : b))
  }
  return nouveau
}

// « + Ajouter une partie » : à la fin, avec une première question à remplir
export function ajouterPartie(contenu) {
  const nouveau = copie(contenu)
  nouveau.sections.push(nouvellePartie())
  return nouveau
}

export function deplacerPartie(contenu, s, sens) {
  const cible = s + sens
  if (cible < 0 || cible >= contenu.sections.length) return contenu
  const nouveau = copie(contenu)
  ;[nouveau.sections[s], nouveau.sections[cible]] = [nouveau.sections[cible], nouveau.sections[s]]
  return nouveau
}

// RG48 : une partie supprimée donne ses questions à la partie voisine (la précédente, sinon la suivante) ; un
// formulaire garde au moins une partie
export function supprimerPartie(contenu, s) {
  if (contenu.sections.length < 2) return contenu
  const nouveau = copie(contenu)
  const [partie] = nouveau.sections.splice(s, 1)
  if (s > 0) nouveau.sections[s - 1].questions.push(...partie.questions)
  else nouveau.sections[0].questions.unshift(...partie.questions)
  return nouveau
}

// RG46 bis : raison de l'encadré rouge d'une question incomplète (prototype qErr), sinon null
export function erreurQuestion(question) {
  if (!String(question.texte || '').trim()) return 'Texte de la question à saisir'
  if (AVEC_OPTIONS.has(question.type) && question.type !== 'vrai_faux_note'
    && question.options.filter((o) => String(o).trim()).length < 2) return 'Au moins 2 réponses à proposer'
  if (TYPES_BONNE_REPONSE.has(question.type) && !(question.bonnes_reponses || []).length) return 'Bonne réponse à indiquer'
  return null
}

const entre = (valeur, min, max) => valeur !== '' && valeur !== null && Number.isFinite(Number(valeur))
  && Number(valeur) >= min && Number(valeur) <= max

// RG57 : contrôles des paramètres d'un quiz, messages exacts du prototype ; sinon null
export function controlerParametres(parametres) {
  const { seuil, acquis, en_cours: enCours, tentatives } = parametres || {}
  if (!entre(seuil, 0, 100)) return 'Le seuil de réussite doit être compris entre 0 et 100 %.'
  if (!entre(acquis, 1, 100)) return 'Le palier « Acquis » doit être compris entre 1 et 100 %.'
  if (!entre(enCours, 0, 99) || Number(enCours) >= Number(acquis)) {
    return 'Le palier « En cours d\'acquisition » doit être inférieur au palier « Acquis ».'
  }
  if (!entre(tentatives, 1, Infinity) || !Number.isInteger(Number(tentatives))) return 'Le nombre de tentatives doit être d\'au moins 1.'
  return null
}

// RG51 : message à afficher pour la raison de l'encadré rouge (erreurQuestion) de la question n
const MESSAGES_QUESTION = {
  'Texte de la question à saisir': (n) => `La question ${n} n'a pas de texte.`,
  'Au moins 2 réponses à proposer': (n) => `La question ${n} doit proposer au moins 2 réponses.`,
  'Bonne réponse à indiquer': (n) => `Indiquez la bonne réponse de la question ${n}.`,
}
const NOMS_PAR_DEFAUT = ['Nouveau questionnaire', 'Nouveau quiz', 'Sans titre']
const titreManquant = (nom) => !String(nom || '').trim() || NOMS_PAR_DEFAUT.includes(String(nom).trim())

// RG51 : premier contrôle qui échoue, avec le message à afficher (le serveur fait les mêmes contrôles), sinon null
export function controler({ nom, type, contenu, parametres }) {
  const quiz = type === 'QUIZ'
  if (titreManquant(nom)) return `Donnez un titre à votre ${quiz ? 'quiz' : 'questionnaire'} avant d'enregistrer.`
  const questions = contenu.sections.flatMap((s) => s.questions)
  if (questions.length === 0) return 'Ajoutez au moins une question.'
  const numero = questions.findIndex((question) => erreurQuestion(question)) + 1
  if (numero > 0) return MESSAGES_QUESTION[erreurQuestion(questions[numero - 1])](numero)
  return quiz ? controlerParametres(parametres) : null
}

// RG52 : insère {{code}} dans `texte` à la place de la sélection [debut, fin] ; renvoie le texte et la position du curseur
export function insererVariable(texte, debut, fin, code) {
  const jeton = `{{${code}}}`
  const valeur = `${texte.slice(0, debut)}${jeton}${texte.slice(fin)}`
  return { valeur, curseur: debut + jeton.length }
}
