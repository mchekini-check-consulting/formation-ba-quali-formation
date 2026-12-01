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
// RG55 : types d'un quiz (prototype TYZ) ; proposés dans la barre et le panneau avec SCRUM-239, ici seulement leur nom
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
// Catégories proposées dans le panneau Variables d'un formulaire (prototype FBV), dans l'ordre RG10
export const CATEGORIES_VARIABLES = ['Session', 'Formation', 'Apprenant', 'Organisme']

const copie = (contenu) => structuredClone(contenu)

export const nouvelleQuestion = (type = 'choix_unique') => ({
  texte: '', type, options: AVEC_OPTIONS.has(type) ? [...REPONSES_PAR_DEFAUT] : [], obligatoire: true,
})
export const nouvellePartie = () => ({ titre: 'Nouvelle partie', questions: [nouvelleQuestion()] })

// SCRUM-238 (RG53, maquette SCRUM-238-1) : formulaire « Nouveau » à compléter, gardé dans le navigateur jusqu'à
// « Enregistrer » : « Partie 1 » avec une première question à choix unique (quiz : choix unique noté) et 2 réponses vides
export function nouveauFormulaire(type) {
  const quiz = type === 'QUIZ'
  return {
    id: null, code_origine: null, type, statut: 'NOUVEAU', nom: quiz ? 'Nouveau quiz' : 'Nouveau questionnaire',
    nom_fichier_importe: null, date_maj: null, variables: [], parametres: null,
    contenu: { introduction: '', sections: [{ titre: 'Partie 1', questions: [
      { ...nouvelleQuestion(quiz ? 'choix_unique_note' : 'choix_unique'), options: ['', ''] }] }] },
  }
}

export const nombreQuestions = (contenu) => contenu.sections.reduce((n, s) => n + s.questions.length, 0)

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
  nouveau.sections[s].questions[q].options.splice(r, 1)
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
  return null
}

// RG51 : premier contrôle qui échoue, avec le message à afficher (le serveur fait les mêmes contrôles), sinon null
export function controler({ nom, type, contenu }) {
  const quiz = type === 'QUIZ'
  if (!String(nom || '').trim() || ['Nouveau questionnaire', 'Nouveau quiz', 'Sans titre'].includes(String(nom).trim())) {
    return `Donnez un titre à votre ${quiz ? 'quiz' : 'questionnaire'} avant d'enregistrer.`
  }
  let numero = 0
  for (const section of contenu.sections) {
    for (const question of section.questions) {
      numero += 1
      const erreur = erreurQuestion(question)
      if (erreur?.startsWith('Texte')) return `La question ${numero} n'a pas de texte.`
      if (erreur) return `La question ${numero} doit proposer au moins 2 réponses.`
    }
  }
  return numero === 0 ? 'Ajoutez au moins une question.' : null
}

// RG52 : insère {{code}} dans `texte` à la place de la sélection [debut, fin] ; renvoie le texte et la position du curseur
export function insererVariable(texte, debut, fin, code) {
  const jeton = `{{${code}}}`
  const valeur = `${texte.slice(0, debut)}${jeton}${texte.slice(fin)}`
  return { valeur, curseur: debut + jeton.length }
}
